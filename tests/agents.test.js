// Connecting Claude Code, Codex and Antigravity to the board (veroboard/mods/veroboard/agents.js), run on its own:
// node tests/agents.test.js. Pure functions on file text: nothing here reads or writes a real config.
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'veroboard', 'mods', 'veroboard', 'agents.js'), 'utf8');
const m = new Function(src.replace(/^export \{([^}]*)\};?\s*$/m, 'return {$1};'))();
let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

const ROOT = '~/.config/herdr-app/mods/veroboard/agent';
const OLD = '~/.config/veroboard';
const oldClaude = JSON.stringify({
  model: 'opus',
  statusLine: { type: 'command', command: `node ${OLD}/adapters/claude/tap.js -- node ~/.claude/statusline.js`, padding: 0 },
  subagentStatusLine: { type: 'command', command: `node ${OLD}/adapters/claude/subagents.js` },
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `sh ${OLD}/core/launch-guard.sh claude`, timeout: 5 }] },
      { matcher: 'Edit', hooks: [{ type: 'command', command: 'my-own-check' }] }],
    Stop: [{ hooks: [{ type: 'command', command: `sh ${OLD}/adapters/claude/ping.sh`, timeout: 5 }, { type: 'command', command: 'say done' }] }],
    Notification: [{ hooks: [{ type: 'command', command: `sh ${OLD}/adapters/claude/ping.sh`, timeout: 5 }] }],
  },
});

