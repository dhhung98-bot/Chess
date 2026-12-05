const engines = new URL('./stockfish/engine.js', import.meta.url);

export class StockfishEngine {
  #worker;
  #pending;
  #ready;

  constructor() {
    this.#worker = new Worker(engines);
    this.#worker.onmessage = ({ data }) => {
      for (const line of String(data).split(/\r?\n/)) {
        const pending = this.#pending;
        if (!pending) continue;
        if (pending.matches(line)) this.#settle(line);
        else pending.onInfo?.(line);
      }
    };
    this.#worker.onerror = event => {
      event.preventDefault();
      this.#settle(new Error(event.message || 'Stockfish worker failed.'));
    };
  }

  #settle(result) {
    const pending = this.#pending;
    if (!pending) return;
    this.#pending = null;
    clearTimeout(pending.timeout);
    if (result instanceof Error) pending.reject(result);
    else pending.resolve(result);
  }

  #send(commands, matches, onInfo) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.#settle(new Error('Stockfish timed out.')), 15_000);
      this.#pending = { matches, onInfo, resolve, reject, timeout };
      for (const command of commands) this.#worker.postMessage(command);
    });
  }

  async #initialize() {
    await this.#send(['uci'], line => line === 'uciok');
    await this.#send(['setoption name UCI_ShowWDL value true', 'isready'], line => line === 'readyok');
  }

  async search(game, { skill, ms }) {
    await (this.#ready ??= this.#initialize());
    const history = game.history({ verbose: true });
    const initialFen = history[0]?.before ?? game.fen();
    const moves = history.map(move => move.from + move.to + (move.promotion ?? ''));
    const whiteToMove = game.turn() === 'w';
    let rates = null;
    const best = await this.#send([
      `setoption name Skill Level value ${skill}`,
      `position fen ${initialFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`,
      `go movetime ${ms}`,
    ], line => line.startsWith('bestmove '), line => {
      if (!line.startsWith('info ') || /\b(?:upperbound|lowerbound)\b/.test(line)) return;
      const variation = /\bmultipv (\d+)/.exec(line);
      if (variation && variation[1] !== '1') return;
      const wdl = /\bwdl (\d+) (\d+) (\d+)/.exec(line);
      if (!wdl) return;
      const [win, draw, loss] = wdl.slice(1).map(Number);
      rates = whiteToMove ? [win, draw, loss] : [loss, draw, win];
    });
    const move = /^bestmove ([a-h][1-8])([a-h][1-8])([qrbn]?)(?:\s|$)/.exec(best);
    return {
      rates,
      move: move ? { from: move[1], to: move[2], promotion: move[3] || undefined } : null,
    };
  }

  dispose() {
    this.#worker.terminate();
    this.#settle(new DOMException('Stockfish worker disposed.', 'AbortError'));
  }
}
