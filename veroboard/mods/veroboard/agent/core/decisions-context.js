#!/usr/bin/env node
'use strict';

// SessionStart hook for Claude Code, Codex and Antigravity (Veroboard settings → Agents → Connect; user, 2026-11-20): adds the
// decision rules (decisions.md) to the session's context, so every agent in Herdr queues decisions with decide.js
// instead of asking in prose. Inside Herdr only (HC_TERMINAL_ID set); elsewhere it prints nothing.
// The rules name the scripts by this install's real paths, so they never drift from the copies that run.
// Any failure prints nothing and exits 0: a SessionStart hook must never stop a session from starting.
try { main(); } catch (_) {}
process.exitCode = 0;

function main() {
  const fs = require('fs'), path = require('path'), os = require('os');
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')) || {}; } catch (_) {}
  if (!process.env.HC_TERMINAL_ID) return;
  const agy = process.argv[2] === 'antigravity';
  // Antigravity runs this inside its sub-agents too (their conversationId differs from rootConversationId): only the
  // session you talk to gets the rules.
  if (agy && input.rootConversationId && input.conversationId !== input.rootConversationId) return;
  // Nor an agy another agent started in its terminal (`agy -p` from Claude's shell): it isn't that terminal's agent.
  if (agy && !require('../adapters/antigravity/own.js').ownTerminal()) return;
  const home = os.homedir();
  // ~/… when it's under your home: shorter in the context, the same on every machine with the default Herdr home.
  const shown = (file) => (file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file);
  const rules = (doc, key, script) => {
    try { return fs.readFileSync(path.join(__dirname, doc), 'utf8').replaceAll(`{{${key}}}`, `node ${shown(path.join(__dirname, script))}`).trim(); }
    catch (_) { return ''; }
  };
  const text = rules('decisions.md', 'decide', 'decide.js');
  if (!text) return;
  // Antigravity takes context as an injected system message (its output is parsed strictly: exactly this shape).
  if (agy) { process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }) + '\n'); return; }
  // Claude Code and Codex read the same shape: hookSpecificOutput.additionalContext for SessionStart.
  // There the argument (claude | codex) only labels the hook line in each agent's config.
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }) + '\n');
}
