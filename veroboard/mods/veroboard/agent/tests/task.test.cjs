// The Tasklist's data (core/task.js) and its two hooks: node tests/task.test.cjs.
const { execFileSync, spawnSync } = require("node:child_process"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict");
const core = path.join(__dirname, "../core");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "task-test-"));
const run = (args, env = {}, input) => {
  const r = spawnSync("node", [path.join(core, "task.js"), ...args], { input, encoding: "utf8", env: { PATH: process.env.PATH, HOME, ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const ok = (args, env) => { const r = run(args, env); assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`); return r.out; };
const show = id => JSON.parse(ok(["show", id]));
const t1 = { HC_TERMINAL_ID: "t1" }, t2 = { HC_TERMINAL_ID: "t2" };
try {
  // An agent's task: its id, label, status and line; a status change goes in the thread.
  assert.equal(ok(["add", "--id", "pr-1234", "--notes", "Context.", "--title", "Review PR #1234", "--status", "doing", "--line", "reading the diff"], t1), "added pr-1234");
  let d = show("pr-1234");
  assert.deepEqual([d.owner, d.by, d.status, d.short, d.line, d.agent.terminal, d.seen], ["agent", "agent", "doing", "#1234", "reading the diff", "t1", true]);
  ok(["status", "pr-1234", "waiting", "--line", "CI running"], t1);
  d = show("pr-1234");
  assert.equal(d.line, "CI running");
  assert.deepEqual(d.thread.at(-1), { from: "agent", kind: "status", status: "waiting", text: "CI running", at: d.thread.at(-1).at });
  // Another agent can't touch it, or take its id.
  assert.match(run(["status", "pr-1234", "done"], t2).err, /belongs to agent t1/);
  assert.match(run(["add", "--id", "pr-1234", "--title", "x"], t2).err, /another agent/);
  // Re-running add updates it and keeps its status and thread.
  ok(["add", "--id", "pr-1234", "--title", "Review PR #1234 (again)", "--notes", "Look at auth"], t1);
  d = show("pr-1234");
  assert.deepEqual([d.title, d.notes, d.status, d.thread.length], ["Review PR #1234 (again)", "Look at auth", "waiting", 1]);
  // An agent's task needs notes; an update without them keeps the ones it has; the person's own may go without.
  assert.match(run(["add", "--id", "no-notes", "--title", "No context"], t1).err, /--notes is required/);
  assert.match(run(["add", "--id", "no-notes", "--title", "No context", "--notes", "  "], t1).err, /--notes is required/);
  ok(["add", "--id", "pr-1234", "--title", "Review PR #1234 (again)"], t1);
  assert.equal(show("pr-1234").notes, "Look at auth");
  // Ids made from a ticket, else the title's first five words, never taken twice.
  assert.equal(ok(["add", "--notes", "Context.", "--title", "KOV-12 tests"], t1), "added kov-12");
  assert.equal(ok(["add", "--notes", "Context.", "--title", "Request a reviewer on PR #1234", "--for", "you"], t1), "added request-a-reviewer-on-pr (for the person)");
  assert.equal(ok(["add", "--notes", "Context.", "--title", "Request a reviewer on PR #99", "--for", "you"], t1), "added request-a-reviewer-on-pr-2 (for the person)");
  assert.equal(show("request-a-reviewer-on-pr").owner, "you");
  // Without a ticket or PR, the label is the title's first words that fit in 18 characters.
  assert.equal(ok(["add", "--notes", "Context.", "--title", "make it title based"], t1), "added make-it-title-based");
  assert.equal(show("make-it-title-based").short, "make it title");
  // The agent's list: its own open tasks, then the person's.
  const list = ok(["list"], t1);
  assert.match(list, /^Yours:\n  pr-1234  \[waiting\]/);
  assert.match(list, /For the person:\n  request-a-reviewer-on-pr  \[todo\]/);
  assert.equal(ok(["list"], t2), "No open tasks.");
  // The person's side: ask, the agent's reply, a done with a note, then it's closed.
  ok(["ask", "pr-1234", "--text", "Where are we?"]);
  ok(["reply", "pr-1234", "--text", "CI is green"], t1);
  ok(["status", "request-a-reviewer-on-pr", "done", "--by", "you", "--note", "Asked Sam"]);
  d = show("request-a-reviewer-on-pr");
  assert.ok(Number.isFinite(d.closed));
  assert.deepEqual(d.thread.at(-1).from + d.thread.at(-1).text, "youAsked Sam");
  assert.deepEqual(show("pr-1234").thread.slice(-2).map(x => `${x.from}:${x.kind}`), ["you:ask", "agent:reply"]);
  // Done by you: archived at once. Done by the agent: closed, but it waits in Open for you to archive it.
  assert.ok(Number.isFinite(show("request-a-reviewer-on-pr").archived));
  ok(["add", "--id", "agent-done", "--notes", "Context.", "--title", "Finished by the agent"], t1);
  ok(["status", "agent-done", "done"], t1);
  assert.equal(show("agent-done").archived, undefined);
  assert.match(run(["archive", "kov-12"]).err, /still open/);
  ok(["archive", "agent-done"]);
  assert.ok(Number.isFinite(show("agent-done").archived));
  ok(["archive", "agent-done", "--undo"]);
  assert.equal(show("agent-done").archived, undefined);
  // Reopening clears closed and archived.
  ok(["status", "request-a-reviewer-on-pr", "todo", "--by", "you"]);
  assert.equal(show("request-a-reviewer-on-pr").closed, undefined);
  assert.equal(show("request-a-reviewer-on-pr").archived, undefined);
  // A quiet task for t2 reaches it once through the inbox hook; one sent now never does.
  ok(["add", "--by", "you", "--terminal", "t2", "--quiet", "--id", "flaky", "--title", "Flaky login spec", "--notes", "The login spec\nfails 1 in 5"]);
  ok(["add", "--by", "you", "--terminal", "t2", "--id", "loud", "--title", "Sent now"]);
  assert.equal(show("flaky").seen, false);
  const hook = (file, env) => execFileSync("node", [path.join(core, file), "claude"], { input: "{}", encoding: "utf8", env: { PATH: process.env.PATH, HOME, ...env } });
  const inbox = JSON.parse(hook("tasks-inbox.js", t2)).hookSpecificOutput;
  assert.equal(inbox.hookEventName, "UserPromptSubmit");
  assert.match(inbox.additionalContext, /- flaky: Flaky login spec\n  Notes: The login spec fails 1 in 5/);
  assert.doesNotMatch(inbox.additionalContext, /loud/);
  assert.equal(hook("tasks-inbox.js", t2), "", "only once");
  assert.equal(hook("tasks-inbox.js", {}), "", "outside Herdr it prints nothing");
  // Suggested asks (user, 2026-12-08): up to 3, the agent's, replaced when given again, cleared by "".
  ok(["add", "--id", "sugg", "--title", "Review PR #9", "--notes", "Why", "--suggest", "Show me the diff", "--suggest", "Pause this"], t1);
  assert.deepEqual(show("sugg").suggest, ["Show me the diff", "Pause this"]);
  ok(["status", "sugg", "doing", "--suggest", "Skip the nits"], t1);
  assert.deepEqual(show("sugg").suggest, ["Skip the nits"]);
  ok(["status", "sugg", "waiting", "--line", "CI"], t1);
  assert.deepEqual(show("sugg").suggest, ["Skip the nits"], "kept when not given");
  ok(["status", "sugg", "doing", "--suggest", ""], t1);
  assert.equal(show("sugg").suggest, undefined);
  assert.notEqual(run(["status", "sugg", "doing", "--suggest", "a", "--suggest", "b", "--suggest", "c", "--suggest", "d"], t1).code, 0, "at most 3");
  assert.notEqual(run(["status", "sugg", "doing", "--by", "you", "--suggest", "a"]).code, 0, "the agent's, not the person's");
  // Doing from the dialog tells the agent to start it (--told): a quiet task it hadn't seen is seen, and never repeated.
  ok(["add", "--by", "you", "--terminal", "t2", "--quiet", "--id", "start-me", "--title", "Start me", "--notes", "Go"]);
  assert.equal(show("start-me").seen, false);
  ok(["status", "start-me", "doing", "--by", "you", "--told"]);
  assert.equal(show("start-me").seen, true);
  assert.equal(hook("tasks-inbox.js", t2), "", "told already: the inbox has nothing");
  assert.notEqual(run(["status", "start-me", "doing", "--told"], t2).code, 0, "--told is the person's");
  // The person's own task has no agent.
  assert.equal(ok(["add", "--by", "you", "--title", "Buy milk"]), "added buy-milk (for the person)");
  assert.equal(show("buy-milk").agent, null);
  // Handing it around.
  ok(["assign", "kov-12", "--to", "t2", "--quiet"]);
  d = show("kov-12");
  assert.deepEqual([d.agent.terminal, d.seen, d.thread.at(-1).kind], ["t2", false, "handoff"]);
  // SessionStart: the rules, this agent's open tasks, and a resumed session's tasks follow it to a new terminal.
  const start = (env, session) => JSON.parse(execFileSync("node", [path.join(core, "decisions-context.js"), "claude"],
    { input: JSON.stringify({ session_id: session, source: "startup" }), encoding: "utf8", env: { PATH: process.env.PATH, HOME, ...env } })).hookSpecificOutput.additionalContext;
  let ctx = start(t1, "s1");
  assert.match(ctx, /^# Decisions \(Veroboard\)/);
  assert.match(ctx, /# Tasks \(Veroboard\)/);
  assert.ok(!ctx.includes("{{task}}"), "every placeholder is filled");
  assert.match(ctx, /## Your open tasks[\s\S]*- pr-1234 \[waiting\]: Review PR #1234 \(again\) — CI running/);
  ok(["add", "--id", "after-start", "--notes", "Context.", "--title", "Started after the hook"], t1);
  assert.equal(show("after-start").agent.session, "s1", "tasks remember the session");
  ctx = start({ HC_TERMINAL_ID: "t9" }, "s1");
  assert.equal(show("after-start").agent.terminal, "t9", "a resumed session in a new terminal takes its tasks");
  assert.match(ctx, /- after-start \[todo\]/);
  // The dialog's view: everything, open and closed.
  ok(["status", "buy-milk", "done", "--by", "you"]);
  const all = JSON.parse(ok(["list", "--all", "--json"]));
  assert.ok(all.some(x => x.id === "buy-milk" && x.status === "done"));
  assert.ok(!JSON.parse(ok(["list", "--json"], t1)).some(x => x.status === "done"));
  // Bad input.
  assert.match(run(["status", "pr-1234", "finished"], t1).err, /Status is one of/);
  assert.match(run(["add", "--title", "x", "--id", "Bad Id"], t1).err, /--id/);
  assert.match(run(["add", "--title", "x", "--line", "a\nb"], t1).err, /one line/);
  assert.match(run(["add", "--title", "x"], {}).err, /HC_TERMINAL_ID/);
  ok(["remove", "buy-milk"]);
  assert.match(run(["show", "buy-milk"]).err, /No task buy-milk/);
  console.log("task: all passed");
} finally { fs.rmSync(HOME, { recursive: true, force: true }); }
