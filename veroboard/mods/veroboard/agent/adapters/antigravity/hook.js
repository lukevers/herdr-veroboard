#!/usr/bin/env node
'use strict';

// Antigravity CLI (agy) hook for the board (Veroboard settings → Agents → Connect; user, 2026-12-09): writes the facts
// on this session's card, as the Codex hook does, from agy's hooks (~/.gemini/config/hooks.json) and its transcript.
// Runs on SessionStart, PreInvocation (the first model call of a turn only), PostToolUse and Stop.
//
// What agy gives (checked against agy 1.5.27, 2026-12-09):
// - Hooks run with the terminal's environment, so HC_TERMINAL_ID names the card; own.js checks that this agy is the
//   terminal's own program, not one another agent ran there (it inherits HC_TERMINAL_ID too).
// - Input is camelCase JSON: hookEventName, conversationId, rootConversationId (differs inside a sub-agent, whose hooks
//   also fire in this terminal: skipped, so a sub-agent never overwrites its parent's card), cwd, modelName
//   ("gemini-4-hydrogen-high": model, then effort), transcriptPath, invocationNum (PreInvocation), toolCall and result
//   (PostToolUse), terminationReason (Stop).
// - The transcript is JSON lines of steps: USER_INPUT (source USER_EXPLICIT: you typed it), PLANNER_RESPONSE (model,
//   input_tokens, cache_read_tokens, output_tokens, content, tool_calls).
// - Output is parsed strictly; "{}" is a valid no-op for these events (an empty PreToolUse answer would be too, but
//   "{}" there denies the call: this hook never runs on PreToolUse).

// Every model agy offers (Gemini 4 Hydrogen, at each effort) has a 1M-token window; hooks don't say it, the status
// line does (context_window.context_window_size: 1048576). Change it here if agy adds models with other windows.
const WINDOW = 1048576;
const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

function main() {
  const fs = require('fs');
  const session = require('../../core/session.js');
  const input = JSON.parse(fs.readFileSync(0, 'utf8')) || {};
  const event = input.hookEventName;
  if (input.rootConversationId && input.conversationId && input.rootConversationId !== input.conversationId) return;
  if (event === 'PreInvocation' && input.invocationNum !== 0) return;
  // Only for the agy the terminal runs, not one another agent started there (own.js).
  const id = require('./own.js').ownTerminal();
  if (!session.validId(id)) return;

  let rules;
  try { rules = require('../../core/rules.js'); }
  catch (e) { rules = { classify: () => null, awaitsAfterSend: () => false, errors: [`rules.js: ${e.message}`] }; }

  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(`${session.stateDir()}/sessions/${id}.json`, 'utf8')) || {}; } catch (_) {}
  const conversation = input.rootConversationId || input.conversationId || '';
  const same = previous.agySession === conversation;
  const latest = readLatest(input.transcriptPath);
  const now = Date.now();
  const cwd = input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) || process.cwd();
  const git = session.gitInfo(cwd);
  const { model, effort } = modelParts(latest.model || input.modelName);

  let awaiting = null;
  if (event === 'Stop' && input.terminationReason !== 'USER_CANCELED') {
    const text = latest.reply || '';
    const sent = /(?:^|[;&|\n(])\s*hc\s+send\s+(?:--\S+\s+)*([A-Za-z0-9_-]+)/.exec(latest.command || '');
    if (sent && !/--wait\b/.test(latest.command) && rules.awaitsAfterSend(text)) {
      awaiting = { to: sent[1], rule: 'send-wait', at: now };
    } else {
      const who = rules.classify(text);
      if (who) awaiting = { to: who.to, rule: who.rule, at: now };
    }
  }

  const tokens = latest.tokens ?? (same ? previous.tokens : 0) ?? 0;
  const facts = {
    pct: Math.min(100, Math.round(tokens / WINDOW * 100)),
    tokens, window: WINDOW,
    model, effort,
    shells: 0, shellList: [], monitorList: [],
    launched: merge(same ? previous.launched : [], launchedNow(input)),
    git: session.gitFacts(git), worktree: (git && git.linked) || '',
    lastPrompt: latest.lastPrompt ?? (same ? previous.lastPrompt : null) ?? null,
    awaiting,
    rulesErrors: rules.errors.length ? rules.errors : undefined,
    agySession: conversation,
  };
  session.noteNode();
  if (event === 'Stop') session.ping(id);
  session.writeSession(id, facts);
}

