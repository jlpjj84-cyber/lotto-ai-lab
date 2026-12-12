import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPrediction, evaluatePrediction, evaluationPath, parseArchive, predictionPath, receiptPath, REPO,
  scheduleFor, statusContext, verifyEvaluation, verifyPrediction, verifyReceipt, verifyStatus,
} from './live-core.mjs';
import { EXTENDED_WINDOW_ROUND, latestClosedRound, predictionRound, predictionWindow } from '../assets/lotto-calendar.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const archivePath = 'data/draws.json';
const now = () => new Date();
const workflowPath = '.github/workflows/update.yml';
const healthPath = 'data/live-health.json';
export const roundHealthPath = round => `data/prediction-health/${round}.json`;
const full = path => join(root, path);
const json = path => JSON.parse(readFileSync(full(path), 'utf8'));
const serialized = value => `${JSON.stringify(value, null, 2)}\n`;
const cutoff = when => Date.parse(when.cutoffUTC);
const runsUrl = run => `https://github.com/${REPO}/actions/runs/${run}`;

export function writeNew(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serialized(data), { flag: 'wx' });
}

function setHealth(mode, status, round, reason) {
  const data = existsSync(full(healthPath)) ? json(healthPath) : { schema: 1 };
  data[mode] = { status, round, reason, checkedAtUTC: now().toISOString(), workflow: runsUrl(process.env.GITHUB_RUN_ID) };
  writeHealth(healthPath, data);
  if (mode === 'predict' && round >= EXTENDED_WINDOW_ROUND) {
    const path = roundHealthPath(round);
    const prior = existsSync(full(path)) ? json(path) : { schema: 1, round };
    writeHealth(path, { ...prior, attempt: data[mode] });
  }
  console.log(`[${mode}] ${status} ${round ?? ''} ${reason}`);
}

function writeHealth(path, data) {
  const target = full(path);
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  writeFileSync(temp, serialized(data));
  renameSync(temp, target);
}

function updateDrawArchive() {
  const fields = ['round', 'date', 'numbers', 'bonus'];
  const args = ['-B', 'scripts/update_draws.py'];
  if (process.env.MANUAL_ROUND) for (const field of fields) args.push(`--manual-${field}`, process.env[`MANUAL_${field.toUpperCase()}`] || '');
  const result = spawnSync('python', args, { cwd: root, stdio: 'inherit', timeout: 195_000 });
  assert.equal(result.status, 0, '공개 추첨 데이터 갱신에 실패했습니다.');
}

function git(args, allowFailure = false, cwd = root) {
  const result = spawnSync('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) {
    if (allowFailure) return null;
    // Do not emit remote URLs, command environment, or credential-related stderr.
    throw Error(`git ${args[0]} 실패 (${result.status ?? '시작 실패'})`);
  }
  return result.stdout;
}

function push(paths, message) {
  git(['add', '--', ...paths]);
  if (git(['diff', '--cached', '--quiet'], true) === null) {
    git(['commit', '-m', message]);
    git(['push', 'origin', 'HEAD:refs/heads/main']);
  }
  return git(['rev-parse', 'HEAD']).toString().trim();
}

async function github(path, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    method: options.method || 'GET', body: options.body && JSON.stringify(options.body),
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'LottoLab-4.1' },
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  assert(response.ok, `GitHub ${options.method || 'GET'} ${path.split('/')[0]} 응답 ${response.status}`);
  return response.json();
}

