import { Chess } from './chess.mjs';

const fromPgnResult = new Map([['1-0', 'w'], ['0-1', 'b'], ['1/2-1/2', 'draw']]);
const toPgnResult = { w: '1-0', b: '0-1', draw: '1/2-1/2' };
const variants = new Set(['standard', 'chess', 'from position']);
export const maxPgnBytes = 65_536;

export function replayMove(game, code) {
  return game.move({ from: code.slice(0, 2), to: code.slice(2, 4), promotion: code[4] });
}

export function parsePgn(source) {
  if (!source.trim()) throw new Error('請選擇 PGN 檔案或貼上棋譜。');
  if (new TextEncoder().encode(source).length > maxPgnBytes) throw new Error('PGN 檔案大小上限為 64 KB。');
  const game = new Chess();
  try {
    game.loadPgn(source.replace(/^\uFEFF/, '').replace(/^%[^\r\n]*$/gm, ''));
  } catch {
    throw new Error('無法讀取棋譜。請確認 PGN 只有一盤棋，且走法正確。');
  }
  const headers = game.getHeaders();
  if (headers.Variant && !variants.has(headers.Variant.trim().toLowerCase())) {
    throw new Error('請使用標準西洋棋的 PGN。');
  }
  const history = game.history({ verbose: true });
  if (!history.length) throw new Error('這份 PGN 至少需要一步棋。');
  if (history.length > 1600) throw new Error('一盤棋譜最多支援 1,600 步棋。');
  const name = value => (value ?? '').trim().slice(0, 72);
  const white = name(headers.White);
  const black = name(headers.Black);
  const title = (white && white !== '?') || (black && black !== '?') ? `${white || '?'} – ${black || '?'}` : '';
  const result = fromPgnResult.get(headers.Result)
    ?? (game.isCheckmate() ? (game.turn() === 'w' ? 'b' : 'w') : game.isDraw() ? 'draw' : 'playing');
  return {
    mode: 'pgn', title, pgn: source, initialFen: history[0].before,
    moves: history.map(move => move.lan),
    result,
  };
}

export function exportPgn(record, event) {
  if (record.pgn) return record.pgn;
  const game = new Chess(record.initialFen);
  game.setHeader('Event', event);
  game.setHeader('Result', toPgnResult[record.result] ?? '*');
  for (const code of record.moves) replayMove(game, code);
  return game.pgn({ maxWidth: 80 }) + '\n';
}
