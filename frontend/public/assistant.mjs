import { Chess } from './chess.mjs';
import { drawArrow } from './board-arrow.mjs';
import { StockfishEngine } from './stockfish-engine.mjs';

const hintSearch = { skill: 20, ms: 380 };
const analysisSearch = { skill: 20, ms: 140 };
const percent = new Intl.NumberFormat('zh-Hant', { style: 'percent', maximumFractionDigits: 1 });
const names = { k: '王', q: '后', r: '車', b: '象', n: '馬', p: '兵' };

export const moveCode = move => move.from + move.to + (move.promotion ?? '');

export function suggestedMove(game, move) {
  return move && game.moves({ square: move.from, verbose: true })
    .find(legal => legal.to === move.to && legal.promotion === move.promotion);
}

export async function evaluatePosition(engine, game, color) {
  if (game.isCheckmate()) return { expected: Number(game.turn() !== color), move: null };
  if (game.isDraw()) return { expected: 0.5, move: null };
  const { rates, move } = await engine.search(game, analysisSearch);
  if (!rates) throw new Error('Stockfish had no evaluation.');
  return { expected: (rates[color === 'w' ? 0 : 2] + rates[1] / 2) / 1000, move: suggestedMove(game, move) };
}

export function moveAccuracy(before, after) {
  return Math.round((1 - Math.max(0, before.expected - after.expected)) * 100);
}

export function describeMove(move, after) {
  if (after.isCheckmate()) return `${move.san} 直接將死，對手的王已無法脫身。`;
  if (after.isStalemate()) return `${move.san} 造成逼和，對方沒有合法棋步，王卻沒有被將軍。`;
  if (move.promotion) return `你把兵推到 ${move.to}，升變為${names[move.promotion]}。`;
  if (move.isKingsideCastle() || move.isQueensideCastle()) return `你用 ${move.san} 王車易位，讓王移到側翼並帶出車。`;
  if (move.captured) return `你在 ${move.to} 吃掉對方的${names[move.captured]}${after.isCheck() ? '，並且將軍' : ''}。`;
  if (after.isCheck()) return `你用${names[move.piece]}在 ${move.to} 將軍，對手必須先應將。`;
  return `你把${names[move.piece]}從 ${move.from} 移到 ${move.to}。`;
}

export class GameAssistant {
  #hintEngine;
  #coachEngine;
  #queue = Promise.resolve();
  #accountVersion = 0;
  #positionKey = '';
  #evaluationEngine;
  #evaluationRunning;
  #nextEvaluation;

  constructor(api, token) {
    this.api = api;
    this.token = token;
    const el = id => document.getElementById(id);
    this.panel = el('assistant-panel');
    this.canvas = el('assistant-arrow');
    this.hintButton = el('assistant-hint');
    this.hintText = el('assistant-hint-text');
    this.coachText = el('coach-explanation');
    this.coachQuota = el('coach-quota');
    this.toggle = el('coach-toggle');
    this.coaching = el('assistant-coaching');
    this.balance = el('assistant-balance');
    this.bar = el('assistant-rate-bar');
    this.values = el('assistant-rate-values');
    this.hintButton.addEventListener('click', () => this.hint());
    this.toggle.addEventListener('change', () => {
      this.coachText.textContent = this.toggle.checked ? '走完下一步後會顯示中文講解。' : '自動講解已暫停。';
    });
  }

  update(mode, view) {
    const positionKey = view ? `${mode}:${view.game.fen()}:${view.ended}:${!!view.overlay}:${!!view.practice}` : '';
    const positionChanged = positionKey !== this.#positionKey;
    if (positionChanged) {
      this.#positionKey = positionKey;
      this.#hintEngine?.dispose();
      this.#hintEngine = null;
      this.canvas.hidden = true;
      this.hintText.hidden = true;
    }
    if (this.mode !== mode) this.coachText.textContent = '';
    this.mode = mode;
    this.view = view;
    this.panel.hidden = !view || !!view.practice;
    this.hintButton.hidden = !!view?.practice;
    this.coaching.hidden = mode === 'history';
    this.hintButton.disabled = !(view?.playable || view?.analysisAllowed) || !!this.#hintEngine;

    if (view?.practice) {
      this.#nextEvaluation = null;
      this.#evaluationEngine?.dispose();
      this.#evaluationEngine = null;
      drawArrow(this.canvas, view.recommendation, view.color);
      return;
    }

    if (!view || view.overlay || mode === 'copilot') {
      this.#nextEvaluation = null;
      this.#evaluationEngine?.dispose();
      this.#evaluationEngine = null;
      this.#showRates(view?.rates, view?.ended, mode === 'copilot' && !view?.ended);
    } else if (positionChanged) {
      const { game, ended } = view;
      if (game.isGameOver()) {
        const rates = !game.isCheckmate() ? [0, 1000, 0] : game.turn() === 'b' ? [1000, 0, 0] : [0, 0, 1000];
        this.#nextEvaluation = null;
        this.#showRates(rates, true);
      } else {
        this.#nextEvaluation = { positionKey, game: new Chess(game.fen()), ended };
        this.#showRates(null, ended, true);
        this.#evaluate();
      }
    }
  }

