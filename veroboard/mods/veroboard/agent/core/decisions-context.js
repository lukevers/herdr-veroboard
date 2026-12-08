#!/usr/bin/env node
'use strict';

// SessionStart hook for Claude Code and Codex (Veroboard settings → Agents → Connect; user, 2026-11-20): adds the
// decision rules (decisions.md) and the task rules (tasks.md, user, 2026-12-08) to the session's context, so every agent
// in Herdr queues decisions with decide.js and tracks its work with task.js instead of in prose. Inside Herdr only
// (HC_TERMINAL_ID set); elsewhere it prints nothing.
// It also fires on resume and after compaction: then the agent gets its open tasks back too (the work a long session
// tends to lose), and a session resumed in a new terminal takes its tasks along (task.js adopt).
// The rules name the scripts by this install's real paths, so they never drift from the copies that run.
// Any failure prints nothing and exits 0: a SessionStart hook must never stop a session from starting.
try { main(); } catch (_) {}
process.exitCode = 0;

function main() {
  const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')) || {}; } catch (_) {}
  if (!process.env.HC_TERMINAL_ID) return;
  const home = os.homedir();
  // ~/… when it's under your home: shorter in the context, the same on every machine with the default Herdr home.
  const shown = (file) => (file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file);
  const rules = (doc, key, script) => {
    try { return fs.readFileSync(path.join(__dirname, doc), 'utf8').replaceAll(`{{${key}}}`, `node ${shown(path.join(__dirname, script))}`).trim(); }
    catch (_) { return ''; }
  };
  const task = (...args) => {
    try { return execFileSync(process.execPath, [path.join(__dirname, 'task.js'), ...args], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch (_) { return ''; }
  };
  if (typeof input.session_id === 'string' && input.session_id) task('adopt', '--session', input.session_id);
  const open = task('context');
  const parts = [rules('decisions.md', 'decide', 'decide.js'), rules('tasks.md', 'task', 'task.js'),
    open ? `## Your open tasks (from the Tasklist)\n\n${open}` : ''].filter(Boolean);
  if (!parts.length) return;
  // Both agents read the same shape: hookSpecificOutput.additionalContext for SessionStart.
  // The argument (claude | codex) only labels the hook line in each agent's config.
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } }) + '\n');
}
