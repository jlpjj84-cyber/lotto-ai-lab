import { STRATEGIES } from './lotto-strategies.js';
import { AUTO_CHAIN_ID } from './chain-auto.js';
import { currentChainRecommendation } from './chain-auto-report.js';
import { createManualRecord } from './manual-generation.js';
import { scheduleFor } from './lotto-calendar.js';
import { DEFAULT_SEED } from './research-math.js';

const letter = i => 'ABCDE'[i];
const icon = `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
  <rect x="8" y="8" width="12" height="13" rx="2.3"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/></svg>`;

export function shortDate(round) {
  const [,month,day] = scheduleFor(round).date.split('-');
  return `${Number(month)}월 ${Number(day)}일 (토)`;
}

export function balls(numbers, hits) {
  return numbers.map(n => {
    const matched = !hits || hits.includes(n);
    return `<span class="home-ball band-${matched ? Math.ceil(n/10) : 0}">${n}</span>`;
  }).join(' ');
}

export function validLine(line) {
  return Array.isArray(line) && line.length === 6 && line.every((n,i) =>
    Number.isInteger(n) && n >= 1 && n <= 45 && (!i || n > line[i-1]));
}

export const HOME_KEY = 'lotto_lab_home_choice_v1';
const CUSTOM = 'custom';
const methods = new Map([['random','균등 무작위'], ...STRATEGIES.filter(([k]) => k !== 'random'),
  [AUTO_CHAIN_ID, '연쇄 실험']]);
const complete = lines => Array.isArray(lines) && lines.length === 5 && lines.every(validLine);
const clone = lines => lines.map(line => [...line]);

function readChoices() {
  try { return JSON.parse(localStorage.getItem(HOME_KEY)) || {}; }
  catch { return {}; }
}

export function choiceFor(round, saved = readChoices()) {
  const item = saved.rounds?.[round];
  if (item?.round !== round || !(methods.has(item.method) || item.method === CUSTOM) ||
      !complete(item.lines) || !Number.isInteger(item.seed) || item.seed < 0 || item.seed > 0xffffffff ||
      !Number.isFinite(Date.parse(item.generatedAtUTC)) ||
      Date.parse(item.generatedAtUTC) >= Date.parse(scheduleFor(round).cutoffUTC)) return null;
  return item;
}

export function initialChoice(round, saved = readChoices()) {
  const item = choiceFor(round, saved);
  const preferred = methods.has(saved.preferred) ? saved.preferred : 'random';
  return { method:item?.method ?? preferred, preferred, seed:item?.seed ?? DEFAULT_SEED,
    custom:item?.method === CUSTOM ? item.lines : complete(item?.custom) ? item.custom : null };
}

// Only explicit choices are recorded here. Never write a purchase or an official prediction.
export function saveChoice(round, choice, lines, now = new Date()) {
  const entry = { round, method:choice.method, seed:choice.seed, custom:choice.custom,
    lines, generatedAtUTC:now.toISOString() };
  const rounds = { [round]:entry };
  if (!choiceFor(round, { rounds })) return false;
  try {
    const saved = readChoices();
    if (choiceFor(round+1, saved)) return false;
    const previous = choiceFor(round-1, saved);
    if (previous) rounds[round-1] = previous;
    localStorage.setItem(HOME_KEY, JSON.stringify({ preferred:choice.preferred, rounds }));
    return true;
  } catch { return false; }
}

export function homeLines(rows, round, choice, record, now = new Date()) {
  if (now.getTime() >= Date.parse(scheduleFor(round).cutoffUTC)) return null;
  if (choice.method === CUSTOM) return complete(choice.custom) ? clone(choice.custom) : null;
  if (choice.method === AUTO_CHAIN_ID) {
    const rec = currentChainRecommendation(record, now.getTime());
    return rec?.round === round && rec.through === round-1 && complete(rec.lines) ? rec.lines : null;
  }
  const manual = createManualRecord(rows, { strategy:choice.method, games:5, seed:choice.seed,
    uniqueLines:false, spread:false, id:'home-preview', now });
  return manual.round === round ? manual.lines : null;
}

const all = Array.from({ length:45 }, (_,i) => i+1);
export function fillLine(selected, random = Math.random) {
  const pool = all.filter(n => !selected.includes(n));
  const filled = [...selected];
  while (filled.length < 6) filled.push(pool.splice(Math.floor(random()*pool.length), 1)[0]);
  return filled.sort((a,b) => a-b);
}

