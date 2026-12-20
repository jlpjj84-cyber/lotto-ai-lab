const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('four primary destinations and a reachable research hub', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const tabs = source => [...source.matchAll(/<button [^>]*data-tab="(\w+)"/g)].map(m => m[1]);
  const nav = page.match(/<nav class="home-nav"[\s\S]*?<\/nav>/)[0];
  assert.deepEqual(tabs(nav), ['overview', 'generator', 'records', 'lab']);
  const hub = page.match(/<section id="lab"[\s\S]*?<\/section>/)[0];
  assert.deepEqual(tabs(hub).sort(), ['archive','backtest','chains','data','live','montecarlo','patterns','statistics','strategy']);
  const panels = [...page.matchAll(/<section id="(\w+)" class="view/g)].map(m => m[1]);
  assert.deepEqual(tabs(page).sort(), panels.sort());
  for (const [,id] of page.matchAll(/data-jump="(\w+)"/g)) assert.ok(panels.includes(id));
});

const read = name => JSON.parse(fs.readFileSync(path.join(root, 'data', name), 'utf8'));
const draw = { round:1255, numbers:[4,14,16,23,31,45], bonus:27 };
const previous = { round:1255, generatedAtUTC:'2026-12-13T03:30:37.535Z', lines:[
  [12,13,18,34,37,45], [3,19,27,38,40,43], [6,16,24,33,39,44], [13,18,20,21,31,45], [12,14,17,34,36,42],
] };

test('the home review only scores the matching round and excludes the bonus from hits', async () => {
  const { reviewHTML } = await import('../assets/home.js');
  const html = reviewHTML(draw, previous);
  assert.match(html, /5게임 모두 미당첨/);
  assert.match(html, /D<b>2개/);
  assert.match(html, /B<b>0개/);
  const winner = { ...previous, lines:[[4,14,16,23,27,31], ...previous.lines.slice(1)] };
  assert.match(reviewHTML(draw, winner), /1게임 당첨 · 최고 2등/);
  for (const item of [null, { ...previous, round:1254 }, { ...previous, generatedAtUTC:'2026-12-19T11:00:00Z' },
    { ...previous, lines:[] }, { ...previous, lines:Array(5).fill([1,2,3,4,5,5]) }]) {
    assert.doesNotMatch(reviewHTML(draw, item), /미당첨|home-scores/);
  }
});

test('review publication verifies the historical snapshot and rejects post-cutoff or changed records', async () => {
  const { previousExperiment } = await import('../scripts/build-home-review.mjs');
  const { sealResearch } = await import('../assets/research-provenance.js');
  const { parseArchive } = await import('../scripts/live-core.mjs');
  const rows = parseArchive(fs.readFileSync(path.join(root,'data/draws.json'))).filter(r => r.round<=1255);
  const name = '1254-b80e0b4ca69f8a53722adf7edb0644ecff144eed5d2d16f94466d89f15226058.json';
  const snapshot = read('chain-auto/snapshots/'+name);
  const history = await previousExperiment(rows, file => { assert.equal(file, name); return snapshot; });
  assert.deepEqual(history, previous);
  const late = await sealResearch({ ...snapshot, generatedAtUTC:'2026-12-19T11:00:00Z' });
  assert.equal(await previousExperiment(rows, () => late), null);
  assert.equal(await previousExperiment(rows, () => null), null);
  snapshot.result.recommendation.lines[0][0] = 1;
  assert.equal(await previousExperiment(rows, () => snapshot), null);
});