test('the root: this mod\'s agent folder, as ~/… under your home', () => {
  assert.strictEqual(m.agentRoot('/Users/x/.config/herdr-app', '/Users/x'), ROOT);
  assert.strictEqual(m.agentRoot('/opt/herdr', '/Users/x'), '/opt/herdr/mods/veroboard/agent');
});
test('Claude, nothing yet: off; connecting adds all six, and then it is connected', () => {
  assert.strictEqual(m.claudeStatus('', ROOT).state, 'off');
  const r = m.claudeConnect('{"model":"opus"}', ROOT);
  assert.strictEqual(r.changes.length, 6);
  const s = JSON.parse(r.text);
  assert.strictEqual(s.model, 'opus');
  // The decision rules: a SessionStart hook that prints them for the session's context (2026-11-20).
  assert.strictEqual(s.hooks.SessionStart[0].hooks[0].command, `node ${ROOT}/core/decisions-context.js claude`);
  assert.strictEqual(m.claudeStatus(r.text, ROOT).pieces.find((p) => p.key === 'SessionStart').label, 'Decision rules');
  assert.strictEqual(s.hooks.UserPromptSubmit, undefined, 'no prompt hook since the Tasklist went (2026-12-11)');
  assert.strictEqual(s.statusLine.command, `node ${ROOT}/adapters/claude/tap.js --`);
  assert.strictEqual(m.claudeStatus(r.text, ROOT).state, 'connected');
  assert.deepStrictEqual(m.claudeConnect(r.text, ROOT).changes, [], 'connecting again changes nothing');
});
test('Claude, a status line of your own: wrapped after "--", and given back on disconnect', () => {
  const mine = JSON.stringify({ statusLine: { type: 'command', command: 'node ~/.claude/statusline.js', padding: 2 } });
  assert.strictEqual(m.claudeStatus(mine, ROOT).state, 'off');
  const r = m.claudeConnect(mine, ROOT), s = JSON.parse(r.text);
  assert.strictEqual(s.statusLine.command, `node ${ROOT}/adapters/claude/tap.js -- node ~/.claude/statusline.js`);
  assert.strictEqual(s.statusLine.padding, 2, 'keeps its other settings');
  const back = JSON.parse(m.claudeDisconnect(r.text).text);
  assert.deepStrictEqual(back, JSON.parse(mine));
});
test('Claude, the old install: "partial" (it predates the decision rules); Update points every piece here and keeps the rest', () => {
  assert.strictEqual(m.claudeStatus(oldClaude, ROOT).state, 'partial');
  const r = m.claudeConnect(oldClaude, ROOT), s = JSON.parse(r.text);
  assert.strictEqual(m.claudeStatus(r.text, ROOT).state, 'connected');
  assert.strictEqual(s.statusLine.command, `node ${ROOT}/adapters/claude/tap.js -- node ~/.claude/statusline.js`);
  assert.strictEqual(s.hooks.PreToolUse.length, 2, 'no second guard added');
  assert.strictEqual(s.hooks.PreToolUse[1].hooks[0].command, 'my-own-check');
  assert.strictEqual(s.hooks.Stop[0].hooks[1].command, 'say done');
  assert(!r.text.includes(`${OLD}/`), 'no old path left');
});
test('Claude, applying again changes nothing, and a status line wrapped twice comes back wrapped once', () => {
  const once = m.claudeConnect(oldClaude, ROOT).text;
  assert.deepStrictEqual(m.claudeConnect(once, ROOT).changes, []);
  const dbl = JSON.stringify({ statusLine: { type: 'command', command: `node ${OLD}/adapters/claude/tap.js -- node ${ROOT}/adapters/claude/tap.js -- node ~/.claude/statusline.js` } });
  assert.strictEqual(JSON.parse(m.claudeConnect(dbl, ROOT).text).statusLine.command, `node ${ROOT}/adapters/claude/tap.js -- node ~/.claude/statusline.js`);
  assert.strictEqual(JSON.parse(m.claudeDisconnect(dbl).text).statusLine.command, 'node ~/.claude/statusline.js');
});
test('Claude, disconnect takes only ours out', () => {
  const s = JSON.parse(m.claudeDisconnect(oldClaude).text);
  assert.strictEqual(s.statusLine.command, 'node ~/.claude/statusline.js');
  assert.strictEqual(s.subagentStatusLine, undefined);
  assert.deepStrictEqual(s.hooks, { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'my-own-check' }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] });
  assert.strictEqual(s.model, 'opus');
});
test('Claude, a hook that also plays a sound keeps it: on Update and on Disconnect', () => {
  const t = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `sh ${OLD}/adapters/claude/ping.sh; afplay /System/Library/Sounds/Ping.aiff`, timeout: 5 }] }] } });
  const up = JSON.parse(m.claudeConnect(t, ROOT).text);
  assert.strictEqual(up.hooks.Stop[0].hooks[0].command, `sh ${ROOT}/adapters/claude/ping.sh; afplay /System/Library/Sounds/Ping.aiff`);
  assert.strictEqual(up.hooks.Stop.length, 1, 'not a second ping');
  const off = JSON.parse(m.claudeDisconnect(t).text);
  assert.strictEqual(off.hooks.Stop[0].hooks[0].command, 'afplay /System/Library/Sounds/Ping.aiff');
  const guard = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `sh ${OLD}/core/launch-guard.sh claude && echo ok` }] }] } });
  assert.strictEqual(JSON.parse(m.claudeDisconnect(guard).text).hooks.PreToolUse[0].hooks[0].command, 'echo ok');
});
test('Claude, a sub-agent status line of your own is kept, and does not block "connected"', () => {
  const mine = JSON.stringify({ subagentStatusLine: { type: 'command', command: 'my-subagents' } });
  const r = m.claudeConnect(mine, ROOT);
  assert.strictEqual(JSON.parse(r.text).subagentStatusLine.command, 'my-subagents');
  assert(r.changes.some((c) => c.includes('kept yours')));
  assert.strictEqual(m.claudeStatus(r.text, ROOT).state, 'connected');
});
test('Claude, a broken settings file is refused, not overwritten', () => {
  assert.throws(() => m.claudeConnect('{ not json', ROOT));
  assert.throws(() => m.claudeStatus('[1,2]', ROOT));
});
test('Codex: connect adds six event hooks, the guard and the decision rules; old ones are pointed here; disconnect keeps yours', () => {
  const mine = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'my-stop' }] }],
    SessionStart: [{ hooks: [{ type: 'command', command: `node ${OLD}/adapters/codex/hook.js`, timeout: 5 }] }] } });
  assert.strictEqual(m.codexStatus(mine, ROOT).state, 'partial');
  const r = m.codexConnect(mine, ROOT), s = JSON.parse(r.text);
  assert.strictEqual(r.changes.length, 8);
  assert.strictEqual(m.codexStatus(r.text, ROOT).state, 'connected');
  assert.strictEqual(s.hooks.SessionStart.length, 2, 'the old hook was pointed here, not doubled; the rules hook beside it');
  assert.strictEqual(s.hooks.SessionStart[1].hooks[0].command, `node ${ROOT}/core/decisions-context.js codex`);
  assert.strictEqual(s.hooks.UserPromptSubmit.length, 1, 'only the board\'s event hook: no quiet tasks');
  assert.strictEqual(s.hooks.PreToolUse[0].matcher, 'Bash');
  assert.strictEqual(s.hooks.PreToolUse[0].hooks[0].command, `sh ${ROOT}/core/launch-guard.sh codex`);
  const back = JSON.parse(m.codexDisconnect(r.text).text);
  assert.deepStrictEqual(back, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'my-stop' }] }] } });
});
test('Codex: hooks switched on in config.toml, kept as they are when they already are', () => {
  assert.strictEqual(m.codexHooksOn('model = "x"\n'), false);
  assert.strictEqual(m.codexHooksOn('[features]\nhooks = true\n'), true);
  assert.strictEqual(m.codexHooksOn('[features]\n# hooks = true\n'), false);
  assert.strictEqual(m.codexHooksEnable('model = "x"\n'), 'model = "x"\n\n[features]\nhooks = true\n');
  assert.strictEqual(m.codexHooksEnable('[features]\nweb = true\n[tui]\nx = 1\n'), '[features]\nhooks = true\nweb = true\n[tui]\nx = 1\n');
  assert.strictEqual(m.codexHooksEnable('[features]\nhooks = false\n'), '[features]\nhooks = true\n');
  assert.strictEqual(m.codexHooksEnable(''), '[features]\nhooks = true\n');
  const on = '[features]\nhooks = true\n';
  assert.strictEqual(m.codexHooksEnable(on), on);
});