function openEditor(dialog, lines, start, apply) {
  const draft = clone(lines);
  let game = start;
  dialog.innerHTML = `
    <div class="home-row"><h2 id="homeEditTitle">번호 직접 선택</h2>
      <button class="home-link" data-cancel>취소</button></div>
    <div class="pick-tabs">${draft.map((_,i) => `<button data-game="${i}">${letter(i)}</button>`).join('')}</div>
    <div class="home-row">
      <strong data-count role="status"></strong>
      <button class="home-link" data-clear>비우기</button>
    </div>
    <div class="pick-grid">${all.map(n => `<button data-number="${n}">${n}</button>`).join('')}</div>
    <p class="pick-hint" aria-live="polite"></p>
    <div class="pick-actions">
      <button class="btn" data-fill>나머지 자동</button>
      <button class="home-copy-all" data-apply>적용</button>
    </div>`;
  const find = key => dialog.querySelector(key);
  function reflect() {
    const selected = draft[game];
    dialog.querySelectorAll('[data-game]').forEach((b,i) => {
      b.setAttribute('aria-pressed', String(i === game));
      b.textContent = letter(i) + (draft[i].length < 6 ? ' · '+draft[i].length : '');
    });
    dialog.querySelectorAll('[data-number]').forEach((b,i) => {
      const on = selected.includes(i+1);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !on && selected.length === 6;
    });
    find('[data-count]').textContent = letter(game)+'게임 · '+selected.length+' / 6개';
    find('[data-apply]').disabled = !complete(draft);
    find('[data-fill]').disabled = selected.length === 6;
    const incomplete = draft.findIndex(line => line.length < 6);
    find('.pick-hint').textContent = selected.length < 6 ? '번호를 '+(6-selected.length)+'개 더 선택해 주세요.' :
      incomplete >= 0 ? letter(incomplete)+'게임에 번호를 더 선택해 주세요.' : '선택된 번호를 한 번 더 누르면 해제돼요.';
  }
  dialog.onclick = e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.hasAttribute('data-cancel')) return dialog.close();
    if (b.hasAttribute('data-apply') && complete(draft)) {
      dialog.close();
      apply(draft);
      return;
    }
    if (b.hasAttribute('data-game')) game = Number(b.dataset.game);
    if (b.hasAttribute('data-clear')) draft[game] = [];
    if (b.hasAttribute('data-fill')) draft[game] = fillLine(draft[game]);
    if (b.hasAttribute('data-number')) {
      const n = Number(b.dataset.number);
      const line = draft[game];
      if (line.includes(n)) line.splice(line.indexOf(n),1);
      else if (line.length < 6) { line.push(n); line.sort((a,b) => a-b); }
    }
    reflect();
  };
  reflect();
  dialog.showModal();
  find('[data-game="'+game+'"]').focus();
}

