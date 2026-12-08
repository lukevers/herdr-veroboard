#!/usr/bin/env node
"use strict";

// The Tasklist (user, 2026-12-08): what an agent is working on and what it needs from you, kept out of the chat. One JSON
// file per task in ~/.config/veroboard/state/tasks/. Agents add and update their tasks; the Tasklist dialog
// (mods/veroboard-tasks) adds yours, asks about them and hands them around through the same commands with --by you.

const fs = require("node:fs");
const path = require("node:path");

const usage = `Usage:
  task.js add --title <text> --notes <md> | --notes-file <path> | --notes - [--id <id>] [--short <label>]
              [--for you] [--status todo|doing|waiting] [--line <text>] [--suggest <ask>]... [--terminal <t>]
  task.js status <id> todo|doing|waiting|done|dropped [--line <text>] [--suggest <ask>]...
  task.js reply <id> --text <md> | --text-file <path> | --text -
  task.js show <id>
  task.js list [--all] [--closed] [--json] [--terminal <t>]

Terminal defaults to $HC_TERMINAL_ID. Ids are global: lowercase letters, digits and dashes (pr-1234, kov-123-tests).
--for you makes it the person's task (something you need them to do); otherwise it is yours.
--line is one short line on where it stands ("CI running", "waiting on review from Sam"); it shows beside the task.
--short is its label, at most 18 characters; defaults to the title's ticket or PR, else the id.
--suggest (up to 3, each at most 40 characters) puts asks the person may want to send about this task beside their Ask
button ("Show me the diff", "Pause this"); a click sends it as their question. Given again, they replace the old ones;
--suggest "" clears them. Never use them for a choice (which option, go or no go): that's a decision (decide.js --task).
Every task needs --notes (markdown): what it is, why (who asked, where it came from), what done looks like, and links
(ticket, PR, thread). Re-run add with the same --id to change the title, notes or label; the notes are kept if you leave them out.
When the person asks about a task (a message starting \`About task\`), answer with \`reply\`, not in chat.

The dialog's commands (the person's side):
  task.js add ... --by you [--terminal <t> [--quiet]]     a task for an agent (sent, or quiet until its next prompt), or yours alone
  task.js status <id> <status> --by you [--note <text>] [--told]
  task.js ask <id> --text <text>                          the person's question (the dialog sends the message)
  task.js assign <id> --to <terminal>|you [--quiet]       hand it to another agent, or take it
  task.js archive <id> [--undo]                           move a done or dropped task out of Open (or back)
  task.js remove <id>                                     delete it for good
  task.js list --all --json                               everything, for the dialog

Hooks: task.js inbox (tasks given quietly, once), task.js context (open tasks after a resume or compaction),
       task.js adopt --session <id> (a resumed session gets its tasks back in its new terminal).`;