function readOfficial(rounds = []) {
  const result = spawnSync('python', ['-B', 'scripts/live_official.py', ...rounds.map(String)], {
    cwd: root, encoding: 'utf8', timeout: 165_000, maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) {
    if (result.stderr) process.stderr.write(result.stderr);
    throw Error('동행복권 공식 자료를 확인하지 못했습니다.');
  }
  return JSON.parse(result.stdout);
}

export function commitEvidence(round, cwd = root) {
  const path = predictionPath(round);
  // Each round is a distinct immutable path; --follow can incorrectly traverse
  // a similar previous round as a copy, even when this file was never changed.
  const log = git(['log', '--no-renames', '--format=%x00%H', '--name-status', 'HEAD', '--', path], false, cwd).toString();
  const history = log.split('\0').slice(1).map(entry => {
    const [sha, ...lines] = entry.trim().split('\n').filter(Boolean);
    return { sha, changes: lines.map(line => line.split('\t')) };
  });
  assert(history.length === 1, `${round}회 예측 파일이 추가된 뒤 변경되었습니다.`);
  const [{ sha, changes }] = history;
  assert(/^[a-f0-9]{40}$/.test(sha) && changes.length === 1 && changes[0][0] === 'A' && changes[0][1] === path,
    `${round}회 예측 파일이 신규 추가 커밋으로 확정되지 않았습니다.`);
  // Do not follow copies, but reject a rename into the canonical path.
  const renames = git(['diff-tree', '--root', '-r', '-M', '--no-commit-id', '--name-status', sha], false, cwd).toString().trim().split('\n');
  assert(!renames.some(line => {
    const [status, , destination] = line.split('\t');
    return status.startsWith('R') && destination === path;
  }), `${round}회 예측 파일이 이름 변경으로 추가되었습니다.`);
  assert(git(['merge-base', '--is-ancestor', sha, 'HEAD'], true, cwd) !== null, '예측 커밋이 main 이력에 없습니다.');
  const committed = git(['show', `${sha}:${path}`], false, cwd);
  assert(committed.equals(readFileSync(join(cwd, path))), '현재 예측 파일과 확정 커밋이 다릅니다.');
  const archive = git(['show', `${sha}:${archivePath}`], false, cwd);
  const record = JSON.parse(committed);
  assert(record.round === round, '예측 파일의 회차가 일치하지 않습니다.');
  return { sha, record: verifyPrediction(record, archive) };
}

async function verifyRun(record, status, predictionCommit) {
  const run = await github(`actions/runs/${record.runId}`);
  assert(run.path?.split('@')[0] === workflowPath && run.head_branch === 'main' && run.head_repository?.full_name === REPO &&
    ['schedule', 'workflow_dispatch'].includes(run.event) && Date.parse(run.created_at) <= Date.parse(status.created_at) &&
    /^[a-f0-9]{40}$/.test(run.head_sha || '') && git(['merge-base', '--is-ancestor', run.head_sha, predictionCommit], true) !== null,
    'GitHub 서버 확인 기록의 워크플로 출처가 일치하지 않습니다.');
}

async function checkEvidence(round, { attest = false } = {}) {
  const { sha, record } = commitEvidence(round);
  const path = receiptPath(round);
  const existing = existsSync(full(path)) ? json(path) : null;
  const statuses = await github(`commits/${sha}/statuses?per_page=100`);
  assert(Array.isArray(statuses) && statuses.length < 100, 'GitHub 확인 기록 목록을 완전히 읽지 못했습니다.');
  let receipt = null;
  for (const status of statuses) {
    if (status.context !== statusContext(round) || (existing && existing.statusId !== status.id)) continue;
    try { receipt = verifyStatus(record, sha, status); } catch { continue; }
    await verifyRun(record, status, sha);
    break;
  }
  if (!receipt && attest && record.runId === process.env.GITHUB_RUN_ID && now() < new Date(record.cutoffUTC)) {
    const status = await github(`statuses/${sha}`, { method: 'POST', body: {
      state: 'success', context: statusContext(round), description: `sha256:${record.sha256}`,
      target_url: runsUrl(record.runId),
    } });
    receipt = verifyStatus(record, sha, status);
    await verifyRun(record, status, sha);
  }
  if (existing) assert.deepEqual(receipt, existing, 'GitHub 확인 기록을 다시 검증하지 못했습니다.');
  return { record, receipt, newReceipt: receipt && !existing };
}

async function predict() {
  const started = now();
  const round = predictionRound(started);
  const when = scheduleFor(round);
  if (started < new Date(when.opensUTC)) {
    setHealth('predict', 'early', round, '회차 확정 시간이 아직 시작되지 않았습니다.');
    return;
  }
  if (!existsSync(full(predictionPath(round)))) {
    assert(predictionWindow(started), '토요일 20:00 KST 마감이 지나 새 예측을 생성할 수 없습니다.');
    const latest = readOfficial().latest;
    const generated = now();
    assert(predictionWindow(generated)?.round === round, '공식 자료 확인 중 회차 확정 시간이 끝났습니다.');
    const record = createPrediction(readFileSync(full(archivePath)), generated, latest, process.env.GITHUB_RUN_ID);
    assert(predictionWindow(now())?.round === round, '예측 계산 중 회차 확정 시간이 끝났습니다.');
    writeNew(full(predictionPath(round)), record);
    push([predictionPath(round)], `data: freeze pre-draw prediction ${round}`);
  }
  const { receipt, newReceipt } = await checkEvidence(round, { attest: true });
  if (newReceipt) writeNew(full(receiptPath(round)), receipt);
  setHealth('predict', receipt ? 'confirmed' : 'unconfirmed', round,
    receipt ? '마감 전 GitHub 커밋 확인 완료' : '마감 전 GitHub 확정 기록 없음');
  if (!receipt) process.exitCode = 1;
}

export function closedPredictionStatus(round, cwd = root) {
  const file = path => join(cwd, path);
  if (!existsSync(file(predictionPath(round)))) return 'missing';
  if (!existsSync(file(receiptPath(round)))) return 'unconfirmed';
  try {
    const { record, sha } = commitEvidence(round, cwd);
    const receipt = JSON.parse(readFileSync(file(receiptPath(round)), 'utf8'));
    verifyReceipt(record, receipt);
    assert.equal(receipt.commit, sha);
    return 'confirmed';
  } catch (error) {
    console.error(`${round}회 확정 증빙 검증 실패: ${error.message}`);
    return 'invalid';
  }
}

function auditPredictions() {
  const checked = now();
  const latest = latestClosedRound(checked);
  for (let round = EXTENDED_WINDOW_ROUND; round <= latest; round++) {
    const path = roundHealthPath(round);
    const prior = existsSync(full(path)) ? json(path) : { schema: 1, round };
    if (prior.status === 'confirmed' && round < latest) continue;
    const status = closedPredictionStatus(round);
    if (status !== prior.status) {
      writeHealth(path, { ...prior, status, checkedAtUTC: checked.toISOString(), workflow: runsUrl(process.env.GITHUB_RUN_ID) });
    }
    if (status !== 'confirmed' && (round === latest || status !== prior.status)) {
      console.error(`${round}회 마감 전 확정 예측 없음 (${status})`);
      process.exitCode = 1;
    }
  }
}

export async function deliverMissingAlert(health, send, save) {
  if (health.round < EXTENDED_WINDOW_ROUND || health.telegram ||
      !['missing', 'unconfirmed', 'invalid'].includes(health.status)) return;
  const messageId = await send(health.round, health.status);
  assert(Number.isSafeInteger(messageId) && messageId > 0, '텔레그램 발송 확인 실패');
  save({ ...health, telegram: { messageId, sentAtUTC: now().toISOString() } });
}

async function sendTelegram(round, status) {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = process.env;
  assert(token && chat, '텔레그램 발송 설정이 필요합니다.');
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ chat_id: chat, text: `Lotto AI Lab: ${round}회 마감 전 확정 예측 없음 (${status})\n${runsUrl(process.env.GITHUB_RUN_ID)}`,
        link_preview_options: { is_disabled: true } }),
    });
    const data = response.ok ? await response.json() : null;
    assert(data?.ok === true);
    return data.result?.message_id;
  } catch {
    throw Error('텔레그램 발송 요청을 확인하지 못했습니다.');
  }
}

