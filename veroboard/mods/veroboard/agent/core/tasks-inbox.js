#!/usr/bin/env node
'use strict';

// UserPromptSubmit hook for Claude Code and Codex, PreInvocation for Antigravity (Veroboard settings → Agents → Connect; user, 2026-12-08): a task the
// person gave this agent quietly from the Tasklist ("Add quietly") reaches it with its next prompt, once, as context
// beside the prompt rather than a message that interrupts. Inside Herdr only; prints nothing when there's nothing new.
// Any failure prints nothing and exits 0: a prompt hook must never block a prompt.
try { main(); } catch (_) {}
process.exitCode = 0;

function main() {
  const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')) || {}; } catch (_) {}
  if (!process.env.HC_TERMINAL_ID) return;
  // Antigravity has no prompt hook: PreInvocation runs before every model call, and invocationNum 0 is a turn's first.
  // Its sub-agents run it too (conversationId differs from rootConversationId); only the session you talk to counts.
  const agy = process.argv[2] === 'antigravity';
  if (agy && (input.invocationNum !== 0 || (input.rootConversationId && input.conversationId !== input.rootConversationId))) return;
  // Nor an agy another agent started in its terminal: the quiet tasks are that agent's, not this run's.
  if (agy && !require('../adapters/antigravity/own.js').ownTerminal()) return;
  let fresh = '';
  try { fresh = execFileSync(process.execPath, [path.join(__dirname, 'task.js'), 'inbox'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch (_) { return; }
  if (!fresh) return;
  const text = `The person added tasks to your Tasklist quietly (they're on your list; finish what you're on first unless a task says otherwise, and set each one's status when you start it):\n${fresh}`;
  if (agy) process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }) + '\n');
  else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }) + '\n');
}
