// Publish only the previous experiment's five lines. Never recreate past picks.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoInputKey, verifyAutoSnapshot } from '../assets/chain-auto-record.js';
import { scheduleFor } from '../assets/lotto-calendar.js';
import { parseArchive } from './live-core.mjs';

export async function previousExperiment(rows, readSnapshot) {
  const draw = rows.at(-1), prior = rows.slice(0, -1);
  if (!prior.length || prior.at(-1).round !== draw.round - 1) return null;
  const { key } = await autoInputKey(prior);
  const snapshot = readSnapshot(`${draw.round - 1}-${key}.json`);
  if (!snapshot || !await verifyAutoSnapshot(snapshot, prior)) return null;
  const { result, generatedAtUTC } = snapshot;
  const rec = result.recommendation;
  const when = scheduleFor(draw.round);
  const issued = Date.parse(generatedAtUTC);
  if (rec.unavailable || result.analysisState === 'failed' || !result.data.complete ||
      rec.lines.length !== 5 || rec.round !== draw.round || rec.date !== when.date ||
      rec.cutoffUTC !== when.cutoffUTC || issued >= Date.parse(when.cutoffUTC) ||
      issued < Date.parse(prior.at(-1).date + 'T11:35:00Z')) return null;
  return { round: draw.round, lines: rec.lines, generatedAtUTC };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../data/', import.meta.url));
  const rows = parseArchive(readFileSync(join(root, 'draws.json')));
  let previous = null;
  try {
    previous = await previousExperiment(rows, name =>
      JSON.parse(readFileSync(join(root, 'chain-auto', 'snapshots', name), 'utf8')));
  } catch (err) {
    console.warn('No verified prior experiment for this draw:', err.message);
  }
  writeFileSync(process.argv[2], JSON.stringify(previous) + '\n');
}
