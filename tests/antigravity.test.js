// Synthetic agy hook input and transcripts only: node tests/antigravity.test.js.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const agent = path.join(__dirname, '..', 'veroboard', 'mods', 'veroboard', 'agent');
const hook = path.join(agent, 'adapters', 'antigravity', 'hook.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veroboard-agy-'));
let home, failed = 0;

// A fake agy (a shell under that name) to run hooks under, and a fake hc whose `get` says the terminal's foreground
// program is that agy (HC_TEST_FG=own: the hook's grandparent, as hook → agy) or something else (other).
const fake = path.join(tmp, 'bin');
fs.mkdirSync(fake);
fs.symlinkSync('/bin/sh', path.join(fake, 'agy'));
fs.writeFileSync(path.join(fake, 'hc'), `#!${process.execPath}
const { execFileSync } = require('child_process');
if (process.argv[2] !== 'get') process.exit(1);
const grand = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(process.ppid)], { encoding: 'utf8' }).trim());
process.stdout.write(JSON.stringify({ foreground: { pid: process.env.HC_TEST_FG === 'own' ? grand : 1 }, status: { app: 'antigravity' } }));
`, { mode: 0o755 });

function test(name, fn) {
  home = fs.mkdtempSync(path.join(tmp, 'home-'));
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 3).join('\n     ')}`); }
}
// Runs a hook as agy would (agy → sh -c → node <script>), by default as the terminal's own agy.
const run = (script, args, input, env = {}) => spawnSync(path.join(fake, 'agy'), ['-c', `"${process.execPath}" "$0" "$@"; true`, script, ...args], {
  input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
  env: { PATH: `${fake}:${process.env.PATH}`, HOME: home, HC_TERMINAL_ID: 't7', HC_TEST_FG: 'own', ...env },
});
const facts = () => JSON.parse(fs.readFileSync(path.join(home, '.config/veroboard/state/sessions/t7.json'), 'utf8'));
const exists = (rel) => fs.existsSync(path.join(home, '.config/veroboard/state', rel));
// A transcript like agy's transcript_full.jsonl: one JSON step per line.
function transcript(steps) {
  const file = path.join(home, 'transcript_full.jsonl');
  fs.writeFileSync(file, steps.map((s) => JSON.stringify(s)).join('\n') + '\n');
  return file;
}
const base = (extra) => ({ conversationId: 'c1', rootConversationId: 'c1', cwd: home, modelName: 'gemini-4-hydrogen-high', ...extra });
const STEPS = [
  { type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-09T14:00:00Z', content: '<USER_REQUEST>hi</USER_REQUEST>' },
  { type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', content: 'rules' },
  { type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen-high', input_tokens: 10000, cache_read_tokens: 0, output_tokens: 100,
    tool_calls: [{ name: 'run_command', args: { CommandLine: 'git status' } }] },
  { type: 'GENERIC', status: 'DONE', content: 'Command exited with code 0.' },
  { type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen-high', input_tokens: 2000, cache_read_tokens: 8500, output_tokens: 300,
    content: 'Done. Should I open the PR?' },
];

test('Stop writes the card facts from the transcript, pings the card, and prints {}', () => {
  const r = run(hook, [], base({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', transcriptPath: transcript(STEPS) }));
  assert.strictEqual(r.stdout.trim(), '{}');
  const f = facts();
  assert.strictEqual(f.model, 'Gemini 4 Hydrogen');
  assert.strictEqual(f.effort, 'high');
  assert.strictEqual(f.tokens, 10800);
  assert.strictEqual(f.window, 1048576);
  assert.strictEqual(f.pct, 1);
  assert.strictEqual(f.lastPrompt, Date.parse('2026-12-09T14:00:00Z'));
  assert.strictEqual(f.agySession, 'c1');
  assert.ok(exists('pings/t7.json'));
});

test('a sub-agent (conversationId differs from rootConversationId) leaves the card alone', () => {
  run(hook, [], base({ hookEventName: 'Stop', conversationId: 'c2', transcriptPath: transcript(STEPS) }));
  assert.ok(!exists('sessions/t7.json'));
  assert.ok(!exists('pings/t7.json'));
});

test('PreInvocation runs only for a turn\'s first model call', () => {
  run(hook, [], base({ hookEventName: 'PreInvocation', invocationNum: 2, transcriptPath: transcript(STEPS) }));
  assert.ok(!exists('sessions/t7.json'));
  run(hook, [], base({ hookEventName: 'PreInvocation', invocationNum: 0, transcriptPath: transcript(STEPS) }));
  assert.ok(exists('sessions/t7.json'));
  assert.ok(!exists('pings/t7.json'));
});

test('PostToolUse records the terminals a herdr-app launch opened, and keeps them for the same conversation', () => {
  const t = transcript(STEPS);
  run(hook, [], base({ hookEventName: 'PostToolUse', transcriptPath: t,
    toolCall: { name: 'run_command', args: { CommandLine: 'herdr-app do tab.new \'{"space":"sp1"}\'' } }, result: 'Command output:\n{"terminal":"t42"}\n' }));
  assert.deepStrictEqual(facts().launched, ['t42']);
  run(hook, [], base({ hookEventName: 'PostToolUse', transcriptPath: t, toolCall: { name: 'run_command', args: { CommandLine: 'ls' } }, result: 't99' }));
  assert.deepStrictEqual(facts().launched, ['t42']);
  run(hook, [], base({ hookEventName: 'Stop', conversationId: 'c9', rootConversationId: 'c9', transcriptPath: t }));
  assert.deepStrictEqual(facts().launched, []);
});

test('an agy another agent ran in the terminal (agy -p from Claude\'s shell) leaves its card, tasks and rules alone', () => {
  const other = { HC_TEST_FG: 'other' };
  run(hook, [], base({ hookEventName: 'Stop', transcriptPath: transcript(STEPS) }), other);
  assert.ok(!exists('sessions/t7.json'));
  assert.ok(!exists('pings/t7.json'));
  const ctx = path.join(agent, 'core', 'decisions-context.js');
  assert.strictEqual(run(ctx, ['antigravity'], base({ hookEventName: 'SessionStart' }), other).stdout, '');
  assert.ok(!exists('task-sessions/t7'));
  // Without agy above it at all (a hook run some other way), the same.
  const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(base({ hookEventName: 'Stop' })), encoding: 'utf8',
    env: { PATH: `${fake}:${process.env.PATH}`, HOME: home, HC_TERMINAL_ID: 't7', HC_TEST_FG: 'own' } });
  assert.strictEqual(r.stdout.trim(), '{}');
  assert.ok(!exists('sessions/t7.json'));
});

test('outside Herdr, or with garbage input, it writes nothing and still prints {}', () => {
  const r = run(hook, [], base({ hookEventName: 'Stop' }), { HC_TERMINAL_ID: '' });
  assert.strictEqual(r.stdout.trim(), '{}');
  assert.ok(!exists('sessions/t7.json'));
  assert.strictEqual(run(hook, [], 'not json').stdout.trim(), '{}');
});

test('the decision rules arrive as an injected system message, not in a sub-agent', () => {
  const ctx = path.join(agent, 'core', 'decisions-context.js');
  const r = run(ctx, ['antigravity'], base({ hookEventName: 'SessionStart' }));
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(Object.keys(out), ['injectSteps']);
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /decide\.js add/);
  assert.strictEqual(fs.readFileSync(path.join(home, '.config/veroboard/state/task-sessions/t7'), 'utf8').trim(), 'c1');
  assert.strictEqual(run(ctx, ['antigravity'], base({ hookEventName: 'SessionStart', conversationId: 'c2' })).stdout, '');
});

test('quiet tasks are asked for only on a turn\'s first model call', () => {
  const inbox = path.join(agent, 'core', 'tasks-inbox.js');
  // Nothing in the inbox: nothing printed either way; the gate is what's tested (task.js inbox would run on 0 only).
  assert.strictEqual(run(inbox, ['antigravity'], base({ hookEventName: 'PreInvocation', invocationNum: 1 })).stdout, '');
  assert.strictEqual(run(inbox, ['antigravity'], base({ hookEventName: 'PreInvocation', invocationNum: 0 })).stdout, '');
});

test('the launch guard prints nothing on a pass (to agy, "{}" would deny the call)', () => {
  const guard = path.join(agent, 'core', 'launch-guard.sh');
  const r = spawnSync('sh', [guard, 'antigravity'], { input: JSON.stringify(base({ hookEventName: 'PreToolUse',
    toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } })), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(r.status, 0);
});

test('the launch guard denies tab.new without a space with {"decision":"deny"} and exit 0', () => {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'hc'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ labels: { 'herdr.space': 'sp9', where: 'Work / tab' } }));\n`, { mode: 0o755 });
  const guard = path.join(agent, 'core', 'launch-guard.sh');
  const r = spawnSync('sh', [guard, 'antigravity'], { input: JSON.stringify(base({ hookEventName: 'PreToolUse',
    toolCall: { name: 'run_command', args: { CommandLine: 'herdr-app do tab.new \'{"argv":["agy"]}\'' } } })), encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, HC_TERMINAL_ID: 't7' } });
  assert.strictEqual(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.decision, 'deny');
  assert.match(out.reason, /"space": "sp9"/);
});

test('node.sh finds Node without it on PATH (agy\'s hook shell has no nvm)', () => {
  const dir = path.join(home, '.config/veroboard/state');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'node-path'), process.execPath + '\n');
  const r = spawnSync('/bin/sh', [path.join(agent, 'core', 'node.sh'), '-e', 'process.stdout.write("ran")'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: home } });
  assert.strictEqual(r.stdout, 'ran');
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failed) { console.log(`\n${failed} failed`); process.exitCode = 1; } else console.log('\nall passed');
