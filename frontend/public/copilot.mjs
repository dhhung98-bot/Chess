import { Chess } from './chess.mjs';
import { StockfishEngine } from './stockfish-engine.mjs';

const difficulties = {
  easy: { skill: 0, ms: 100 },
  normal: { skill: 9, ms: 280 },
  hard: { skill: 20, ms: 650 },
};
const assessment = { skill: 20, ms: 160 };
const percentage = new Intl.NumberFormat('zh-Hant', { style: 'percent', maximumFractionDigits: 1 });

export class Copilot {
  #engine;
  #task;
  #onChange;

  constructor(onChange) {
    this.#onChange = onChange;
    this.game = new Chess();
    this.message = '正在載入 Stockfish…';
    this.strength = document.getElementById('copilot-strength');
  }

  view() {
    const ended = this.game.isGameOver();
    return {
      game: this.game, color: 'w', lastMove: this.lastMove,
      playable: !ended && !this.failed && !this.#task && this.game.turn() === 'w',
      context: '西洋棋 · Stockfish', ended, seated: true,
    };
  }

  open() {
    if (this.game.isGameOver()) return;
    this.message = '正在載入 Stockfish…';
    return this.#advance();
  }

  close() {
    this.#task = null;
    this.#engine?.dispose();
    this.#engine = null;
  }

  restart() {
    this.close();
    this.game = new Chess();
    this.lastMove = this.rates = null;
    return this.open();
  }

  play(move) {
    if (!this.view().playable) return;
    this.#apply(move);
    return this.#advance();
  }

  #apply(move) {
    this.lastMove = this.game.move(move);
    this.rates = null;
  }

  #finish() {
    if (!this.game.isGameOver()) return false;
    if (this.game.isCheckmate()) {
      const won = this.game.turn() === 'b';
      this.rates = won ? [1000, 0, 0] : [0, 0, 1000];
      this.message = won ? '將死！白方獲勝。' : '將死！黑方獲勝。';
    } else {
      this.rates = [0, 1000, 0];
      this.message = '棋局結束，雙方和棋。';
    }
    return true;
  }

  #advance() {
    if (this.#finish()) { this.#onChange(); return; }
    return this.#run(async engine => {
      while (engine === this.#engine && !this.#finish()) {
        const wasBlack = this.game.turn() === 'b';
        if (wasBlack) this.message = 'Stockfish 正在思考…';
        this.#onChange();
        const { rates } = await engine.search(this.game, assessment);
        if (engine !== this.#engine) return;
        this.rates = rates;
        if (!wasBlack) { this.message = '輪到你走棋。'; return; }
        this.#onChange();
        const { move } = await engine.search(this.game, difficulties[this.strength.value]);
        if (engine !== this.#engine) return;
        if (!move) throw new Error('Missing Stockfish reply.');
        this.#apply(move);
        this.message = '正在評估棋局…';
      }
    });
  }

  async #run(action) {
    const task = {};
    this.#task = task;
    this.failed = false;
    this.#onChange();
    try {
      this.#engine ??= new StockfishEngine();
      await action(this.#engine);
    } catch (error) {
      if (this.#task !== task) return;
      this.#engine?.dispose();
      this.#engine = null;
      this.failed = true;
      this.message = 'Stockfish 暫時無法分析。請按「重新開始」重試。';
      console.warn('Stockfish', error);
    } finally {
      if (this.#task === task) {
        this.#task = null;
        this.#onChange();
      }
    }
  }

  render({ ended }) {
    document.getElementById('copilot-status').textContent = this.message;
    this.strength.disabled = this.game.turn() === 'b' && !ended && !this.failed;
    const rates = this.rates;
    const [white, , black] = rates ?? [0, 0, 0];
    const balance = document.getElementById('copilot-balance');
    balance.textContent = !rates ? (this.#task ? '評估中…' : '暫無評估')
      : ended ? '最終結果' : Math.abs(white - black) < 20 ? '局勢接近' : white > black ? '白方有利' : '黑方有利';
    const bar = document.getElementById('copilot-rate-bar');
    const values = document.getElementById('copilot-rate-values');
    values.hidden = !rates;
    for (let i = 0; i < bar.children.length; i++) {
      bar.children[i].style.flexGrow = rates?.[i] ?? 0;
      values.children[i].querySelector('strong').textContent = rates ? percentage.format(rates[i] / 1000) : '';
    }
  }
}
