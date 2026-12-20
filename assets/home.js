import { scoreTickets } from './lotto-scoring.js';
import { scheduleFor } from './lotto-calendar.js';

import { balls, validLine, shortDate, choiceFor } from './home-picks.js';

const letter = i => 'ABCDE'[i];

export function reviewHTML(draw, previous, personal = false) {
  const heading = personal ? '<h3>지난주 내 선택 결과</h3>' : '<h3>지난주 연쇄 추천 결과</h3>';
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
      <small>본번호 일치만 색으로 표시합니다. ${personal ? '이 브라우저에서 마지막으로 고른 조합입니다. 기기 시각을 기준으로 합니다.' : '연쇄 실험 기록입니다.'} 구매 기록 및 사전 확정 성과와 별도입니다.</small>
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
    const chosen = choiceFor(draw.round);
    if (chosen) {
      request = null;
      review.innerHTML = reviewHTML(draw, chosen, true);
      return;
    }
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
