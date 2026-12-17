"use strict";
// prune.js: the board's hourly cleanup of closed tabs' card files, their open decisions, and old archived decisions.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cli = path.resolve(__dirname, "../core/prune.js");
const decide = path.resolve(__dirname, "../core/decide.js");
const home = fs.mkdtempSync(path.join(__dirname, ".prune-home-"));
const state = path.join(home, ".config/veroboard/state");
const env = { ...process.env, HOME: home, HC_TERMINAL_ID: "" };
const HOUR = 3600000, DAY = 24 * HOUR;
let passed = 0;
const test = (label, body) => { body(); passed++; console.log(`PASS ${label}`); };
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
const dec = (...args) => { const r = spawnSync(process.execPath, [decide, ...args], { env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const card = (t) => { for (const f of ["sessions", "pings", "subagents"]) { fs.mkdirSync(path.join(state, f), { recursive: true }); fs.writeFileSync(path.join(state, f, `${t}.json`), "{}"); } };
const has = (t) => ["sessions", "pings", "subagents"].filter((f) => fs.existsSync(path.join(state, f, `${t}.json`))).length;
const gone = () => JSON.parse(fs.readFileSync(path.join(state, "gone.json"), "utf8"));
const setGone = (g) => fs.writeFileSync(path.join(state, "gone.json"), JSON.stringify(g));
const open = () => JSON.parse(dec("list", "--all")).map((d) => `${d.terminal}/${d.id}`).sort();
const archived = () => JSON.parse(dec("archive", "list", "--all"));

try {
  card("t1"); card("t9");
  dec("add", "--terminal", "t1", "--id", "live-one", "--title", "Keep me?");
  dec("add", "--terminal", "t9", "--id", "closed-one", "--title", "Orphan?");

  test("an empty --live does nothing (Herdr's list is empty only while it starts)", () => {
    assert.deepEqual(ok("--live", "", "--keep-days", "1"), { skipped: true, removed: [], withdrawn: [], pruned: 0 });
    assert.equal(has("t9"), 3);
    assert.ok(!fs.existsSync(path.join(state, "gone.json")));
  });

  test("the first run that misses a tab only records when; nothing goes", () => {
    const before = Date.now();
    const r = ok("--live", "t1,t2");
    assert.deepEqual([r.removed, r.withdrawn], [[], []]);
    assert.equal(has("t9"), 3);
    assert.deepEqual(Object.keys(gone()), ["t9"]);
    assert.ok(gone().t9 >= before && gone().t9 <= Date.now());
    assert.deepEqual(open(), ["t1/live-one", "t9/closed-one"]);
  });

  test("missing just under a day: still kept", () => {
    setGone({ t9: Date.now() - DAY + HOUR });
    assert.deepEqual(ok("--live", "t1").removed, []);
    assert.equal(has("t9"), 3);
  });

  test("an idle tab seen again resets its clock, however old its files are", () => {
    setGone({ t1: Date.now() - 3 * DAY, t9: Date.now() - DAY + HOUR });
    ok("--live", "t1");
    assert.equal(has("t1"), 3);
    assert.deepEqual(Object.keys(gone()), ["t9"]);
    assert.deepEqual(open(), ["t1/live-one", "t9/closed-one"]);
  });

  test("--dry-run reports what a day-old gap would remove, and changes nothing", () => {
    setGone({ t9: Date.now() - DAY - HOUR });
    const r = ok("--live", "t1", "--dry-run");
    assert.deepEqual(r.removed.sort(), ["pings/t9.json", "sessions/t9.json", "subagents/t9.json"]);
    assert.deepEqual(r.withdrawn, ["t9/closed-one"]);
    assert.equal(has("t9"), 3);
    assert.deepEqual(open(), ["t1/live-one", "t9/closed-one"]);
  });

  test("after a full day missing: card files go, open decisions are archived as withdrawn", () => {
    setGone({ t9: Date.now() - DAY - HOUR });
    const r = ok("--live", "t1");
    assert.equal(r.removed.length, 3);
    assert.equal(has("t9"), 0);
    assert.equal(has("t1"), 3);
    assert.deepEqual(open(), ["t1/live-one"]);
    const a = archived().find((d) => d.id === "closed-one");
    assert.deepEqual([a.outcome.kind, a.outcome.note], ["withdrawn", "Its tab closed."]);
    assert.deepEqual(gone(), {});
  });

  test("--closed keep: card files go, the decision stays open, its clock is kept", () => {
    card("t8");
    dec("add", "--terminal", "t8", "--id", "kept", "--title", "Stay open?");
    const since = Date.now() - 2 * DAY;
    setGone({ t8: since });
    const r = ok("--live", "t1", "--closed", "keep");
    assert.deepEqual(r.withdrawn, []);
    assert.equal(has("t8"), 0);
    assert.deepEqual(open(), ["t1/live-one", "t8/kept"]);
    assert.deepEqual(gone(), { t8: since });
    ok("--live", "t1");
    assert.deepEqual(open(), ["t1/live-one"], "switching back to archive picks it up on the next run");
  });

  test("only plain local names count (a remote or odd file name is left alone)", () => {
    fs.writeFileSync(path.join(state, "sessions", "vps%2Ft7.json"), "{}");
    setGone({});
    ok("--live", "t1");
    assert.ok(!("vps%2Ft7" in gone()));
    assert.ok(fs.existsSync(path.join(state, "sessions", "vps%2Ft7.json")));
  });

  test("--keep-days prunes archived decisions by age; forever keeps them", () => {
    const folder = path.join(state, "decisions/archive"), base = archived()[0];
    fs.writeFileSync(path.join(folder, "old.json"), JSON.stringify({ ...base, id: "old", outcome: { kind: "answered", at: Date.now() - 40 * DAY } }));
    assert.equal(ok("--live", "t1").pruned, 0, "forever is the default");
    assert.equal(ok("--live", "t1", "--keep-days", "90").pruned, 0);
    assert.equal(ok("--live", "t1", "--keep-days", "30", "--dry-run").pruned, 1);
    assert.ok(fs.existsSync(path.join(folder, "old.json")));
    assert.equal(ok("--live", "t1", "--keep-days", "30").pruned, 1);
    assert.ok(!archived().some((d) => d.id === "old"));
    assert.ok(archived().some((d) => d.id === "closed-one"));
  });

  test("bad arguments fail without touching anything", () => {
    for (const args of [[], ["--live", "t1", "--closed", "maybe"], ["--live", "t1", "--keep-days", "0"], ["--live", "t1", "--soon"]]) {
      const r = run(...args);
      assert.equal(r.status, 1, args.join(" "));
    }
    assert.equal(has("t1"), 3);
  });

  console.log(`${passed} cases passed; throwaway HOME removed.`);
} finally { fs.rmSync(home, { recursive: true, force: true }); }
