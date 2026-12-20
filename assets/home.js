import { scoreTickets } from './lotto-scoring.js';
import { scheduleFor } from './lotto-calendar.js';

const letter = i => 'ABCDE'[i];
const icon = `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
  <rect x="8" y="8" width="12" height="13" rx="2.3"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/></svg>`;

function shortDate(round) {
  const [,month,day] = scheduleFor(round).date.split('-');
  return `${Number(month)}월 ${Number(day)}일 (토)`;
}

function balls(numbers, hits) {
  return numbers.map(n => {
    const matched = !hits || hits.includes(n);
    return `<span class="home-ball band-${matched ? Math.ceil(n/10) : 0}">${n}</span>`;
  }).join(' ');
}

export function showHomePicks(output, current, cutoffUTC, copyLines) {
  const { round, lines, through } = current;
  output.innerHTML = `<div class="home-row">
    <div><h1>${round}회 추천 번호</h1><small>${shortDate(round)} · 연쇄 실험 5게임</small></div>
    <button class="home-copy-all" data-auto-copy>${icon}전체 복사</button>
  </div>
  <div class="home-games">${lines.map((line,i) => `
    <div class="home-game" data-auto-recommended-line>
      <strong>${letter(i)}</strong><span class="home-balls">${balls(line)}</span>
      <button class="home-copy" aria-label="${letter(i)}게임 번호 복사" title="${letter(i)}게임 복사">${icon}</button>
    </div>`).join('')}</div>
  <div class="home-row home-meta">
    <small data-auto-copy-status role="status">${through}회까지의 추첨 결과 기준</small>
    <button class="home-link" data-auto-lab>선정 근거 보기 ›</button>
  </div>`;
  copyLines(output.querySelector('[data-auto-copy]'), output, lines, cutoffUTC);
  output.querySelectorAll('.home-copy').forEach((button,i) => copyLines(button, output, [lines[i]], cutoffUTC));
}

function validLine(line) {
  return Array.isArray(line) && line.length === 6 && line.every((n,i) =>
    Number.isInteger(n) && n >= 1 && n <= 45 && (!i || n > line[i-1]));
}

export function reviewHTML(draw, previous) {
  const heading = '<h3>지난주 연쇄 추천 결과</h3>';
  if (!previous || previous.round !== draw.round || !Array.isArray(previous.lines) ||
      previous.lines.length !== 5 || !previous.lines.every(validLine) ||
      !(Date.parse(previous.generatedAtUTC) < Date.parse(scheduleFor(draw.round).cutoffUTC))) {
    return heading + '<p class="home-muted">이 회차에 확인할 수 있는 연쇄 추천 기록이 없습니다.</p>';
  }
  const { games } = scoreTickets(previous.lines, draw);
  const best = Math.max(...games.map(game => game.matches));
  const winners = games.filter(game => game.rank);
  const label = winners.length ? `${winners.length}게임 당첨 · 최고 ${Math.min(...winners.map(g => g.rank))}등` : '5게임 모두 미당첨';
  return `<div class="home-row">${heading}<span>최고 <b>${best}개</b> 일치</span></div>
    <div class="home-scores">${games.map((game,i) =>
      `<div class="${best && game.matches === best ? 'best' : ''}">${letter(i)}<b>${game.matches}개</b></div>`).join('')}</div>
    <details class="home-compare">
      <summary><span>${label}</span><span class="home-link">번호 대조</span></summary>
      ${previous.lines.map((line,i) => `<div class="home-row">
        <b>${letter(i)}</b><span class="home-balls">${balls(line,draw.numbers)}</span>
        <span>${games[i].rank ? games[i].rank + '등' : games[i].matches + '개'}</span>
      </div>`).join('')}
      <small>본번호 일치만 색으로 표시합니다. 연쇄 실험 기록은 실제 구매 내역 및 사전 확정 9개 전략과 별도입니다.</small>
    </details>`;
}

export function mountHomeReview() {
  const result = document.getElementById('homeDraw');
  const review = document.getElementById('homeReview');
  let request;
  async function show(rows) {
    if (!rows?.length) return;
    const draw = rows.reduce((a,b) => a.round > b.round ? a : b);
    result.innerHTML = `<div class="home-row"><h2>${draw.round}회 당첨 번호</h2><span>${shortDate(draw.round)}</span></div>
      <div class="home-balls home-winning">${balls(draw.numbers)} <span aria-label="보너스">+</span> ${balls([draw.bonus])}</div>`;
    request?.abort();
    const current = request = new AbortController();
    const timer = setTimeout(() => current.abort(), 10000);
    review.textContent = '연쇄 추천 기록 확인 중…';
    try {
      const response = await fetch('./data/chain-auto/previous.json', { cache:'no-store', signal:current.signal });
      if (!response.ok) throw Error('No previous results');
      const previous = await response.json();
      if (request === current) review.innerHTML = reviewHTML(draw,previous);
    } catch {
      if (request === current) review.textContent = '연쇄 추천 기록을 불러올 수 없습니다.';
    } finally {
      clearTimeout(timer);
    }
  }
  window.addEventListener('lotto-draws-changed', event => show(event.detail));
  show(window.lottoResearchDraws);
}