const STATUSES = ["todo", "doing", "waiting", "done", "dropped"];
const OPEN = ["todo", "doing", "waiting"];
const KINDS = ["ask", "reply", "status", "note", "handoff"];
const fail = message => { throw new Error(message); };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
// A long label is cut at its last "-" or "_" within 18 characters, not mid-word (as decide.js does).
const cut = x => (x.length <= 18 ? x : (x.slice(0, 19).match(/^(.+)[-_.]/)?.[1] ?? x.slice(0, 18)));
// A label: the title's ticket or PR, else its first words that fit in 18 characters ("make it title" from "make it
// title based"; user, 2026-12-08: a cut id read worse), else the title's first 18 characters.
const wordsOf = (title) => {
  let out = "";
  for (const w of title.trim().split(/\s+/)) { const next = out ? `${out} ${w}` : w; if (next.length > 18) break; out = next; }
  return out;
};
const shortOf = (title, id) => (title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0] ?? title.match(/#\d+/)?.[0])?.slice(0, 18)
  ?? (wordsOf(title) || title.trim().slice(0, 18) || cut(id));
const oneLine = s => String(s).replace(/[\r\n\u2028\u2029]+/g, " ").trim();

const valid = d => d && d.v === 1 && typeof d.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(d.id)
  && typeof d.title === "string" && typeof d.short === "string" && typeof d.notes === "string"
  && ["agent", "you"].includes(d.owner) && ["agent", "you"].includes(d.by) && STATUSES.includes(d.status)
  && typeof d.line === "string" && typeof d.seen === "boolean"
  && (d.agent === null || (d.agent && typeof d.agent.terminal === "string" && d.agent.terminal
    && (d.agent.session === undefined || typeof d.agent.session === "string")))
  && Number.isFinite(d.at) && Number.isFinite(d.updated) && (d.closed === undefined || Number.isFinite(d.closed))
  && (d.archived === undefined || Number.isFinite(d.archived))
  && (d.suggest === undefined || (Array.isArray(d.suggest) && d.suggest.every(x => typeof x === "string")))
  && Array.isArray(d.thread) && d.thread.every(x => x && ["you", "agent"].includes(x.from) && KINDS.includes(x.kind)
    && typeof x.text === "string" && Number.isFinite(x.at) && (x.status === undefined || STATUSES.includes(x.status)));

function main() {
  if (!process.env.HOME) fail("HOME is required");
  const state = path.join(process.env.HOME, ".config/veroboard/state");
  const dir = path.join(state, "tasks");
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help" || command === "help") { console.log(usage); return; }

  const allowed = {
    add: ["id", "title", "short", "notes", "notes-file", "for", "status", "line", "terminal", "by", "quiet", "suggest"],
    status: ["line", "by", "note", "terminal", "told", "suggest"], reply: ["text", "text-file", "terminal"], ask: ["text", "text-file"],
    assign: ["to", "quiet"], archive: ["undo"], show: [], remove: [], list: ["all", "closed", "json", "terminal"],
    inbox: ["terminal"], context: ["terminal"], adopt: ["session", "terminal"],
  }[command];
  if (!allowed) fail(`Unknown command: ${command} (task.js --help)`);
  const opts = {}, positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    const key = arg.slice(2);
    if (!allowed.includes(key)) fail(`Unknown option: ${arg} (task.js --help)`);
    // --suggest repeats: each is one ask.
    if (key === "suggest") { if (i + 1 >= args.length) fail(`Missing value for ${arg}`); (opts.suggest ??= []).push(args[++i]); continue; }
    if (Object.hasOwn(opts, key)) fail(`Repeated option: ${arg}`);
    if (["all", "closed", "json", "quiet", "undo", "told"].includes(key)) { opts[key] = true; continue; }
    // A value is the next argument whatever it starts with: a note or question may begin with "--" (the dialog passes
    // what you typed).
    if (i + 1 >= args.length) fail(`Missing value for ${arg}`);
    opts[key] = args[++i];
  }
  const wantId = ["status", "reply", "ask", "assign", "archive", "show", "remove"].includes(command);
  if (positional.length !== (command === "status" ? 2 : wantId ? 1 : 0)) fail(`Wrong arguments for ${command} (task.js --help)`);
  if (opts.by !== undefined && opts.by !== "you") fail("--by takes only: you");
  if (opts.for !== undefined && opts.for !== "you") fail("--for takes only: you");
  const byYou = opts.by === "you" || ["ask", "assign", "archive", "remove"].includes(command);
  const terminal = opts.terminal ?? (byYou ? undefined : process.env.HC_TERMINAL_ID);
  if (opts.terminal !== undefined && !opts.terminal.trim()) fail("--terminal must be nonempty");
  if (!byYou && !["show", "list", "adopt"].includes(command) && !terminal?.trim()) fail("Set --terminal or HC_TERMINAL_ID");

  fs.mkdirSync(dir, { recursive: true });
  const fileOf = id => path.join(dir, `${id}.json`);
  const read = id => {
    const file = fileOf(id);
    if (!fs.existsSync(file)) fail(`No task ${id} (task.js list)`);
    const d = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!valid(d)) fail(`Task ${id} is damaged`);
    return d;
  };
  const write = d => {
    const file = fileOf(d.id), tmp = `${file}.tmp-${process.pid}`;
    try { fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + "\n"); fs.renameSync(tmp, file); }
    finally { fs.rmSync(tmp, { force: true }); }
  };
  const all = () => fs.readdirSync(dir).filter(n => n.endsWith(".json")).flatMap(n => {
    try { const d = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); return valid(d) ? [d] : []; } catch { return []; }
  });
  const text = (key, max = 16 * 1024) => {
    const file = opts[`${key}-file`], inline = opts[key];
    if (file !== undefined && inline !== undefined) fail(`Use --${key} or --${key}-file, not both`);
    const v = file !== undefined ? fs.readFileSync(file, "utf8") : inline === "-" ? fs.readFileSync(0, "utf8") : inline;
    if (v !== undefined && Buffer.byteLength(v, "utf8") > max) fail(`--${key} exceeds ${max / 1024} KiB`);
    return v;
  };
  // Asks the agent suggests for the person's bar (user, 2026-12-08: "give the agents the ability to be more dynamic with
  // the button names"). undefined: keep the ones there; [] clears.
  const suggest = () => {
    if (opts.suggest === undefined) return undefined;
    if (byYou) fail("--suggest is the agent's: asks it offers the person");
    const list = opts.suggest.map(x => x.trim()).filter(Boolean);
    if (list.length > 3) fail("--suggest: at most 3");
    if (list.some(x => x.length > 40 || /[\r\n\u2028\u2029]/.test(x))) fail("--suggest: one line each, at most 40 characters");
    return list;
  };
  const withSuggest = (d, list) => { if (list === undefined) return d; const { suggest: _old, ...rest } = d; return list.length ? { ...rest, suggest: list } : rest; };
  const line = () => {
    if (opts.line === undefined) return undefined;
    if (opts.line.length > 160 || /[\r\n\u2028\u2029]/.test(opts.line)) fail("--line must be one line, at most 160 characters");
    return opts.line;
  };
  // The Claude Code or Codex session behind a terminal, as the SessionStart hook last saw it: a resumed session in a new
  // terminal takes its tasks along (adopt).
  const sessionOf = t => { try { return fs.readFileSync(path.join(state, "task-sessions", encodeURIComponent(t)), "utf8").trim() || undefined; } catch { return undefined; } };
  const mine = (d, t) => d.agent?.terminal === t;
  const now = Date.now();
  const id = wantId ? positional[0] : undefined;

  if (command === "add") {
    if (!opts.title?.trim()) fail("--title is required");
    if (opts.title.length > 120 || /[\r\n]/.test(opts.title)) fail("--title must be one line, at most 120 characters");
    if (opts.id !== undefined && (!/^[a-z0-9][a-z0-9-]*$/.test(opts.id) || opts.id.length > 48)) fail("--id: lowercase letters, digits and dashes, at most 48");
    if (opts.status !== undefined && !OPEN.includes(opts.status)) fail("--status for a new task: todo, doing or waiting");
    if (opts.quiet && !(byYou && terminal)) fail("--quiet is for a task the person gives an agent (--by you --terminal <t>)");
    const notes = text("notes", 64 * 1024), ln = line(), asks = suggest();
    const previous = opts.id !== undefined && fs.existsSync(fileOf(opts.id)) ? read(opts.id) : null;
    // Every task an agent files says what it's about, not just its title (user, 2026-12-08). An update keeps the notes
    // it has; the person's own tasks may go without.
    if (!byYou && !(notes ?? previous?.notes ?? "").trim()) fail("--notes is required: what this is, why, and what done looks like (links welcome)");
    if (previous && !byYou && !mine(previous, terminal)) fail(`Task id ${opts.id} belongs to another agent; pick another id`);
    let taskId = opts.id;
    if (!taskId) {
      // A ticket in the title names it (kov-123); else its first five words (request-a-reviewer-on-pr).
      const base = slug(opts.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0] ?? "") || slug(opts.title).split("-").slice(0, 5).join("-") || "task";
      taskId = base;
      for (let n = 2; fs.existsSync(fileOf(taskId)); n++) taskId = `${base}-${n}`;
    }
    const short = opts.short ?? previous?.short ?? shortOf(opts.title, taskId);
    if (!short.trim() || short.length > 18) fail("--short must be nonempty, at most 18 characters");
    // The person's task: --for you, or one they add with no agent. Re-running add keeps the owner unless --for says.
    const owner = opts.for === "you" || (!previous && byYou && !terminal) ? "you" : previous?.owner ?? "agent";
    const agent = terminal ? { terminal, ...(sessionOf(terminal) ? { session: sessionOf(terminal) } : {}) } : previous?.agent ?? null;
    const d = previous ? { ...previous, title: opts.title, short, owner,
      ...(notes !== undefined ? { notes } : {}), ...(ln !== undefined ? { line: ln } : {}), updated: now }
      : { v: 1, id: taskId, title: opts.title, short, notes: notes ?? "", owner, by: byYou ? "you" : "agent",
        status: opts.status ?? "todo", line: ln ?? "", agent,
        // A task the person gives an agent quietly waits for that agent's next prompt (the inbox hook); every other is seen.
        seen: !(byYou && terminal && opts.quiet), at: now, updated: now, thread: [] };
    if (previous && opts.status !== undefined && opts.status !== previous.status) {
      d.status = opts.status; delete d.closed; delete d.archived;
      d.thread = [...d.thread, { from: byYou ? "you" : "agent", kind: "status", status: opts.status, text: ln ?? "", at: now }];
    }
    write(withSuggest(d, asks));
    console.log(`${previous ? "updated" : "added"} ${d.id}${d.owner === "you" ? " (for the person)" : ""}`);
  } else if (command === "status") {
    const status = positional[1];
    if (!STATUSES.includes(status)) fail(`Status is one of: ${STATUSES.join(", ")}`);
    const d = read(id), ln = line(), asks = suggest();
    if (!byYou && !mine(d, terminal)) fail(`Task ${id} belongs to ${d.agent ? `agent ${d.agent.terminal}` : "the person"}`);
    if (opts.note !== undefined && Buffer.byteLength(opts.note, "utf8") > 16 * 1024) fail("--note exceeds 16 KiB");
    const closing = !OPEN.includes(status);
    // Done or dropped by the agent, it stays in the dialog's Open until you archive it: you see it's done and move it
    // yourself (user, 2026-12-08). Done or dropped by you, you've seen it: archived at once. Reopened: neither.
    const { closed: _was, archived: _gone, ...rest } = d;
    // --told: the dialog messaged the agent about it in the same act (Doing: "start it"), so a quiet task it hadn't
    // picked up yet is now seen, and its inbox won't hand it over again (user, 2026-12-08).
    if (opts.told && !byYou) fail("--told is for --by you");
    write(withSuggest({ ...rest, status, ...(ln !== undefined ? { line: ln } : {}), ...(opts.told ? { seen: true } : {}), updated: now,
      ...(closing ? { closed: _was && !OPEN.includes(d.status) ? _was : now, ...(byYou ? { archived: now } : {}) } : {}),
      thread: [...d.thread, { from: byYou ? "you" : "agent", kind: "status", status, text: opts.note ?? ln ?? "", at: now }] }, asks));
    console.log(`${id}: ${status}`);
  } else if (command === "reply" || command === "ask") {
    const body = text("text");
    if (!body?.trim()) fail("--text is required");
    const d = read(id);
    if (command === "reply" && !mine(d, terminal)) fail(`Task ${id} belongs to ${d.agent ? `agent ${d.agent.terminal}` : "the person"}`);
    write({ ...d, updated: now, thread: [...d.thread, { from: command === "ask" ? "you" : "agent", kind: command, text: body, at: now }] });
    console.log(`${command === "ask" ? "asked on" : "replied on"} ${id}`);
  } else if (command === "assign") {
    const to = opts.to;
    if (!to?.trim()) fail("--to <terminal> or --to you");
    const d = read(id);
    const agent = to === "you" ? d.agent : { terminal: to, ...(sessionOf(to) ? { session: sessionOf(to) } : {}) };
    write({ ...d, owner: to === "you" ? "you" : "agent", agent, seen: to === "you" || !opts.quiet, updated: now,
      thread: [...d.thread, { from: "you", kind: "handoff", text: to === "you" ? "Took it over" : `Handed it to ${to}`, at: now }] });
    console.log(`${id} → ${to}`);
  } else if (command === "archive") {
    const d = read(id);
    if (OPEN.includes(d.status)) fail(`Task ${id} is still open (${d.status}); mark it done or dropped first`);
    const { archived: _gone, ...rest } = d;
    write(opts.undo ? rest : { ...rest, archived: now });
    console.log(`${opts.undo ? "unarchived" : "archived"} ${id}`);
  } else if (command === "show") {
    console.log(JSON.stringify(read(id), null, 2));
  } else if (command === "remove") {
    if (!fs.existsSync(fileOf(id))) fail(`No task ${id}`);
    fs.unlinkSync(fileOf(id));
    console.log(`removed ${id}`);
  } else if (command === "list") {
    // Archived tasks are kept 30 days, at most 300 (the newest). A done task you haven't archived is never dropped.
    const old = all().filter(d => d.archived).sort((a, b) => b.archived - a.archived);
    for (const [i, d] of old.entries()) if (i >= 300 || now - d.archived > 30 * 86400000) fs.rmSync(fileOf(d.id), { force: true });
    let tasks = all().sort((a, b) => a.at - b.at);
    if (!opts.all) tasks = tasks.filter(d => mine(d, terminal ?? ""));
    tasks = tasks.filter(d => (opts.closed ? !OPEN.includes(d.status) : opts.all && opts.json ? true : OPEN.includes(d.status)));
    if (opts.json) { console.log(JSON.stringify(tasks, null, 2)); return; }
    if (!tasks.length) { console.log(opts.closed ? "No closed tasks." : "No open tasks."); return; }
    const row = d => `  ${d.id}  [${d.status}]  ${d.title}${d.line ? ` — ${d.line}` : ""}${d.seen ? "" : "  (new)"}`;
    const yours = tasks.filter(d => d.owner === "agent"), theirs = tasks.filter(d => d.owner === "you");
    if (yours.length) console.log(`Yours:\n${yours.map(row).join("\n")}`);
    if (theirs.length) console.log(`${yours.length ? "\n" : ""}For the person:\n${theirs.map(row).join("\n")}`);
  } else if (command === "inbox") {
    // Tasks the person gave this agent quietly: shown once (UserPromptSubmit), then marked seen.
    const fresh = all().filter(d => mine(d, terminal) && !d.seen && OPEN.includes(d.status)).sort((a, b) => a.at - b.at);
    for (const d of fresh) write({ ...d, seen: true });
    if (fresh.length) console.log(fresh.map(d => `- ${d.id}: ${d.title}${d.notes.trim() ? `\n  Notes: ${oneLine(d.notes).slice(0, 600)}` : ""}`).join("\n"));
  } else if (command === "context") {
    const open = all().filter(d => mine(d, terminal) && OPEN.includes(d.status)).sort((a, b) => a.at - b.at);
    for (const d of open) if (!d.seen) write({ ...d, seen: true });
    if (open.length) console.log(open.map(d => `- ${d.id} [${d.status}]${d.owner === "you" ? " (for the person)" : ""}: ${d.title}${d.line ? ` — ${d.line}` : ""}`).join("\n"));
  } else if (command === "adopt") {
    const session = opts.session?.trim();
    if (!session || !terminal?.trim()) fail("adopt needs --session and a terminal");
    fs.mkdirSync(path.join(state, "task-sessions"), { recursive: true });
    fs.writeFileSync(path.join(state, "task-sessions", encodeURIComponent(terminal)), session + "\n");
    let n = 0;
    for (const d of all()) if (d.agent?.session === session && d.agent.terminal !== terminal && OPEN.includes(d.status)) {
      write({ ...d, agent: { ...d.agent, terminal }, updated: now }); n++;
    }
    if (n) console.log(`adopted ${n} task${n === 1 ? "" : "s"}`);
  }
}

try { main(); } catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