  #showRates(rates, ended, pending = false) {
    const [white, , black] = rates ?? [0, 0, 0];
    this.balance.textContent = !rates ? (pending ? '評估中…' : '暫無評估')
      : ended ? '最終局面' : Math.abs(white - black) < 20 ? '局勢接近' : white > black ? '白方有利' : '黑方有利';
    this.values.hidden = !rates;
    for (let i = 0; i < this.bar.children.length; i++) {
      this.bar.children[i].style.flexGrow = rates?.[i] ?? 0;
      this.values.children[i].querySelector('strong').textContent = rates ? percent.format(rates[i] / 1000) : '';
    }
  }

  async #evaluate() {
    if (this.#evaluationRunning) return;
    this.#evaluationRunning = true;
    try {
      while (this.#nextEvaluation) {
        const { positionKey, game, ended } = this.#nextEvaluation;
        this.#nextEvaluation = null;
        try {
          const engine = this.#evaluationEngine ??= new StockfishEngine();
          const { rates } = await engine.search(game, analysisSearch);
          if (positionKey === this.#positionKey) this.#showRates(rates, ended);
        } catch {
          this.#evaluationEngine?.dispose();
          this.#evaluationEngine = null;
          if (positionKey === this.#positionKey) this.#showRates(null, ended);
        }
      }
    } finally { this.#evaluationRunning = false; }
  }

  async accountChanged() {
    const version = ++this.#accountVersion;
    this.#coachEngine?.dispose();
    this.#coachEngine = null;
    this.remaining = undefined;
    this.coachText.textContent = '';
    const token = this.token();
    this.toggle.disabled = !token;
    this.coachQuota.textContent = token ? '正在讀取今日額度…' : '登入後可使用逐步中文講解。';
    if (!token) return;
    try {
      const allowance = await this.api('/coach/usage', { token });
      if (version === this.#accountVersion) this.#showQuota(allowance);
    } catch (error) {
      if (version === this.#accountVersion) this.coachQuota.textContent = error.message;
    }
  }

  #showQuota({ remaining, limit }) {
    this.remaining = remaining;
    this.day = new Date().toISOString().slice(0, 10);
    this.coachQuota.textContent = `今日剩餘 ${remaining} / ${limit} 次 · UTC 午夜重設`;
  }

  async hint() {
    if ((!this.view?.playable && !this.view?.analysisAllowed) || this.#hintEngine) return;
    const game = this.view.game;
    const color = this.view.color;
    let engine;
    try {
      this.hintButton.disabled = true;
      this.hintText.hidden = false;
      this.hintText.textContent = 'Stockfish 正在分析…';
      engine = new StockfishEngine();
      this.#hintEngine = engine;
      const { move } = await engine.search(game, hintSearch);
      if (engine !== this.#hintEngine) return;
      const legal = suggestedMove(game, move);
      if (!legal) throw new Error('No legal suggestion.');
      drawArrow(this.canvas, legal, color);
      this.hintText.textContent = `${legal.from} → ${legal.to}（${legal.san}）`;
    } catch {
      if (!engine || engine === this.#hintEngine) this.hintText.textContent = '暫時無法分析，請再試一次。';
    } finally {
      if (!engine || engine === this.#hintEngine) {
        engine?.dispose();
        this.#hintEngine = null;
        this.hintButton.disabled = !(this.view?.playable || this.view?.analysisAllowed);
      }
    }
  }

  coach(move, mode) {
    if (!this.token() || !this.toggle.checked) return;
    const version = this.#accountVersion;
    this.#queue = this.#queue.then(() => this.#explain(move, mode, version));
  }

  async #explain(move, mode, version) {
    const active = () => version === this.#accountVersion && mode === this.mode && this.toggle.checked;
    if (!active() || (this.remaining === 0 && this.day === new Date().toISOString().slice(0, 10))) return;
    const token = this.token();
    if (!token) return;
    this.coachText.textContent = `正在講解 ${move.san}…`;
    try {
      const engine = this.#coachEngine ??= new StockfishEngine();
      const game = new Chess(move.before);
      const before = await evaluatePosition(engine, game, move.color);
      if (!active()) return;
      const actual = game.move({ from: move.from, to: move.to, promotion: move.promotion });
      const after = await evaluatePosition(engine, game, move.color);
      if (!active()) return;
      const allowance = await this.api('/coach/turn', { token, method: 'POST' });
      if (version !== this.#accountVersion) return;
      this.#showQuota(allowance);
      if (!active()) return;
      const alternative = before.move && moveCode(before.move) !== moveCode(actual)
        ? `Stockfish 較推薦 ${before.move.san}。` : '這步是 Stockfish 的首選。';
      const response = after.move ? `對方可以考慮回應 ${after.move.san}。` : '';
      this.coachText.textContent = `${describeMove(actual, game)}${alternative}${response} 這步的估計準確度為 ${moveAccuracy(before, after)}%。`;
    } catch (error) {
      if (!active()) return;
      if (error.status === 429) this.#showQuota({ remaining: 0, limit: 30 });
      this.coachText.textContent = error.status ? error.message : '暫時無法講解這一步。';
      this.#coachEngine?.dispose();
      this.#coachEngine = null;
    }
  }
}
