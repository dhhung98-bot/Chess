import { Chess } from 'chess.js';
import { bestMove, nextPuzzle } from '../../shared/krk.mjs';
import { banks, table } from './generated-table.mjs';
import { moveCode, play } from './chess.mjs';
import { badInput, bearer, checkVersion, conflict, hashToken, notFound, readJson, sessionToken } from './http.mjs';

const duration = 180_000;
const levels = [1, 3, 3, 5, 5, 7];

function puzzle(score, previousFen) {
  return nextPuzzle(banks, levels[Math.min(score, levels.length - 1)], previousFen);
}

function state(run, now, turn = {}) {
  return {
    id: run.id, name: run.name, fen: run.fen, score: run.score,
    deadline: run.deadline, startedAt: run.deadline - duration, serverNow: now,
    ended: now >= run.deadline, version: run.version, ...turn,
    round: run.round_no ?? 0, initialFen: run.history_fen || run.fen,
    moves: JSON.parse(run.history_moves || '[]'),
    completedRound: run.completed_round ? JSON.parse(run.completed_round) : null,
  };
}

export async function createRun(db, request, now, ctx) {
  const body = await readJson(request);
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC').replace(/ +/g, ' ') : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,15}$/u.test(name)) {
    throw badInput('暱稱須為 2 至 16 字，可用中英文、數字、空格、底線與連字號。');
  }
  const id = crypto.randomUUID();
  const token = sessionToken();
  const secret = await hashToken(token);
  const run = { id, name, fen: puzzle(0), score: 0, deadline: now + duration, version: 0 };
  await db.prepare('INSERT INTO runs (id, secret, name, fen, deadline) VALUES (?, ?, ?, ?, ?)')
    .bind(id, secret, name, run.fen, run.deadline).run();
  ctx.waitUntil(db.prepare(`DELETE FROM runs WHERE id IN (
    SELECT id FROM runs WHERE score = 0 AND deadline < ? LIMIT 12)`).bind(now - 86_400_000).run().catch(() => {}));
  return { ...state(run, Date.now()), token };
}

export async function runAction(db, request, id, now, action) {
  const token = bearer(request);
  const [run, secret] = await Promise.all([
    db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first(),
    hashToken(token),
  ]);
  if (!run || secret !== run.secret) throw notFound();
  if (!action || now >= run.deadline) return state(run, Date.now());

  const body = await readJson(request);
  checkVersion(body, run.version);
  let event = 'skip';
  let lastMove = null;
  let nextFen;
  const history = JSON.parse(run.history_moves || '[]');
  run.history_fen ||= run.fen;
  if (action === 'move') {
    const game = new Chess(run.fen);
    const move = play(game, body);
    history.push(moveCode(move));
    if (game.isCheckmate()) {
      nextFen = puzzle(++run.score, run.fen);
      run.last_mate_ms = now - (run.deadline - duration);
      event = 'mate';
    } else {
      const botMove = bestMove(game, table)?.move;
      if (botMove) {
        game.move({ from: botMove.from, to: botMove.to });
        history.push(moveCode(botMove));
      }
      if (!botMove || game.isDrawByFiftyMoves() || game.isInsufficientMaterial() || game.isStalemate()) {
        event = 'draw';
      } else {
        nextFen = game.fen();
        lastMove = { from: botMove.from, to: botMove.to, san: botMove.san };
        event = 'move';
      }
    }
  }
  nextFen ??= puzzle(run.score, run.fen);
  run.round_no ??= 0;
  if (event === 'move') run.history_moves = JSON.stringify(history);
  else {
    if (history.length) {
      run.completed_round = JSON.stringify({ round: run.round_no, initialFen: run.history_fen, moves: history,
        result: event === 'mate' ? 'w' : event === 'draw' ? 'draw' : 'ended' });
    }
    run.round_no++;
    run.history_fen = nextFen;
    run.history_moves = '[]';
  }
  const scoreColumns = event === 'mate' ? ', score = ?, last_mate_ms = ?' : '';
  const scoreValues = event === 'mate' ? [run.score, run.last_mate_ms] : [];
  const query = db.prepare(`UPDATE runs SET fen = ?, history_fen = ?, history_moves = ?, round_no = ?, completed_round = ?,
    version = version + 1${scoreColumns} WHERE id = ? AND version = ?`)
    .bind(nextFen, run.history_fen, run.history_moves, run.round_no, run.completed_round, ...scoreValues, id, run.version);
  if (!(await query.run()).meta.changes) throw conflict('這一局已更新，請再試一次。');
  run.fen = nextFen;
  run.version++;
  return state(run, Date.now(), { event, lastMove });
}

export async function leaderboard(db, now) {
  const { results } = await db.prepare(`SELECT name, score, last_mate_ms AS elapsedMs FROM runs
    WHERE score > 0 AND deadline <= ? ORDER BY score DESC, last_mate_ms, id LIMIT 20`).bind(now).all();
  return { scores: results };
}
