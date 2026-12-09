'use strict';

// Whether the agy that ran this hook is the Herdr terminal's own agent (user, 2026-12-09: t86, a Claude session, ran two
// `agy -p` reviews from its shell; they inherited HC_TERMINAL_ID=t86, and the board's agy hooks wrote Gemini onto
// t86's card, pinged it, and pointed its tasks' session at a reviewer). An agy that another program started (Claude's
// Bash tool, a script, agy inside agy) shares the terminal's environment but isn't what the terminal runs.
// The test: the nearest agy above this process (hook → sh -c → agy) is the terminal's foreground program, by pid, as
// `hc get <terminal>` gives it (foreground.pid). Anything unknown (no hc, no ps, no agy above) says no: the board's
// hooks then do nothing, which is the safe side.
function ownTerminal() {
  const id = process.env.HC_TERMINAL_ID;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) return;
  const agy = agyAbove();
  if (!agy) return;
  const { execFileSync } = require('child_process');
  for (const hc of ['hc', `${process.env.HOME}/.local/bin/hc`]) {
    try {
      const t = JSON.parse(execFileSync(hc, ['get', id], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }));
      return t && t.foreground && t.foreground.pid === agy ? id : undefined;
    } catch (_) {}
  }
}

// The pid of the nearest ancestor whose program is agy, within a few levels.
function agyAbove() {
  const { execFileSync } = require('child_process');
  let pid = process.ppid;
  for (let i = 0; i < 6 && pid > 1; i++) {
    let out;
    try { out = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch (_) { return; }
    const m = /^(\d+)\s+(.*)$/.exec(out);
    if (!m) return;
    if (m[2].split('/').pop() === 'agy') return pid;
    pid = Number(m[1]);
  }
}

module.exports = { ownTerminal, agyAbove };
