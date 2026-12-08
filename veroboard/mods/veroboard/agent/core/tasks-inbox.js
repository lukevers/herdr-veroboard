#!/usr/bin/env node
'use strict';

// UserPromptSubmit hook for Claude Code and Codex (Veroboard settings → Agents → Connect; user, 2026-12-08): a task the
// person gave this agent quietly from the Tasklist ("Add quietly") reaches it with its next prompt, once, as context
// beside the prompt rather than a message that interrupts. Inside Herdr only; prints nothing when there's nothing new.
// Any failure prints nothing and exits 0: a prompt hook must never block a prompt.
try { main(); } catch (_) {}
process.exitCode = 0;

function main() {
  const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
  try { fs.readFileSync(0); } catch (_) {} // drain the hook input; nothing in it is needed
  if (!process.env.HC_TERMINAL_ID) return;
  let fresh = '';
  try { fresh = execFileSync(process.execPath, [path.join(__dirname, 'task.js'), 'inbox'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch (_) { return; }
  if (!fresh) return;
  const text = `The person added tasks to your Tasklist quietly (they're on your list; finish what you're on first unless a task says otherwise, and set each one's status when you start it):\n${fresh}`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }) + '\n');
}
