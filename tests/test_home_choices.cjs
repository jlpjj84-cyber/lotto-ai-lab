const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const api = import('../assets/home-picks.js');
const rows = JSON.parse(fs.readFileSync(path.join(__dirname,'../data/draws.json'))).draws
  .filter(row => row.round <= 1255).sort((a,b) => a.round-b.round);
const now = new Date('2026-12-20T09:00:00Z');
const cutoff = new Date('2026-12-26T11:00:00Z');
const manual = { method:'custom', preferred:'pairs', seed:645, custom:[
  [1,2,3,4,5,6], [7,8,9,10,11,12], [1,3,5,7,9,11], [4,16,28,39,41,45], [3,9,27,39,42,44],
] };

test('home defaults to random and reproduces all nine existing strategies for the same seed',async () => {
  const { homeLines, initialChoice, validLine } = await api;
  const { STRATEGIES, forecastAt } = await import('../assets/lotto-strategies.js');
  const choice = initialChoice(1256,{});
  assert.equal(choice.method,'random');
  const baseline = forecastAt(rows,1256);
  for (const [i,[method]] of STRATEGIES.entries()) {
    const lines = homeLines([...rows].reverse(),1256,{...choice,method},null,now);
    assert.deepEqual(lines,baseline[i]);
    assert.ok(lines.every(validLine));
  }
  assert.notDeepEqual(homeLines(rows,1256,{...choice,seed:42},null,now),homeLines(rows,1256,choice,null,now));
});

test('home uses only the matching chain experiment and never substitutes control lines',async () => {
  const { homeLines } = await api;
  const { AUTO_CHAIN_ID } = await import('../assets/chain-auto.js');
  const choice = { method:AUTO_CHAIN_ID };
  const record = { data:{last:1255}, result:{ model:{target:1256}, validation:{status:'test'},
    recommendation:{lines:manual.custom,cutoffUTC:cutoff.toISOString()}, control:{lines:manual.custom} } };
  assert.deepEqual(homeLines(rows,1256,choice,record,now),manual.custom);
  assert.equal(homeLines(rows,1256,choice,null,now),null);
  assert.equal(homeLines(rows,1257,choice,record,now),null);
  record.result.recommendation.unavailable = true;
  assert.equal(homeLines(rows,1256,choice,record,now),null);
  for (const method of [AUTO_CHAIN_ID,'random','custom']) {
    assert.equal(homeLines(rows,1256,{...manual,method},record,cutoff),null);
  }
});

test('partial auto-fill keeps selected numbers, returns six sorted unique numbers and leaves originals intact',async () => {
  const { fillLine, validLine, homeLines } = await api;
  for (let count=0; count<=6; count++) {
    const picks = [45,4,39,21,15,2].slice(0,count);
    const out = fillLine(picks,()=>0.7);
    assert.ok(validLine(out));
    assert.ok(picks.every(n=>out.includes(n)));
    assert.equal(picks.length,count);
  }
  const copy = homeLines(rows,1256,manual,null,now);
  copy[0][0]=40;
  assert.equal(manual.custom[0][0],1);
  for (const bad of [[0,2,3,4,5,6],[1,2,3,4,5,46],[1,1,2,3,4,5],[1,2,3,4,5]]) assert.equal(validLine(bad),false);
});

test('only home choices persist, drafts survive switching, and numbers never roll to another round',async t => {
  const { HOME_KEY, choiceFor, initialChoice, saveChoice, homeLines } = await api;
  const { reviewHTML } = await import('../assets/home.js');
  const store = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>store.get(key)??null, setItem:(key,val)=>store.set(key,val)
  }});
  t.after(()=>{ if(before) Object.defineProperty(globalThis,'localStorage',before); else delete globalThis.localStorage; });
  assert.ok(saveChoice(1256,manual,manual.custom,now));
  assert.deepEqual(initialChoice(1256),manual);
  const newMethod = {...manual,method:'random',preferred:'random',seed:77};
  const picked = homeLines(rows,1256,newMethod,null,now);
  assert.ok(saveChoice(1256,newMethod,picked,now));
  assert.deepEqual(initialChoice(1256),newMethod);
  assert.ok(saveChoice(1256,manual,manual.custom,now));
  assert.equal(initialChoice(1257).method,'pairs');
  assert.equal(initialChoice(1257).custom,null);
  assert.equal(saveChoice(1256,manual,manual.custom,cutoff),false);
  assert.ok(saveChoice(1257,manual,manual.custom,new Date('2026-12-27T00:00:00Z')));
  assert.match(reviewHTML({round:1256,numbers:[1,2,3,4,5,6],bonus:7},choiceFor(1256),true),/지난주 내 선택 결과/);
  assert.equal(saveChoice(1256,manual,manual.custom,now),false);
  assert.ok(saveChoice(1258,manual,manual.custom,new Date('2027-01-03T00:00:00Z')));
  assert.equal(choiceFor(1256),null);
  assert.deepEqual([...store.keys()],[HOME_KEY]);
  store.set(HOME_KEY,'corrupt');
  assert.equal(initialChoice(1256).method,'random');
  globalThis.localStorage.setItem=()=>{throw Error('Storage unavailable')};
  assert.equal(saveChoice(1256,manual,manual.custom,now),false);
});
