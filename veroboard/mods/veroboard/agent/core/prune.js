#!/usr/bin/env node
'use strict';
// Hourly cleanup, run by the board (user, 2026-12-17):
//   node prune.js --live t1,t2,... [--closed archive|keep] [--keep-days <n>|forever] [--dry-run]
// - A tab's card files (state/sessions, pings, subagents/<terminal>.json) go once it has been missing from --live on
//   every run for a full day. Nothing reads them after the tab closes. The first run that sees it missing records
//   the time in state/gone.json; a run that sees it again forgets it, so a brief gap in Herdr's list never counts.
// - Its open decisions, after the same day: archived as withdrawn ("Its tab closed."), unless --closed keep.
// - Archived decisions that ended more than --keep-days days ago (decide.js archive prune); forever keeps them all.
// An empty --live does nothing: Herdr's list is empty only while it starts.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { stateDir } = require('./session.js');

const DAY = 86400000;
const NAME = /^[A-Za-z0-9_-]+$/;
const FOLDERS = ['sessions', 'pings', 'subagents'];

function args(argv) {
  const o = { live: null, closed: 'archive', keepDays: 'forever', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--live') o.live = argv[++i] ?? '';
    else if (a === '--closed') o.closed = argv[++i];
    else if (a === '--keep-days') o.keepDays = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o.live === null) throw new Error('--live is required');
  if (!['archive', 'keep'].includes(o.closed)) throw new Error('--closed must be archive or keep');
  if (o.keepDays !== 'forever' && !(Number(o.keepDays) >= 1)) throw new Error('--keep-days must be a number of days or forever');
  return o;
}

function main() {
  const o = args(process.argv.slice(2));
  const live = new Set(o.live.split(',').map((x) => x.trim()).filter(Boolean));
  const report = { skipped: false, removed: [], withdrawn: [], pruned: 0 };
  if (!live.size) { report.skipped = true; console.log(JSON.stringify(report)); return; }

  const state = stateDir(), now = Date.now();
  const decide = path.join(__dirname, 'decide.js');
  const decisions = path.join(state, 'decisions');
  const names = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch (_) { return []; } };

  // Open decisions by terminal (ids from the files themselves; a damaged file is left alone).
  const open = new Map();
  for (const n of names(decisions)) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(decisions, n), 'utf8'));
      if (typeof d.terminal === 'string' && typeof d.id === 'string') open.set(d.terminal, [...(open.get(d.terminal) || []), d.id]);
    } catch (_) {}
  }
  const files = new Map();
  for (const f of FOLDERS) for (const n of names(path.join(state, f))) {
    const t = n.slice(0, -5);
    if (NAME.test(t)) files.set(t, [...(files.get(t) || []), path.join(state, f, n)]);
  }

  const goneFile = path.join(state, 'gone.json');
  let gone = {};
  try { gone = JSON.parse(fs.readFileSync(goneFile, 'utf8')) || {}; } catch (_) {}
  const next = {};
  for (const t of new Set([...files.keys(), ...open.keys()])) {
    if (live.has(t)) continue;
    const since = Number.isFinite(gone[t]) ? gone[t] : now;
    next[t] = since;
    if (now - since < DAY) continue;
    for (const file of files.get(t) || []) {
      if (!o.dryRun) fs.rmSync(file, { force: true });
      report.removed.push(path.relative(state, file));
    }
    if (o.closed === 'archive') for (const id of open.get(t) || []) {
      try {
        if (!o.dryRun) execFileSync(process.execPath, [decide, 'resolve', id, '--terminal', t, '--outcome', 'withdrawn', '--note', 'Its tab closed.'],
          { stdio: 'ignore', timeout: 10000 });
        report.withdrawn.push(`${t}/${id}`);
      } catch (_) { report.failed = [...(report.failed || []), `${t}/${id}`]; }
    }
    // Nothing left to clean: forget it. Kept decisions (--closed keep) keep their entry, so it isn't re-timed.
    if (!o.dryRun && !report.failed?.some((x) => x.startsWith(`${t}/`)) && (o.closed === 'archive' || !open.has(t))) delete next[t];
  }
  if (!o.dryRun) {
    const tmp = `${goneFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next) + '\n');
    fs.renameSync(tmp, goneFile);
  }

  if (o.keepDays !== 'forever') {
    if (o.dryRun) {
      for (const n of names(path.join(decisions, 'archive'))) {
        try { if (JSON.parse(fs.readFileSync(path.join(decisions, 'archive', n), 'utf8')).outcome.at < now - Number(o.keepDays) * DAY) report.pruned++; } catch (_) {}
      }
    } else {
      const out = execFileSync(process.execPath, [decide, 'archive', 'prune', '--days', String(o.keepDays)], { encoding: 'utf8', timeout: 10000 });
      report.pruned = Number(out.match(/pruned (\d+)/)?.[1] || 0);
    }
  }
  console.log(JSON.stringify(report));
}

try { main(); } catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