async function notifyMissing() {
  for (const round of listRounds('prediction-health')) {
    const path = roundHealthPath(round);
    try {
      await deliverMissingAlert(json(path), sendTelegram, updated => {
        writeHealth(path, updated);
        push([path], `data: record missing prediction alert ${round}`);
      });
    } catch (error) {
      console.error(`${round}회 알림 실패: ${error.message}`);
      // Stop if a delivery marker could not be persisted. Never resend it in this run.
      if (json(path).telegram) throw error;
      process.exitCode = 1;
    }
  }
}

export function listRounds(directory, cwd = root) {
  const path = join(cwd, 'data', directory);
  if (!existsSync(path)) return [];
  return readdirSync(path).filter(name => /^[1-9][0-9]{0,3}\.json$/.test(name)).map(name => Number(name.slice(0, -5))).sort((a, b) => a - b);
}

async function evaluate() {
  const archive = new Map(parseArchive(readFileSync(full(archivePath))).map(row => [row.round, row]));
  const all = listRounds('predictions');
  const attempted = all.filter(round => now().getTime() >= cutoff(scheduleFor(round)) &&
    (!existsSync(full(evaluationPath(round))) || json(evaluationPath(round)).strategies.some(row => row.unpriced)));
  if (!attempted.length) {
    setHealth('evaluate', 'idle', all.at(-1) ?? null, '평가할 새 확정 예측이 없습니다.');
    return;
  }
  const pending = [];
  const waiting = [];
  const invalid = [];
  const errors = [];
  for (const round of attempted) {
    try {
      const { record, receipt, newReceipt } = await checkEvidence(round);
      if (newReceipt) writeNew(full(receiptPath(round)), receipt);
      if (receipt) pending.push({ record, receipt });
      else invalid.push(round);
    } catch (error) {
      errors.push(round);
      console.error(`${round}회 확인 실패: ${error.message}`);
    }
  }
  let count = 0;
  if (pending.length) {
    const official = new Map(readOfficial(pending.map(item => item.record.round)).draws.map(row => [row.round, row]));
    for (const { record, receipt } of pending) {
      const round = record.round;
      if (!archive.has(round) || !official.has(round)) { waiting.push(round); continue; }
      try {
        const path = evaluationPath(round);
        const fresh = evaluatePrediction(record, receipt, official.get(round), archive.get(round), now());
        if (existsSync(full(path))) {
          const previous = json(path);
          verifyEvaluation(previous, record, receipt, archive.get(round));
          const oldPrizes = previous.official.prizes;
          for (const [rank, amount] of Object.entries(oldPrizes)) {
            if (amount > 0 && fresh.official.prizes[rank] > 0) assert.equal(fresh.official.prizes[rank], amount, '발표된 당첨금과 충돌합니다.');
          }
          const nextDraw = { ...fresh.official, prizes: { ...oldPrizes,
            ...Object.fromEntries(Object.entries(fresh.official.prizes).filter(([, value]) => value > 0)) } };
          const updated = evaluatePrediction(record, receipt, nextDraw, archive.get(round), now());
          if (updated.strategies.reduce((sum, row) => sum + row.unpriced, 0) >= previous.strategies.reduce((sum, row) => sum + row.unpriced, 0)) {
            waiting.push(round);
            continue;
          }
          const revision = `data/evaluation-revisions/${round}/${previous.sha256}.json`;
          writeNew(full(revision), previous);
          writeFileSync(full(path), serialized(updated));
        } else writeNew(full(path), fresh);
        count++;
      } catch (error) {
        errors.push(round);
        console.error(`${round}회 평가 실패: ${error.message}`);
      }
    }
  }
  const note = [`${count}회 평가`, waiting.length ? `결과·금액 대기 ${waiting.join(', ')}` : '',
    invalid.length ? `마감 증빙 없음 ${invalid.join(', ')}` : '', errors.length ? `검증 실패 ${errors.join(', ')}` : ''].filter(Boolean).join(' · ');
  setHealth('evaluate', errors.length ? 'error' : waiting.length ? 'waiting' : 'checked', attempted.at(-1), note);
  if (errors.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const mode = process.argv[2];
  assert(['predict', 'evaluate', 'audit', 'notify'].includes(mode) && process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === REPO &&
    process.env.GITHUB_REF === 'refs/heads/main' && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID || '') && process.env.GH_TOKEN,
    '실전 기록은 대상 저장소의 main GitHub Actions에서만 처리합니다.');
  try {
    if (mode === 'predict') await predict();
    else if (mode === 'audit') auditPredictions();
    else if (mode === 'notify') await notifyMissing();
    else {
      updateDrawArchive();
      await evaluate();
    }
  } catch (error) {
    if (mode === 'predict') {
      const checked = now();
      const round = predictionRound(checked);
      const late = checked.getTime() >= cutoff(scheduleFor(round)) && !existsSync(full(predictionPath(round)));
      setHealth(mode, late ? 'late' : 'error', round, error.message);
    } else if (mode === 'evaluate') setHealth(mode, 'error', null, error.message);
    console.error(error.message);
    process.exitCode = 1;
  }
}
