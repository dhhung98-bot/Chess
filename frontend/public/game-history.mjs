import { Chess } from './chess.mjs';
import { evaluatePosition, moveAccuracy } from './assistant.mjs';
import { StockfishEngine } from './stockfish-engine.mjs';
import { MistakePractice } from './mistake-practice.mjs';

const modes = { coach: 'AI 練習', copilot: 'AI 副駕駛', online: '線上對戰', speed: '3 分鐘速通' };
const results = { playing: '未結束', w: '白方勝', b: '黑方勝', draw: '和棋', ended: '已結束' };
const date = new Intl.DateTimeFormat('zh-Hant', { dateStyle: 'short', timeStyle: 'short' });
const el = id => document.getElementById(id);

export function gameResult(game) {
  if (game.isCheckmate()) return game.turn() === 'w' ? 'b' : 'w';
  return game.isDraw() ? 'draw' : 'playing';
}

export class GameHistory {
  #pending = new Map();
  #saved = new Map();
  #sending;
  #retry;
  #request = 0;
  #engine;
  #practiceRequest;

  constructor(api, token, onChange) {
    this.api = api;
    this.token = token;
    this.onChange = onChange;
    this.practice = new MistakePractice(onChange);
    el('history-more').addEventListener('click', () => this.list(false));
    el('history-back').addEventListener('click', () => this.open());
    el('history-prev').addEventListener('click', () => this.jump(this.ply - 1));
    el('history-next').addEventListener('click', () => this.jump(this.ply + 1));
    el('history-ply').addEventListener('input', event => this.jump(Number(event.target.value)));
    el('history-analyze').addEventListener('click', () => this.analyze());
    el('history-practice').addEventListener('click', () => this.startPractice());
    el('mistake-reveal').addEventListener('click', () => this.practice.tryMove());
    el('mistake-retry').addEventListener('click', () => this.practice.select(this.practice.index));
    el('mistake-next').addEventListener('click', () => {
      if (this.practice.index + 1 === this.practice.mistakes.length) this.endPractice();
      else this.practice.select(this.practice.index + 1);
    });
    el('mistake-back').addEventListener('click', () => this.endPractice());
    window.addEventListener('online', () => this.flush());
  }

