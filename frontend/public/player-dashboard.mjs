import { historyRow, historyTitle, replayHref } from './game-history.mjs';

const el = id => document.getElementById(id);
const shortDate = new Intl.DateTimeFormat('zh-Hant', { month: 'numeric', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('zh-Hant', { dateStyle: 'medium', timeStyle: 'short' });

function trendPoint(game) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.href = replayHref(game.id);
  link.setAttribute('aria-label', `${historyTitle(game)} · ${fullDate.format(game.updatedAt)} · 準確度 ${game.accuracy}% · 復盤`);
  const score = document.createElement('strong');
  score.textContent = `${game.accuracy}%`;
  const track = document.createElement('span');
  track.className = 'dashboard-trend-track';
  track.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('span');
  bar.style.height = `${game.accuracy}%`;
  track.append(bar);
  const day = document.createElement('time');
  day.dateTime = new Date(game.updatedAt).toISOString();
  day.textContent = shortDate.format(game.updatedAt);
  link.append(score, track, day);
  item.append(link);
  return item;
}

export class PlayerDashboard {
  #request;

  constructor(load, token, puzzleProgress) {
    this.load = load;
    this.token = token;
    this.puzzleProgress = puzzleProgress;
    el('dashboard-login').addEventListener('click', () => el('account-open').click());
    el('dashboard-retry').addEventListener('click', () => this.open());
  }

  close() { this.#request = null; }

  renderPuzzle() {
    const { streak, solvedToday } = this.puzzleProgress();
    el('dashboard-streak').textContent = `${streak} 天`;
    el('dashboard-puzzle-status').textContent = solvedToday ? '今日已完成' : '今日待解';
    el('dashboard-puzzle-link').textContent = solvedToday ? '再玩今日棋題' : '挑戰今日棋題';
  }

  async open() {
    this.renderPuzzle();
    const token = this.token();
    if (this.#request && this.#request.token === token) return;
    const request = { token };
    this.#request = request;
    el('dashboard-guest').hidden = !!token;
    el('dashboard-performance').hidden = true;
    el('dashboard-recent').hidden = true;
    el('dashboard-retry').hidden = true;
    const status = el('dashboard-status');
    status.textContent = token ? '正在載入對局紀錄…' : '';
    try {
      if (!token) return;
      const data = await this.load(token);
      if (this.#request !== request) return;
      this.renderGames(data);
      status.textContent = '';
    } catch (error) {
      if (this.#request !== request) return;
      status.textContent = error.message;
      el('dashboard-guest').hidden = error.status !== 401;
      el('dashboard-retry').hidden = error.status === 401;
    } finally {
      if (this.#request === request) this.#request = null;
    }
  }

  renderGames({ results: { wins, draws, losses }, accuracy, trend, recent }) {
    const completed = wins + draws + losses;
    el('dashboard-completed').textContent = completed;
    el('dashboard-win-rate').textContent = completed ? `${Math.round(100 * wins / completed)}%` : '—';
    el('dashboard-accuracy').textContent = accuracy === null ? '—' : `${accuracy}%`;
    el('dashboard-accuracy-note').textContent = trend.length ? `最近 ${trend.length} 盤已分析對局` : '分析棋譜後顯示';
    el('dashboard-wins').textContent = wins;
    el('dashboard-draws').textContent = draws;
    el('dashboard-losses').textContent = losses;
    const bar = el('dashboard-results-bar');
    bar.hidden = !completed;
    [wins, draws, losses].forEach((count, index) => { bar.children[index].style.flexGrow = count; });
    el('dashboard-trend').replaceChildren(...trend.map(trendPoint));
    el('dashboard-trend').hidden = !trend.length;
    el('dashboard-trend-empty').hidden = !!trend.length;
    el('dashboard-games').replaceChildren(...recent.map(game => historyRow(game)));
    el('dashboard-games').hidden = !recent.length;
    el('dashboard-games-empty').hidden = !!recent.length;
    el('dashboard-performance').hidden = false;
    el('dashboard-recent').hidden = false;
  }
}
