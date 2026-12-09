#!/usr/bin/env node
'use strict';

// SessionStart hook for Claude Code, Codex and Antigravity (Veroboard settings → Agents → Connect; user, 2026-11-20): adds the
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
  const agy = process.argv[2] === 'antigravity';
  // Antigravity runs this inside its sub-agents too (their conversationId differs from rootConversationId): only the
  // session you talk to gets the rules.
  if (agy && input.rootConversationId && input.conversationId !== input.rootConversationId) return;
  // Nor an agy another agent started in its terminal (`agy -p` from Claude's shell): it isn't that terminal's agent,
  // and adopting would point the terminal's tasks at its conversation.
  if (agy && !require('../adapters/antigravity/own.js').ownTerminal()) return;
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
  const sessionId = agy ? input.rootConversationId || input.conversationId : input.session_id;
  if (typeof sessionId === 'string' && sessionId) task('adopt', '--session', sessionId);
  const open = task('context');
  const parts = [rules('decisions.md', 'decide', 'decide.js'), rules('tasks.md', 'task', 'task.js'),
    open ? `## Your open tasks (from the Tasklist)\n\n${open}` : ''].filter(Boolean);
  if (!parts.length) return;
  // Antigravity takes context as an injected system message (its output is parsed strictly: exactly this shape).
  if (agy) { process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: parts.join('\n\n') } }] }) + '\n'); return; }
  // Claude Code and Codex read the same shape: hookSpecificOutput.additionalContext for SessionStart.
  // There the argument (claude | codex) only labels the hook line in each agent's config.
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } }) + '\n');
}