// Antigravity: named blocks in ~/.gemini/config/hooks.json; the board's lines in a block of their own (user, 2026-12-09).
const lint = { PostToolUse: [{ matcher: 'run_command', hooks: [{ command: './lint.sh' }] }] };
test('Antigravity: connect adds a veroboard block beside yours, and runs Node through node.sh', () => {
  const mine = JSON.stringify({ lint });
  assert.strictEqual(m.agyStatus(mine, ROOT).state, 'off');
  const r = m.agyConnect(mine, ROOT), s = JSON.parse(r.text);
  assert.deepStrictEqual(s.lint, lint);
  assert.strictEqual(m.agyStatus(r.text, ROOT).state, 'connected');
  assert.deepStrictEqual(Object.keys(s.veroboard), ['SessionStart', 'PreInvocation', 'PostToolUse', 'Stop', 'PreToolUse']);
  assert.strictEqual(s.veroboard.SessionStart[0].command, `sh ${ROOT}/core/node.sh ${ROOT}/core/decisions-context.js antigravity`);
  assert.strictEqual(s.veroboard.Stop[0].command, `sh ${ROOT}/core/node.sh ${ROOT}/adapters/antigravity/hook.js`);
  assert.deepStrictEqual(s.veroboard.PreToolUse, [{ matcher: 'run_command', hooks: [{ type: 'command', command: `sh ${ROOT}/core/launch-guard.sh antigravity`, timeout: 5 }] }]);
  assert.deepStrictEqual(m.agyConnect(r.text, ROOT).changes, []);
});
test('Antigravity: an older copy is Update, switched off is not connected, a pasted line elsewhere moves in', () => {
  const now = m.agyConnect('', ROOT).text;
  const old = now.replaceAll(ROOT, OLD);
  assert.strictEqual(m.agyStatus(old, ROOT).state, 'old');
  assert.strictEqual(JSON.parse(m.agyConnect(old, ROOT).text).veroboard.Stop[0].command.includes(ROOT), true);
  const off = JSON.parse(now); off.veroboard.enabled = false;
  assert.strictEqual(m.agyStatus(JSON.stringify(off), ROOT).state, 'off');
  const pasted = JSON.stringify({ mine: { Stop: [{ command: `node ${OLD}/adapters/antigravity/hook.js` }, { command: 'say done' }] } });
  const s = JSON.parse(m.agyConnect(pasted, ROOT).text);
  assert.deepStrictEqual(s.mine, { Stop: [{ command: 'say done' }] });
  assert.ok(s.veroboard);
});
test('Antigravity: disconnect takes only the board\'s lines out', () => {
  const r = m.agyDisconnect(m.agyConnect(JSON.stringify({ lint }), ROOT).text);
  assert.deepStrictEqual(JSON.parse(r.text), { lint });
  assert.deepStrictEqual(m.agyDisconnect(JSON.stringify({ lint })).changes, []);
});