// "gemini-4-hydrogen-high" → { model: "Gemini 4 Hydrogen", effort: "high" }.
function modelParts(name) {
  if (typeof name !== 'string' || !name) return { model: 'Antigravity', effort: '' };
  const parts = name.split('-');
  const effort = EFFORTS.includes(parts[parts.length - 1]) && parts.length > 1 ? parts.pop() : '';
  return { model: parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' '), effort };
}

// Herdr terminals this session opened (herdr-app do tab.new …), from the command's output, for the patch cables.
const LAUNCH = /herdr-app\s+do\s+(tab\.new|space\.new|terminal\.open|pane\.split)\b/;
function launchedNow(input) {
  if (input.hookEventName !== 'PostToolUse' || !input.toolCall || input.toolCall.name !== 'run_command') return [];
  const command = input.toolCall.args && input.toolCall.args.CommandLine;
  if (typeof command !== 'string' || !LAUNCH.test(command)) return [];
  const found = [];
  const text = String(input.result || '').replace(/\\+"/g, '"');
  for (const m of text.matchAll(/"terminal"\s*:\s*"([A-Za-z0-9_\/-]+)"/g)) found.push(m[1]);
  for (const m of text.matchAll(/^\s*((?:[A-Za-z0-9_-]+\/)?t[0-9a-z]{1,4})\s*$/gm)) found.push(m[1]);
  return found;
}
function merge(...lists) {
  const all = [];
  for (const list of lists) for (const a of Array.isArray(list) ? list : []) if (typeof a === 'string' && !all.includes(a)) all.push(a);
  return all.slice(-200);
}

// The newest facts in the transcript's last 4 MB: the model and context of the last model call, its reply and last
// shell command in the current turn, and when you last typed.
function readLatest(file) {
  const fs = require('fs');
  const latest = {};
  if (typeof file !== 'string' || !file) return latest;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - 4 * 1024 * 1024);
    const buffer = Buffer.alloc(size - start);
    const length = fs.readSync(fd, buffer, 0, buffer.length, start);
    let text = buffer.toString('utf8', 0, length);
    if (start) text = text.slice(text.indexOf('\n') + 1);
    for (const line of text.split('\n')) {
      let s;
      try { s = JSON.parse(line); } catch (_) { continue; }
      if (!s || typeof s !== 'object') continue;
      if (s.type === 'USER_INPUT') {
        if (s.source === 'USER_EXPLICIT') {
          const at = Date.parse(s.created_at);
          if (Number.isFinite(at)) latest.lastPrompt = at;
        }
        latest.reply = latest.command = '';
      } else if (s.type === 'PLANNER_RESPONSE') {
        if (typeof s.model === 'string' && s.model) latest.model = s.model;
        const used = (s.input_tokens || 0) + (s.cache_read_tokens || 0) + (s.output_tokens || 0);
        if (used > 0) latest.tokens = used;
        if (typeof s.content === 'string' && s.content.trim()) latest.reply = s.content;
        for (const call of Array.isArray(s.tool_calls) ? s.tool_calls : []) {
          const c = call && call.name === 'run_command' && call.args && call.args.CommandLine;
          if (typeof c === 'string') latest.command = c;
        }
      }
    }
  } catch (_) {}
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {} }
  return latest;
}

module.exports = { modelParts, launchedNow, readLatest };

// Last, so the constants above exist when it runs. Never fails the agent: any error prints the no-op answer.
if (require.main === module) {
  try { main(); } catch (_) {}
  try { process.stdout.write('{}\n'); } catch (_) {}
  process.exitCode = 0;
}
