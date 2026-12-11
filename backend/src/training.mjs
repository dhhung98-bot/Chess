import { validateFen } from 'chess.js';
import { authorizedAccount } from './accounts.mjs';
import { HttpError, badInput, notFound, readJson } from './http.mjs';

const dailyLimit = 30;
const pageSize = 24;
const maxPlies = 1600;
const maxPgnBytes = 65_536;
const modes = new Set(['coach', 'copilot', 'online', 'speed']);
const results = new Set(['playing', 'w', 'b', 'draw', 'ended']);
const uciMove = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const pgnId = /^pgn-[a-f0-9]{64}$/;

export async function coachUsage(db, request, now, consume) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const day = new Date(now).toISOString().slice(0, 10);
  if (!consume) {
    const record = await db.prepare('SELECT used FROM coach_usage WHERE account_key = ? AND day = ?').bind(accountKey, day).first();
    return { remaining: dailyLimit - (record?.used ?? 0), limit: dailyLimit };
  }
  const record = await db.prepare(`INSERT INTO coach_usage (account_key, day, used) VALUES (?, ?, 1)
    ON CONFLICT(account_key, day) DO UPDATE SET used = used + 1 WHERE used < ? RETURNING used`)
    .bind(accountKey, day, dailyLimit).first();
  if (!record) throw new HttpError(429, 'coach_limit', '今天的教練講解已用完，UTC 午夜後會重設。');
  return { remaining: dailyLimit - record.used, limit: dailyLimit };
}

export async function listGames(db, request, now, url) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const offset = Number(url.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw badInput('棋譜頁碼不正確。');
  const { results } = await db.prepare(`SELECT id, mode, color, plies, result, title, updated_at AS updatedAt
    FROM saved_games WHERE account_key = ? ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`)
    .bind(accountKey, pageSize + 1, offset).all();
  return { games: results.slice(0, pageSize), next: results.length > pageSize ? offset + pageSize : null };
}

export async function playerDashboard(db, request, now) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const { results: games } = await db.prepare(`
    WITH recent AS (
      SELECT id, mode, color, plies, result, title, updated_at, analysis
      FROM saved_games WHERE account_key = ? ORDER BY updated_at DESC, id LIMIT 60
    ), analyzed AS (
      SELECT id FROM recent WHERE mode != 'pgn' AND analysis IS NOT NULL
      ORDER BY updated_at DESC, id LIMIT 8
    )
    SELECT id, mode, color, plies, result, title, updated_at AS updatedAt,
      CASE WHEN id IN (SELECT id FROM analyzed) THEN (
        SELECT AVG(json_extract(value, '$[1]')) FROM json_each(recent.analysis)
      ) END AS accuracy
    FROM recent ORDER BY updated_at DESC, id
  `).bind(accountKey).all();

  const results = { wins: 0, draws: 0, losses: 0 };
  for (const { mode, result, color } of games) {
    if (mode === 'pgn' || result === 'playing' || result === 'ended') continue;
    if (result === 'draw') results.draws++;
    else if (result === color) results.wins++;
    else results.losses++;
  }
  const analyzed = games.filter(game => Number.isFinite(game.accuracy));
  const accuracy = analyzed.length
    ? Math.round(analyzed.reduce((sum, game) => sum + game.accuracy, 0) / analyzed.length) : null;
  const trend = analyzed.reverse().map(game => ({
    id: game.id, mode: game.mode, updatedAt: game.updatedAt, accuracy: Math.round(game.accuracy),
  }));
  const recent = games.slice(0, 5).map(({ accuracy, ...game }) => game);
  return { results, accuracy, trend, recent };
}

export async function getGame(db, request, now, id) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const game = await db.prepare(`SELECT id, mode, color, initial_fen AS initialFen, moves, result, revision, analysis, pgn, title
    FROM saved_games WHERE account_key = ? AND id = ?`).bind(accountKey, id).first();
  if (!game) throw notFound();
  return { ...game, moves: JSON.parse(game.moves), analysis: game.analysis ? JSON.parse(game.analysis) : null };
}

export async function saveGame(db, request, now, id) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const imported = pgnId.test(id);
  const { mode, color, initialFen, moves, result, pgn, title } =
    await readJson(request, imported ? 2 * maxPgnBytes + 16_384 : 16_384);
  if ((imported ? mode !== 'pgn' : !modes.has(mode)) || !['w', 'b'].includes(color) || !results.has(result)
      || typeof initialFen !== 'string' || initialFen.length > 150 || !validateFen(initialFen).ok
      || !Array.isArray(moves) || moves.length > maxPlies
      || moves.some(move => typeof move !== 'string' || !uciMove.test(move))) throw badInput('棋譜格式不正確。');
  if (imported && (!moves.length || typeof title !== 'string' || title.length > 160
      || typeof pgn !== 'string' || !pgn.trim() || new TextEncoder().encode(pgn).length > maxPgnBytes)) {
    throw badInput('PGN 格式不正確或大小超過 64 KB。');
  }
  const revision = moves.length * 2 + Number(result !== 'playing');
  await db.prepare(`INSERT INTO saved_games (account_key, id, mode, color, initial_fen, moves, plies, result, revision, updated_at, pgn, title)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_key, id) DO UPDATE SET moves = excluded.moves, plies = excluded.plies,
      result = excluded.result, revision = excluded.revision, updated_at = excluded.updated_at, analysis = NULL
    WHERE excluded.revision > saved_games.revision AND saved_games.mode = excluded.mode
      AND saved_games.color = excluded.color AND saved_games.initial_fen = excluded.initial_fen`)
    .bind(accountKey, id, mode, color, initialFen, JSON.stringify(moves), moves.length, result, revision, now,
      imported ? pgn : null, imported ? title : null).run();
  return { status: 'ok' };
}

export async function saveAnalysis(db, request, now, id) {
  const { account_key: accountKey } = await authorizedAccount(db, request, now);
  const { revision, scores } = await readJson(request, 16_384);
  if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(scores) || !scores.length || scores.length > maxPlies
      || scores.some(pair => !Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || pair[0] < 1
        || pair[0] > Math.floor(revision / 2) || !Number.isInteger(pair[1]) || pair[1] < 0 || pair[1] > 100)
      || new Set(scores.map(pair => pair[0])).size !== scores.length) throw badInput('分析結果格式不正確。');
  await db.prepare('UPDATE saved_games SET analysis = ? WHERE account_key = ? AND id = ? AND revision = ?')
    .bind(JSON.stringify(scores), accountKey, id, revision).run();
  return { status: 'ok' };
}