// The Tasklist's Quiet tasks hook (retired 2026-12-11): Update until Connect takes it out; Disconnect takes it out too.
test('a retired Quiet tasks hook shows Update, and Connect or Disconnect takes it out (Claude, Codex, Antigravity)', () => {
  const quiet = (agent) => ({ hooks: [{ type: 'command', command: `node ${ROOT}/core/tasks-inbox.js ${agent}`, timeout: 5 }] });
  const claude = JSON.parse(m.claudeConnect('', ROOT).text);
  claude.hooks.UserPromptSubmit = [quiet('claude'), { hooks: [{ type: 'command', command: 'my-prompt-hook' }] }];
  assert.strictEqual(m.claudeStatus(JSON.stringify(claude), ROOT).state, 'old');
  const c = m.claudeConnect(JSON.stringify(claude), ROOT);
  assert.deepStrictEqual(c.changes, ["UserPromptSubmit: take out a retired hook of the board's"]);
  assert.deepStrictEqual(JSON.parse(c.text).hooks.UserPromptSubmit, [{ hooks: [{ type: 'command', command: 'my-prompt-hook' }] }]);
  assert.strictEqual(m.claudeStatus(c.text, ROOT).state, 'connected');
  assert.ok(!m.claudeDisconnect(JSON.stringify(claude)).text.includes('tasks-inbox'));
  const codex = JSON.parse(m.codexConnect('', ROOT).text);
  codex.hooks.UserPromptSubmit.push(quiet('codex'));
  assert.strictEqual(m.codexStatus(JSON.stringify(codex), ROOT).state, 'old');
  const x = m.codexConnect(JSON.stringify(codex), ROOT);
  assert.ok(!x.text.includes('tasks-inbox'));
  assert.strictEqual(m.codexStatus(x.text, ROOT).state, 'connected');
  const agy = JSON.parse(m.agyConnect('', ROOT).text);
  agy.veroboard.PreInvocation.unshift({ type: 'command', command: `sh ${ROOT}/core/node.sh ${ROOT}/core/tasks-inbox.js antigravity`, timeout: 5 });
  assert.strictEqual(m.agyStatus(JSON.stringify(agy), ROOT).state, 'old');
  const a = m.agyConnect(JSON.stringify(agy), ROOT);
  assert.ok(!a.text.includes('tasks-inbox'));
  assert.strictEqual(m.agyStatus(a.text, ROOT).state, 'connected');
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