// The home selector stays available independently of the background chain calculation.
export function mountHomePicks(service, copyLines) {
  const mount = document.querySelector('[data-auto-chain="overview"]');
  const editor = document.createElement('dialog');
  editor.className = 'home-editor';
  editor.setAttribute('aria-labelledby', 'homeEditTitle');
  document.body.append(editor);
  let rows, round, cutoff, choice, lines, timeout, pendingChoice = false;
  const selector = () => mount.querySelector('select');

  function remember() {
    pendingChoice = false;
    const ok = saveChoice(round, choice, lines);
    if (!ok) mount.querySelector('[data-auto-copy-status]').textContent = '저장할 수 없어 이 화면에만 적용했어요.';
  }

  function paint() {
    if (!round) return;
    const expired = Date.now() >= Date.parse(cutoff);
    if (expired) {
      editor.close();
      lines = null;
      mount.innerHTML = '<p class="notice">추천 마감 후에는 다음 추첨 결과가 반영되면 번호를 고를 수 있어요.</p>';
      return;
    }
    const chain = choice.method === AUTO_CHAIN_ID;
    const custom = choice.method === CUSTOM;
    const state = service.getState();
    const focusSelect = document.activeElement === selector();
    let error = chain && ['loading','running','idle'].includes(state.phase)
      ? '연쇄 분석 중입니다. 다른 방식도 선택할 수 있어요.'
      : '연쇄 분석 실패 또는 자료 부족으로 현재 추천을 표시할 수 없습니다. 다른 방식을 골라 주세요.';
    try { lines = homeLines(rows, round, choice, state.record); }
    catch (e) { lines = null; error = e.message; }
    const options = [...methods, ...(choice.custom ? [[CUSTOM,'직접 선택']] : [])];
    const controls = chain ? '<button class="home-link" data-auto-lab>선정 근거 ›</button>' :
      custom ? '<button class="home-link" data-edit="0">번호 수정</button>' :
      '<button class="home-link" data-redraw>↻ 다시 뽑기</button>';
    const tip = custom ? '이번 회차에만 적용 · 이 기기에 저장' :
      chain ? '연쇄 실험 · 사전 확정 전략과 별도' :
      choice.method === 'random' ? '게임별로 6개 번호를 무작위로 선택' : 'A~D 전략 적용 · E 무작위';
    mount.innerHTML = `<div class="home-row">
      <div><h1>${round}회 추천 번호</h1><small>${shortDate(round)} · 5게임</small></div>
      <button class="home-copy-all" data-auto-copy ${lines ? '' : 'disabled'}>${icon}전체 복사</button>
    </div>
    <div class="home-row pick-method">
      <label for="homeMethod">추천 방식</label>
      <select id="homeMethod">${options.map(([id,name]) =>
        `<option value="${id}" ${choice.method === id ? 'selected' : ''}>${name}</option>`).join('')}</select>
      ${controls}
    </div>
    <p data-auto-status role="status" ${lines ? 'hidden' : ''}></p>
    ${lines ? `<div class="home-games">${lines.map((line,i) => `
      <div class="home-game" data-auto-recommended-line>
        <strong>${letter(i)}</strong>
        <button class="pick-line home-balls" data-edit="${i}" aria-label="${letter(i)}게임 ${line.join(', ')} 번호 수정"
                title="${letter(i)}게임 번호 수정">${balls(line)}</button>
        <button class="home-copy" aria-label="${letter(i)}게임 번호 복사" title="${letter(i)}게임 복사">${icon}</button>
      </div>`).join('')}</div>
      <div class="home-row home-meta">
        <small data-auto-copy-status role="status">${tip}</small>
        ${custom ? '<button class="home-link" data-restore>추천으로 복귀</button>' :
          '<button class="home-link" data-edit="0">번호 직접 선택 ›</button>'}
      </div>` : ''}`;
    if (focusSelect) selector().focus({preventScroll:true});
    if (!lines) {
      mount.querySelector('[data-auto-status]').textContent = error;
      return;
    }
    const rendered = lines;
    const onCopy = () => { if (rendered === lines) remember(); };
    copyLines(mount.querySelector('[data-auto-copy]'), mount, lines, cutoff, onCopy);
    mount.querySelectorAll('.home-copy').forEach((b,i) => copyLines(b, mount, [lines[i]], cutoff, onCopy));
    if (pendingChoice) remember();
  }

  function choose(method) {
    pendingChoice = true;
    choice.method = method;
    if (method !== CUSTOM) choice.preferred = method;
    paint();
  }

  mount.addEventListener('change', event => {
    if (event.target === selector()) choose(event.target.value);
  });
  mount.addEventListener('click', event => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-auto-lab')) return document.querySelector('[data-tab="chains"]').click();
    if (Date.now() >= Date.parse(cutoff)) return paint();
    if (b.hasAttribute('data-restore')) choose(choice.preferred);
    if (b.hasAttribute('data-redraw')) {
      choice.seed = crypto.getRandomValues(new Uint32Array(1))[0];
      choose(choice.method);
    }
    if (b.hasAttribute('data-edit') && lines) {
      const index = Number(b.dataset.edit);
      openEditor(editor, lines, index, draft => {
        if (Date.now() >= Date.parse(cutoff)) return paint();
        choice.custom = draft;
        choose(CUSTOM);
        mount.querySelector('.pick-line[data-edit="'+index+'"]')?.focus({preventScroll:true});
      });
    }
  });

  function update(nextRows, reset = false) {
    if (!nextRows?.length) return;
    rows = nextRows;
    const target = rows.reduce((last,r) => Math.max(last,r.round),0)+1;
    if (target !== round || reset) {
      editor.close();
      pendingChoice = false;
      round = target;
      choice = initialChoice(round);
      cutoff = scheduleFor(round).cutoffUTC;
      clearTimeout(timeout);
      const wait = Date.parse(cutoff) - Date.now();
      if (wait > 0 && wait < 2147483647) timeout = setTimeout(paint,wait+10);
    }
    paint();
  }
  service.subscribe(() => {
    if (choice?.method === AUTO_CHAIN_ID && !editor.open) paint();
  });
  window.addEventListener('lotto-draws-changed', e => update(e.detail));
  window.addEventListener('lotto-home-reset', () => {
    try { localStorage.removeItem(HOME_KEY); } catch { /* Storage can be disabled. */ }
    update(rows,true);
  });
  window.addEventListener('storage', event => {
    if ((event.key === HOME_KEY || event.key === null) && !editor.open) update(rows,true);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() >= Date.parse(cutoff)) paint();
  });
  update(window.lottoResearchDraws);
}