  record(id, game) {
    const token = this.token();
    if (!token || !game || (!game.moves.length && game.result === 'playing')) return;
    const key = `${token}:${id}`;
    const revision = game.moves.length * 2 + Number(game.result !== 'playing');
    if ((this.#saved.get(key) ?? -1) >= revision || (this.#pending.get(key)?.revision ?? -1) >= revision) return;
    this.#pending.set(key, { token, id, body: game, revision });
    if (!this.#retry) this.flush();
  }

  async flush() {
    if (this.#sending) return this.#sending;
    this.#sending = this.#sendPending();
    try { await this.#sending; }
    finally { this.#sending = null; }
  }

  async #sendPending() {
    clearTimeout(this.#retry);
    this.#retry = null;
    while (this.#pending.size) {
      const [key, entry] = this.#pending.entries().next().value;
      if (entry.token !== this.token()) { this.#pending.delete(key); continue; }
      try {
        await this.api(`/history/${entry.id}`, { method: 'PUT', body: entry.body, token: entry.token, keepalive: true });
        this.#saved.set(key, entry.revision);
      } catch (error) {
        if (!error.status || error.status >= 500 || error.status === 429) {
          this.#retry = setTimeout(() => this.flush(), 10_000);
          break;
        }
      }
      if (this.#pending.get(key) === entry) this.#pending.delete(key);
    }
  }

  open() {
    this.close();
    this.onChange();
    return this.list(true);
  }

  close() {
    this.#request++;
    this.#engine?.dispose();
    this.#engine = null;
    this.#practiceRequest = null;
    this.practice.close();
    this.review = null;
  }

  async list(reset) {
    const status = el('history-status');
    const rows = el('history-rows');
    const more = el('history-more');
    if (reset) {
      this.next = 0;
      rows.replaceChildren();
      rows.hidden = true;
    }
    const token = this.token();
    more.hidden = true;
    if (!token) {
      status.textContent = '登入後，對局會自動存到這裡。';
      el('history-login').hidden = false;
      return;
    }
    el('history-login').hidden = true;
    const request = ++this.#request;
    status.textContent = '正在載入棋譜…';
    try {
      if (this.#pending.size && !this.#retry) await this.flush();
      const { games, next } = await this.api(`/history?offset=${this.next}`, { token });
      if (request !== this.#request) return;
      rows.append(...games.map(game => this.#row(game)));
      rows.hidden = !rows.childElementCount;
      status.textContent = rows.hidden ? '還沒有棋譜。登入後下一步棋，就會自動保存。' : '';
      this.next = next;
      more.hidden = next === null;
    } catch (error) {
      if (request === this.#request) status.textContent = error.message;
    }
  }

  #row(game) {
    const row = document.createElement('li');
    const details = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = modes[game.mode];
    const meta = document.createElement('p');
    meta.textContent = `${date.format(game.updatedAt)} · 執${game.color === 'w' ? '白' : '黑'} · ${game.plies} 步 · ${results[game.result]}`;
    details.append(title, meta);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button secondary';
    button.textContent = '復盤';
    button.addEventListener('click', () => this.load(game.id));
    row.append(details, button);
    return row;
  }

  async load(id) {
    const request = ++this.#request;
    el('history-status').textContent = '正在開啟棋譜…';
    try {
      const record = await this.api(`/history/${id}`, { token: this.token() });
      if (request !== this.#request) return;
      const game = new Chess(record.initialFen);
      const frames = [{ fen: game.fen(), move: null }];
      for (const code of record.moves) {
        const move = game.move({ from: code.slice(0, 2), to: code.slice(2, 4), promotion: code[4] });
        frames.push({ fen: game.fen(), move });
      }
      this.review = { ...record, frames, scores: new Map(record.analysis ?? []) };
      this.message = '';
      this.jump(0);
    } catch (error) {
      if (request === this.#request) el('history-status').textContent = error.message;
    }
  }

  jump(index) {
    if (!this.review || index < 0 || index >= this.review.frames.length) return;
    this.ply = index;
    this.onChange();
  }

  async startPractice() {
    const record = this.review;
    if (!record || this.#engine || this.#practiceRequest) return;
    const task = {};
    this.#practiceRequest = task;
    try {
      if (!record.scores.size) await this.analyze();
      if (this.#practiceRequest !== task || this.review !== record || !record.scores.size) return;
      if (!this.practice.start(record)) this.message = '這盤的分析沒有找出需要復習的失分棋步。';
    } finally {
      if (this.#practiceRequest === task) {
        this.#practiceRequest = null;
        this.onChange();
        if (this.practice.review) el('mistake-heading').focus({ preventScroll: true });
      }
    }
  }

  endPractice() {
    this.practice.close();
    this.onChange();
    el('history-practice').focus();
  }

  view() {
    if (!this.review) return null;
    if (this.practice.review) return this.practice.view();
    const frame = this.review.frames[this.ply];
    const game = new Chess(frame.fen);
    return { game, color: this.review.color, lastMove: frame.move, context: '棋譜復盤', seated: true,
      playable: false, analysisAllowed: !game.isGameOver(), ended: game.isGameOver() };
  }

  render() {
    const practicing = !!this.practice.review;
    el('history-replay').hidden = practicing;
    el('history-mistakes').hidden = !practicing;
    if (practicing) { this.practice.render(); return; }
    const { mode, result, moves, scores, frames } = this.review;
    const move = frames[this.ply].move;
    el('history-summary').textContent = `${modes[mode]} · ${results[result]}`;
    el('history-prev').disabled = this.ply === 0;
    el('history-next').disabled = this.ply === moves.length;
    const slider = el('history-ply');
    slider.max = moves.length;
    slider.value = this.ply;
    slider.disabled = !moves.length;
    el('history-position').textContent = `${this.ply} / ${moves.length}${move ? ` · ${move.san}` : ' · 起始局面'}`;
    const accuracy = [...scores.values()];
    el('history-accuracy').textContent = accuracy.length
      ? `平均準確度 ${Math.round(accuracy.reduce((sum, score) => sum + score, 0) / accuracy.length)}%` : '尚未分析';
    el('history-move-score').textContent = scores.has(this.ply) ? `這步準確度 ${scores.get(this.ply)}%` : '';
    el('history-analysis-status').textContent = this.message;
    const hasOwnMoves = frames.some(frame => frame.move?.color === this.review.color);
    el('history-analyze').disabled = !!this.#engine || !hasOwnMoves;
    el('history-practice').disabled = !!this.#engine || !!this.#practiceRequest || !hasOwnMoves;
  }

  async analyze() {
    const gameRecord = this.review;
    if (!gameRecord || this.#engine) return;
    const scores = new Map();
    const total = gameRecord.frames.filter(frame => frame.move?.color === gameRecord.color).length;
    let engine;
    try {
      engine = new StockfishEngine();
      this.#engine = engine;
      const game = new Chess(gameRecord.initialFen);
      this.message = `正在分析 0 / ${total} 步…`;
      this.onChange();
      for (const [index, { move }] of gameRecord.frames.slice(1).entries()) {
        const mine = move.color === gameRecord.color;
        const before = mine ? await evaluatePosition(engine, game, gameRecord.color) : null;
        if (engine !== this.#engine) return;
        game.move({ from: move.from, to: move.to, promotion: move.promotion });
        if (!mine) continue;
        const after = await evaluatePosition(engine, game, gameRecord.color);
        if (engine !== this.#engine) return;
        scores.set(index + 1, moveAccuracy(before, after));
        this.message = `正在分析 ${scores.size} / ${total} 步…`;
        this.onChange();
      }
      gameRecord.scores = scores;
      this.message = '依 Stockfish 對你每一步的預期得分變化估算。';
      await this.api(`/history/${gameRecord.id}/analysis`, { method: 'POST', token: this.token(),
        body: { revision: gameRecord.revision, scores: [...scores] } });
    } catch (error) {
      if (!engine || engine === this.#engine) this.message = scores.size === total && total > 0
        ? '分析已完成，暫時無法保存結果。' : '暫時無法完成分析，請再試一次。';
    } finally {
      if (!engine || engine === this.#engine) {
        engine?.dispose();
        this.#engine = null;
        this.onChange();
      }
    }
  }
}
