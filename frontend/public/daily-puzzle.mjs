import { Chess } from './chess.mjs';
import { moveCode } from './assistant.mjs';
import { dailyPositions } from './daily-positions.mjs';

const el = id => document.getElementById(id);
const dayMs = 86_400_000;
const firstDay = Date.UTC(2026, 11, 7) / dayMs;
const storageKey = 'chess:daily-cleared';
const playCode = (game, code) => game.move({ from: code.slice(0, 2), to: code.slice(2, 4), promotion: code[4] });
const matingMoves = game => game.moves({ verbose: true }).filter(move => move.san.endsWith('#'));

function readCleared() {
  try {
    const days = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(days)) return days.filter(Number.isInteger);
  } catch { /* Play still works when browser storage is unavailable. */ }
  return [];
}

export class DailyPuzzle {
  #day;
  #clock;
  #cleared = new Set(readCleared());

  constructor(onChange) {
    this.onChange = onChange;
    el('daily-hint').addEventListener('click', () => { if (!this.refresh()) this.hint(); });
    el('daily-reveal').addEventListener('click', () => { if (!this.refresh()) this.reveal(); });
    el('daily-retry').addEventListener('click', () => { if (!this.refresh()) this.reset(); });
  }

  open() { this.refresh(); }

  close() { clearTimeout(this.#clock); }

  refresh() {
    this.close();
    const now = Date.now();
    const day = Math.floor(now / dayMs);
    this.#clock = setTimeout(() => this.refresh(), (day + 1) * dayMs - now);
    if (day === this.#day) return false;
    this.#day = day;
    const count = dailyPositions.length;
    this.position = dailyPositions[((day - firstDay) % count + count) % count];
    this.reset();
    return true;
  }

  reset() {
    this.game = new Chess(this.position[0]);
    this.color = this.game.turn();
    this.step = 0;
    this.outcome = null;
    this.lastMove = null;
    this.hintSquare = null;
    this.recommendation = null;
    this.line = '';
    this.message = this.#cleared.has(this.#day) ? '今日已完成。你可以再解一次。' : '輪到你走棋。';
    this.onChange();
  }

  view() {
    return {
      game: this.game, color: this.color, lastMove: this.lastMove, context: '每日棋題',
      playable: !this.outcome, seated: true, practice: true, ended: this.outcome === 'solved',
      boardStatus: this.outcome === 'solved' ? '解題成功' : this.outcome === 'revealed' ? '已看解答' : '',
      recommendation: this.recommendation, hintSquare: this.hintSquare,
    };
  }

  goodMoves() {
    const [, first, reply] = this.position;
    if (this.step || !reply) return matingMoves(this.game);
    return this.game.moves({ verbose: true }).filter(move => moveCode(move) === first);
  }

  play(move) {
    if (this.outcome || this.refresh()) return;
    this.hintSquare = null;
    if (!this.goodMoves().some(good => moveCode(good) === moveCode(move))) {
      this.message = `${move.san} 無法完成題目，再試一步。`;
      this.onChange();
      return;
    }
    this.lastMove = this.game.move(move);
    if (this.game.isCheckmate()) {
      this.outcome = 'solved';
      this.message = `${move.san} 將死！今日棋題已完成。`;
      this.markCleared();
    } else {
      this.step = 1;
      this.lastMove = playCode(this.game, this.position[2]);
      this.message = `對手走了 ${this.lastMove.san}。找出最後的將死一步。`;
    }
    this.onChange();
  }

  hint() {
    if (this.outcome) return;
    const [move] = this.goodMoves();
    this.hintSquare = move.from;
    this.message = `留意 ${move.from} 的棋子。`;
    this.onChange();
  }

  reveal() {
    if (this.outcome) return;
    [this.recommendation] = this.goodMoves();
    this.hintSquare = null;
    this.outcome = 'revealed';
    const [fen, first, reply] = this.position;
    const game = new Chess(fen);
    const line = [playCode(game, first).san];
    if (reply) line.push(playCode(game, reply).san, matingMoves(game)[0].san);
    this.line = line.join(' → ');
    this.message = '棋盤箭頭標出這一步的解答。';
    this.onChange();
  }

  markCleared() {
    this.#cleared = new Set([...this.#cleared, ...readCleared(), this.#day]);
    try { localStorage.setItem(storageKey, JSON.stringify([...this.#cleared])); }
    catch { /* Keep today's result in memory for this tab. */ }
  }

  progress(now = Date.now()) {
    const day = Math.floor(now / dayMs);
    const cleared = new Set([...this.#cleared, ...readCleared()]);
    const solvedToday = cleared.has(day);
    const latest = solvedToday ? day : day - 1;
    let streak = 0;
    while (cleared.has(latest - streak)) streak++;
    return { solvedToday, streak };
  }

  render() {
    const date = new Date(this.#day * dayMs).toISOString().slice(0, 10);
    el('daily-date').dateTime = date;
    el('daily-date').textContent = date;
    el('daily-goal').textContent = this.position[2] && !this.step ? '兩步將死' : '一步將死';
    el('daily-status').textContent = this.message;
    el('daily-solution').hidden = !this.line;
    el('daily-line').textContent = this.line;
    el('daily-hint').hidden = !!this.outcome;
    el('daily-reveal').hidden = !!this.outcome;
    el('daily-retry').hidden = !this.outcome;
    const { streak } = this.progress(this.#day * dayMs);
    el('daily-streak').textContent = `連續解題 ${streak} 天`;
  }
}
