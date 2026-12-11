import { Chess } from './chess.mjs';
import { describeMove, evaluatePosition, moveAccuracy, moveCode } from './assistant.mjs';
import { StockfishEngine } from './stockfish-engine.mjs';

const el = id => document.getElementById(id);

function biggestMistakes(review) {
  return [...review.scores]
    .filter(([ply, score]) => score < 100 && review.frames[ply]?.move?.color === review.color)
    .sort(([plyA, scoreA], [plyB, scoreB]) => scoreA - scoreB || plyA - plyB)
    .slice(0, 3)
    .map(([ply, score]) => ({ ply, score, original: review.frames[ply].move }));
}

function positionBefore(review, ply) {
  const game = new Chess(review.initialFen);
  for (const { move } of review.frames.slice(1, ply)) {
    game.move({ from: move.from, to: move.to, promotion: move.promotion });
  }
  return game;
}

export class MistakePractice {
  #engine;

  constructor(onChange) { this.onChange = onChange; }

  start(review) {
    const mistakes = biggestMistakes(review);
    if (!mistakes.length) return false;
    this.review = review;
    this.mistakes = mistakes;
    this.select(0);
    return true;
  }

  close() {
    this.#engine?.dispose();
    this.#engine = null;
    this.review = null;
    this.game = null;
  }

  select(index) {
    if (!this.review || !this.mistakes[index]) return;
    this.#engine?.dispose();
    this.#engine = null;
    this.index = index;
    this.game = positionBefore(this.review, this.mistakes[index].ply);
    this.feedback = null;
    this.status = `輪到你執${this.review.color === 'w' ? '白' : '黑'}。試著找出更好的走法。`;
    this.onChange();
    if (matchMedia('(max-width: 700px)').matches) el('board').scrollIntoView({ block: 'center' });
  }

  view() {
    return {
      game: this.game, color: this.review.color, context: '復習錯著', seated: true, practice: true,
      playable: !this.#engine && !this.feedback, ended: false, recommendation: this.feedback?.best,
    };
  }

  async tryMove(attempt) {
    if (!this.review || this.#engine || this.feedback) return;
    const game = this.game;
    const mistake = this.mistakes[this.index];
    let engine;
    try {
      engine = new StockfishEngine();
      this.#engine = engine;
      this.status = 'Stockfish 正在分析…';
      this.onChange();
      const before = await evaluatePosition(engine, game, this.review.color);
      if (engine !== this.#engine) return;
      const best = before.move;
      if (!best) throw new Error('No best move in the saved position.');
      const bestPosition = positionBefore(this.review, mistake.ply);
      bestPosition.move({ from: best.from, to: best.to, promotion: best.promotion });
      const reply = await evaluatePosition(engine, bestPosition, this.review.color);
      if (engine !== this.#engine) return;

      let grade = null;
      let message = '這是 Stockfish 的建議走法。';
      if (attempt && moveCode(attempt) === moveCode(best)) {
        grade = 100;
        message = '你找到了 Stockfish 的首選。';
      } else if (attempt) {
        const attemptedPosition = positionBefore(this.review, mistake.ply);
        attemptedPosition.move({ from: attempt.from, to: attempt.to, promotion: attempt.promotion });
        const after = await evaluatePosition(engine, attemptedPosition, this.review.color);
        if (engine !== this.#engine) return;
        grade = moveAccuracy(before, after);
        message = grade >= 99 ? '你的走法和 Stockfish 首選的評估接近。'
          : grade > mistake.score ? '這次比原局走得更好。再看看 Stockfish 的首選。'
          : '再看看 Stockfish 的首選。';
      }
      const explanation = describeMove(best, bestPosition);
      this.feedback = { best, grade, attempt, explanation: reply.move
        ? `${explanation} 對方可以考慮回應 ${reply.move.san}。` : explanation };
      this.status = message;
    } catch {
      if (game === this.game) this.status = '暫時無法分析，請再試一次。';
    } finally {
      if (game === this.game) {
        engine?.dispose();
        this.#engine = null;
        this.onChange();
      }
    }
  }

  render() {
    const { original, score } = this.mistakes[this.index];
    const feedback = this.feedback;
    el('mistake-progress').textContent = `第 ${this.index + 1} 題，共 ${this.mistakes.length} 題`;
    el('mistake-status').textContent = this.status;
    el('mistake-feedback').hidden = !feedback;
    if (feedback) {
      el('mistake-answer').textContent = `建議 ${feedback.best.san}`;
      el('mistake-explanation').textContent = feedback.explanation;
      const previous = `原局 ${original.san} · ${score}%`;
      el('mistake-attempt').textContent = feedback.attempt
        ? `${previous}　｜　本次 ${feedback.attempt.san} · ${feedback.grade}%` : previous;
    }
    el('mistake-reveal').hidden = !!feedback;
    el('mistake-reveal').disabled = !!this.#engine;
    el('mistake-retry').hidden = !feedback;
    el('mistake-next').hidden = !feedback;
    el('mistake-next').textContent = this.index + 1 < this.mistakes.length ? '下一題' : '完成復習';
  }
}
