import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, InputState, Input, ScrollHandle, TextView, EditorState, Editor } from "gpui-base";
import { agents, terminals, shared, setShared, theme, run, exec, hc, home, appHome, readTextFile, watchFolder, checking, props, openOverlay, closeOverlay } from "herdr";

// The Tasklist (user, 2026-12-08): every task the agents track, the ones they filed for you, and yours, in a list beside
// one task's detail. A sibling of the Decisions dialog: same surfaces, buttons and chat. Mods can only import their own
// files, so the helpers below are Decisions' own, copied.
const alpha = (hex, aa) => /^#[0-9a-fA-F]{6}$/.test(hex) ? hex + aa : hex;
const mix = (a, b, f) => {
  const h = x => /^#[0-9a-fA-F]{6}/.test(x) ? [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)) : null;
  const [p, q] = [h(a), h(b)];

  return p && q ? "#" + p.map((v, i) => Math.round(v + (q[i] - v) * f).toString(16).padStart(2, "0")).join("") : a;
};
const headBg = t => mix(mix(t.popover, t.canvas ?? "#000000", 0.5), t.accent, 0.04);
const bodyBg = t => mix(t.popover, t.raised ?? t.popover, 0.3);
// Tasks live for days, not minutes: past a day, count days.
const ago = ms => ms < 60000 ? "<1m" : ms < 3600000 ? `${Math.floor(ms / 60000)}m` : ms < 86400000 ? `${Math.floor(ms / 3600000)}h` : `${Math.floor(ms / 86400000)}d`;
const joined = text => String(text).replace(/\r\n|[\r\n\u2028\u2029]/g, " / ");
const oneLine = text => String(text).replace(/[\r\n\u2028\u2029]+/g, " ");
const live = terminal => agents().some(a => a.address === terminal) && terminals().some(t => t.address === terminal && t.state === "live");
const nameOf = terminal => agents().find(a => a.address === terminal)?.tab_name || terminal;
const pill = (t, text, color = t.muted) => h_flex().h(18).px(8).gap(8).flex_none().items_center().rounded(5)
  .bg(alpha(color, "26")).text_color(color).text_size(11).child(text);
const badge = (id, count, t, waiting = false, solid = null) => h_flex().id(id).h(16).min_w(16).px(5).rounded(8)
  .flex_none().items_center().justify_center().text_size(10).font_semibold()
  .bg(solid ?? (waiting ? alpha(t.blocked, "33") : t.raised)).text_color(solid ? (t.canvas ?? "#000000") : waiting ? t.blocked : t.muted)
  .child(String(count));
// Decisions' Open | Archive control, reused for Open | Done and for the status row.
const segmented = (id, items, current, onPick, t) => h_flex().id(id).flex_none().p(2).gap(2).rounded(7)
  .bg(t.background).border(1).border_color(t.border).children(items.map(item => {
    const active = item.value === current, c = item.color ?? t.accent;

    return h_flex().id(`${id}-${item.value}`).h(item.height ?? 24).px(12).gap(8).items_center().rounded(5)
      .cursor_pointer().text_size(11.5).border(1).border_color(active ? alpha(c, "55") : "#00000000")
      .when(active, el => el.bg(alpha(c, "26")).text_color(c))
      .when(!active, el => el.text_color(t.muted).hover(s => s.bg(alpha(c, "14")).text_color(t.foreground)))
      .when(Boolean(item.tip), el => el.tooltip(item.tip))
      .on_click((_e, cx) => { if (!active) onPick(item.value, cx); }).child(item.label)
      .when(item.count > 0, el => el.child(badge(`${id}-${item.value}-count`, item.count, t, item.waiting, active && item.color ? c : null)));
  }));
const unifiedHunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@.*$/;
const syntaxKeys = ["keyword", "string", "comment", "function", "type", "number", "constant", "variable",
  "operator", "punctuation", "boolean", "string.escape"];
// The editor's highlighter takes file-extension names; agents write fence tags, sometimes full names (```typescript).
const LANGUAGES = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", javascript: "js", typescript: "js",
  toml: "yaml", yml: "yaml", jsonc: "json", svelte: "html", vue: "html", python: "py", rust: "rs", ruby: "rb", golang: "go",
  shell: "sh", bash: "sh", zsh: "sh", markdown: "md" };
const editorLanguage = (tag) => LANGUAGES[(tag || "").toLowerCase()] ?? ((tag || "").toLowerCase() || "text");
const syntaxOf = (t, language) => ({ ...Object.fromEntries(syntaxKeys.map(k => [k, t.foreground])),
  ...(language ? { keyword: t.ansi5, string: t.ansi2, comment: t.dim, number: t.ansi3, function: t.ansi4, type: t.ansi6 } : {}) });
const blockKey = (d, source, i) => JSON.stringify([d.id, source, i]);

// Unified diffs as agents and git write them (Decisions' parser): `diff --git`/`index` lines are skipped, a `--- a/x` +
// `+++ b/x` pair names the file, a numbered `@@` sets line numbers, a bare `@@` starts a hunk without them.
function unifiedDiff(text) {
  const lines = text.split(/\r\n|\n|\r/), hunks = [];
  let hunk = null, old = 1, next = 1, numbered = true, file = null;
  const open = (start) => { hunk = { oldStart: start?.[0] ?? null, newStart: start?.[1] ?? null, ...(file ? { file } : {}), lines: [] }; hunks.push(hunk); file = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:diff --git |index [0-9a-f]+\.\.|new file mode |deleted file mode |similarity index |rename (?:from|to) )/.test(line)) continue;
    if (/^--- /.test(line) && /^\+\+\+ /.test(lines[i + 1] ?? "")) {
      file = lines[i + 1].slice(4).replace(/^b\//, "").trim(); hunk = null; old = next = 1; numbered = true; i++; continue;
    }
    const header = line.match(unifiedHunk);
    if (header) { old = Number(header[1]); next = Number(header[2]); numbered = true; open([old, next]); continue; }
    if (/^@@(?:\s.*)?$/.test(line)) { numbered = false; open(null); continue; }
    if (line === "\\ No newline at end of file") continue;
    const type = line.startsWith("-") ? "del" : line.startsWith("+") ? "add" : line.startsWith(" ") || line === "" ? "ctx" : null;
    if (!type) return null;
    if (!hunk) open(numbered ? [old, next] : null);
    hunk.lines.push({ type, text: line.slice(1),
      ...(numbered && type !== "add" ? { old: old++ } : {}), ...(numbered && type !== "del" ? { new: next++ } : {}) });
  }
  // A trailing blank line is the fence's, not the diff's.
  for (const h of hunks) while (h.lines.length && h.lines.at(-1).type === "ctx" && h.lines.at(-1).text === "" && h === hunks.at(-1)) h.lines.pop();

  return hunks.length && hunks.every(h => h.lines.length) && hunks.some(h => h.lines.some(l => l.type !== "ctx")) ? hunks : null;
}

// Only closed fences become native blocks; unfinished fences stay readable markdown.
function markdownParts(body) {
  const lines = body.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g).filter(Boolean), parts = [];
  const bare = line => line.replace(/(?:\r\n|\r|\n)$/, "");
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const fence = bare(lines[i]).match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!fence || fence[1][0] === "`" && fence[2].includes("`")) continue;
    const close = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(bare(lines[end]))) end++;
    if (end === lines.length) break;
    const prose = lines.slice(start, i).join("");
    if (prose.trim()) parts.push({ kind: "text", text: prose });
    const text = bare(lines.slice(i + 1, end).join("")), language = fence[2].trim().split(/\s+/)[0];
    const hunks = language === "diff" ? unifiedDiff(text) : null;
    parts.push({ kind: hunks ? "diff" : "code", text, language, ...(hunks ? { hunks } : {}) });
    i = end; start = end + 1;
  }
  const text = lines.slice(start).join("");
  if (text.trim() || !parts.length) parts.push({ kind: "text", text });

  return parts;
}

// A `---` rule after a blank line splits text into sections drawn on their own; rules inside fenced code don't count.
function ruleSections(text) {
  const lines = String(text).split(/\r\n|\r|\n/), out = [[]];
  let fence = null;
  lines.forEach((line, i) => {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(f[0].length).trim()) fence = null; }
    else if (f) fence = f[1];
    else if (/^ {0,3}([-*_])( *\1){2,} *$/.test(line) && (i === 0 || !lines[i - 1].trim())) { out.push([]); return; }
    out.at(-1).push(line);
  });
  if (out.length === 1) return [String(text)];
  const sections = out.map(l => l.join("\n").replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "")).filter(x => x.trim());
  return sections.length ? sections : [String(text)];
}

// Decisions' one box for every button: 28px (22 `small`), 12px sides, filled accent when primary, else outlined.
const button = (id, label, t, action, disabled = false, primary = false, tip = "", small = false) => h_flex().id(id)
  .h(small ? 22 : 28).px(small ? 8 : 12).flex_none().items_center().justify_center().rounded(6).text_size(small ? 11 : 12).border(1)
  .when(primary, el => el.bg(t.accent).border_color(t.accent).text_color(t.accent_foreground ?? t.canvas))
  .when(!primary, el => el.bg(t.raised).border_color(mix(t.raised, t.foreground, 0.14)).text_color(t.foreground))
  .opacity(disabled ? 0.45 : 1)
  .when(Boolean(tip), el => el.tooltip(tip))
  .when(!disabled, el => el.cursor_pointer().hover(s => primary ? s.opacity(0.85) : s.bg(alpha(t.accent, "26")).border_color(alpha(t.accent, "55"))))
  .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) action(cx); }).child(label);

// Markdown prose, one view per blank-line block, 8px apart (the markdown view's own paragraph spacing is too large).
const prose = (text, id, t) => {
  const view = (md, vid) => TextView.markdown(vid, md).selectable(true)
    .w_full().min_w(0).flex_none().text_size(12.5).line_height("19px").text_color(t.foreground);
  const blocks = text.split(/\n[ \t]*\n/).filter(b => b.trim());
  if (blocks.length <= 1) return view(text, id);
  return v_flex().w_full().min_w(0).flex_none().gap(8)
    .children(blocks.map((b, j) => view(b, `${id}-p${j}`).when(j > 0 && /^ {0,3}#{1,6}\s/.test(b), el => el.mt(6))));
};

const OPEN = ["todo", "doing", "waiting"];
const isOpen = d => OPEN.includes(d.status);
// Within an agent's group: what it's on, then what's stuck, then what's next (user, 2026-12-08).
// Done and dropped come last in their group: they stay in Open until you archive them (user, 2026-12-08).
const ORDER = { doing: 0, waiting: 1, todo: 2, done: 3, dropped: 4 };
const STATUS_LABEL = { todo: "Todo", doing: "Doing", waiting: "Waiting", done: "Done", dropped: "Dropped" };
// The agents' own colors (user, 2026-12-08): doing is working, waiting is blocked, todo idle, done done, dropped muted.
const statusColor = (t, s) => s === "doing" ? t.working : s === "waiting" ? t.blocked : s === "todo" ? (t.idle ?? t.dim) : s === "done" ? t.done : t.muted;
const ticket = s => /[A-Z][A-Z0-9]+-\d+|#\d+/.test(s);
const lastOf = d => d.thread.at(-1);
// Your question is the last word: the agent owes an answer.
const asked = d => lastOf(d)?.from === "you" && lastOf(d)?.kind === "ask";
const replied = d => lastOf(d)?.from === "agent" && lastOf(d)?.kind === "reply";
// Thread entries drawn as chat bubbles (and so may hold code blocks); status and handoff are one muted line.
const bubbly = e => e.kind === "ask" || e.kind === "reply" || e.kind === "note";
// Decisions linked to a task (user, 2026-12-08: "link decisions to tasks, answerable in both"). A decision's key is the
// Decisions dialog's own: [terminal, id] while open, `archive:<file>` once closed.
const decisionKey = x => x.file ? `archive:${x.file}` : JSON.stringify([x.terminal, x.id]);
// What a decision's code blocks are keyed under: never a task id, since a decision may share its id with one.
const decisionHost = x => ({ id: `decision:${decisionKey(x)}` });
const PLACEHOLDER = "Ask about this task, or add a note to a status change…";
const DECISION_PLACEHOLDER = "Ask about the decision, or add a note to your answer…";

export default class Tasklist extends View {
  init(_p, cx) {
    this.tasks = [];
    // Open decisions and the decision archive, and both indexed by task (open ones oldest first).
    this.decisions = [];
    this.decisionArchive = [];
    this.openByTask = new Map();
    this.closedByTask = new Map();
    this.view = "open";
    this.selections = {};
    this.drafts = new Map();
    this.blocks = new Map();
    this.messagesHeight = 400;
    // + Task's form, while open: { for: "me" | <terminal> }. Its two text states are made once, in reload.
    this.form = null;
    this.handOpen = null;
    // Opened on one task (shared "veroboard.taskFocus", as Decisions does with decisionFocus; user, 2026-12-08): start on
    // it, in whichever view holds it, and take the request so the next opening starts as usual.
    const focus = checking() ? null : shared("veroboard.taskFocus");
    this.selected = typeof focus === "string" ? focus : null;
    this.focusPending = typeof focus === "string";
    if (focus) setShared("veroboard.taskFocus", null);
    this.scroll = ScrollHandle.new();
    this.listScroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    if (checking()) return;
    cx.timer.every(30000, cx => cx.spawn(async cx => { await this.reload(); cx.notify(); }));
    cx.spawn(async cx => {
      await this.reload();
      cx.notify();
      for (;;) {
        try { await watchFolder(`${home()}/.config/veroboard/state/tasks`); }
        catch { await cx.sleep(5000); }
        await this.reload();
        cx.notify();
      }
    });
    // Decisions change on their own (an agent asks, updates, withdraws): a second watch, one reload.
    cx.spawn(async cx => {
      for (;;) {
        try { await watchFolder(`${home()}/.config/veroboard/state/decisions`); }
        catch { await cx.sleep(5000); }
        await this.reload();
        cx.notify();
      }
    });
  }

  async close() {
    for (const s of this.drafts.values()) s.input.release();
    for (const s of this.blocks.values()) s.editor.release();
    this.titleInput?.release();
    this.notesInput?.release();
    this.scroll.release();
    this.listScroll.release();
    this.focus.release();
  }

  async command(args, script = "task.js") {
    const node = await readTextFile(`${home()}/.config/veroboard/state/node-path`).then(x => x?.trim(), () => "node");
    const r = await exec(node || "node", [`${appHome()}/mods/veroboard/agent/core/${script}`, ...args], { timeout: 10000 });
    if (r.code !== 0) throw new Error(r.stderr.trim() || `${script} exited ${r.code}`);

    return r.stdout;
  }

  decide(args) { return this.command(args, "decide.js"); }

  // The open decisions linked to a task, oldest first; the composer answers the first.
  linked(d) { return this.openByTask.get(d.id) ?? []; }
  closedLinked(d) { return this.closedByTask.get(d.id) ?? []; }

  async send(terminal, message) {
    const r = await hc(["send", terminal, joined(message)]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `hc send exited ${r.code}`);
  }

  async reload() {
    if (this.loading) { this.reloadAgain = true; return; }
    this.loading = true;
    try {
      do {
        this.reloadAgain = false;
        const before = this.tasks.find(d => d.id === this.selected), linkedBefore = before ? JSON.stringify([this.linked(before), this.closedLinked(before)]) : "";
        this.tasks = JSON.parse(await this.command(["list", "--all", "--json"]));
        this.error = null;
        // The decisions, read alongside (user, 2026-12-08). A failing decide.js says so but leaves the tasks usable.
        try {
          this.decisions = JSON.parse(await this.decide(["list", "--all"]));
          this.decisionArchive = JSON.parse(await this.decide(["archive", "list", "--all"]));
        } catch (e) { this.error = `Decisions: ${oneLine(e.message ?? e)}`; }
        this.openByTask = new Map();
        this.closedByTask = new Map();
        for (const x of [...this.decisions].sort((a, b) => a.at - b.at)) if (x.task) this.openByTask.set(x.task, [...this.linked({ id: x.task }), x]);
        for (const x of this.decisionArchive) if (x.task && x.outcome) this.closedByTask.set(x.task, [...this.closedLinked({ id: x.task }), x]);
        // Retained text states must be made in a task, never render (AGENTS.md); each open task keeps its own draft, and so
        // does any task with an open decision (it can be answered from here). A placeholder can't change, so the state is
        // made again, keeping its text, when a decision opens or closes on the task.
        const wants = d => isOpen(d) || this.openByTask.has(d.id), keep = new Set(this.tasks.filter(wants).map(d => d.id));
        for (const [id, s] of this.drafts) if (!keep.has(id) && !this.busy) { s.input.release(); this.drafts.delete(id); }
        for (const d of this.tasks.filter(wants)) {
          const asking = this.openByTask.has(d.id), previous = this.drafts.get(d.id);
          if (previous && (previous.decision === asking || this.busy)) continue;
          const id = d.id, input = TextareaState.new({ placeholder: asking ? DECISION_PLACEHOLDER : PLACEHOLDER, rows: 2, value: previous?.input.value() ?? "" });
          previous?.input.release();
          input.on("change", (_e, cx) => cx.notify());
          // The multiline input owns newlines; only its secondary submit (⌘Enter) asks: the decision, when one is open.
          input.on("submit", (e, cx) => {
            const current = this.tasks.find(x => x.id === id), decision = current && this.linked(current)[0];
            if (!current || !e.secondary || e.shift) return;
            if (decision) this.decisionAct(current, decision, "ask", null, cx);
            else if (this.view === "open") this.ask(current, cx);
          });
          this.drafts.set(id, { input, decision: asking });
        }
        if (!this.titleInput) {
          this.titleInput = InputState.new({ placeholder: "What needs doing?" });
          this.titleInput.on("change", (_e, cx) => cx.notify());
          this.notesInput = TextareaState.new({ placeholder: "Notes (markdown, optional)", rows: 6 });
          this.notesInput.on("change", (_e, cx) => cx.notify());
        }
        // Native code views for fenced blocks in notes and chat, tracking removed or changed fences.
        const blockKeys = new Set(), t = theme();
        // An open linked decision's body and its asks and replies get theirs too, keyed under decisionHost (user, 2026-12-08).
        const hosts = [...this.tasks.map(d => [d, [...ruleSections(d.notes).map((text, c) => [`notes:${c}`, text]),
            ...d.thread.flatMap((e, i) => bubbly(e) ? ruleSections(e.text).map((text, c) => [`${i}:${c}`, text]) : [])]]),
          ...this.decisions.filter(x => x.task).map(x => [decisionHost(x), [...ruleSections(x.body).map((text, c) => [`body:${c}`, text]),
            ...x.thread.flatMap((e, i) => e.kind === "ask" || e.kind === "reply" ? ruleSections(e.text).map((text, c) => [`${i}:${c}`, text]) : [])]])];
        for (const [d, sources] of hosts) {
          for (const [source, text] of sources) markdownParts(text).forEach((part, i) => {
            if (part.kind !== "code") return;
            const id = blockKey(d, source, i), previous = this.blocks.get(id);
            const options = { language: editorLanguage(part.language), readonly: true, line_numbers: part.text.split(/\r\n|\n|\r/).length > 12,
              folding: false, soft_wrap: true, font_family: "JetBrains Mono", font_size: 12, syntax: syntaxOf(t, part.language) };
            const signature = JSON.stringify(options);
            blockKeys.add(id);
            if (previous?.signature === signature) {
              if (previous.editor.value() !== part.text) previous.editor.set_value(part.text);
              return;
            }
            previous?.editor.release();
            this.blocks.set(id, { editor: EditorState.new({ ...options, value: part.text }), signature, editorLineNumbers: options.line_numbers, width: previous?.width ?? 500 });
          });
        }
        for (const [key, s] of this.blocks) if (!blockKeys.has(key)) { s.editor.release(); this.blocks.delete(key); }
        let reveal = false;
        if (this.focusPending) {
          this.focusPending = false;
          const f = this.tasks.find(d => d.id === this.selected);
          if (f) { this.view = f.archived ? "done" : "open"; reveal = true; }
        }
        if (!this.items().some(d => d.id === this.selected)) this.selected = this.items()[0]?.id ?? null;
        const current = this.items().find(d => d.id === this.selected);
        if (current && (!before || before.id !== current.id || JSON.stringify(before.thread) !== JSON.stringify(current.thread) || before.notes !== current.notes
          || linkedBefore !== JSON.stringify([this.linked(current), this.closedLinked(current)]))) this.scrollLatest(current);
        if (current && reveal) this.revealRow(current);
      } while (this.reloadAgain);
    } catch (e) { this.error = oneLine(e.message ?? e); }
    finally { this.loading = false; }
  }

  // Open, in groups (user, 2026-12-08): For you (what the agents need from you, and your own), one group per live agent,
  // then Ended (an agent's tasks whose terminal is gone). Open holds every task you haven't archived: one an agent
  // finished stays here, marked done, until you've seen it and archive it. Archive: newest archived first.
  groups() {
    const open = this.tasks.filter(d => !d.archived), theirs = open.filter(d => d.owner === "agent");
    const byStatus = (a, b) => ORDER[a.status] - ORDER[b.status] || a.at - b.at;
    const out = [], forYou = open.filter(d => d.owner === "you").sort(byStatus);
    if (forYou.length) out.push({ key: "you", title: "For you", tasks: forYou });
    // Agents with tasks first; then every other live agent as a bare header, so each has its + (new task for it; user,
    // 2026-12-08).
    const live_ = agents().filter(a => live(a.address)), mine = a => theirs.filter(d => d.agent?.terminal === a.address).sort(byStatus);
    for (const a of live_) if (mine(a).length) out.push({ key: `agent:${a.address}`, title: a.tab_name || a.address, terminal: a.address, tasks: mine(a) });
    for (const a of live_) if (!mine(a).length) out.push({ key: `agent:${a.address}`, title: a.tab_name || a.address, terminal: a.address, tasks: [], idle: true });
    const ended = theirs.filter(d => !d.agent || !live(d.agent.terminal)).sort(byStatus);
    if (ended.length) out.push({ key: "ended", title: "Ended", tasks: ended });

    return out;
  }

  done() { return this.tasks.filter(d => d.archived).sort((a, b) => b.archived - a.archived); }
  // Done or dropped, not archived yet: waiting for you to see it.
  finished() { return this.tasks.filter(d => !isOpen(d) && !d.archived); }
  items() { return this.view === "done" ? this.done() : this.groups().flatMap(g => g.tasks); }

  // The left list's direct children, in order: group headers and rows (so a row's index can be scrolled to).
  listEntries() {
    if (this.view === "done") return this.done().map(d => ({ kind: "row", d, group: "done" }));
    return this.groups().flatMap(g => [{ kind: "head", g }, ...g.tasks.map(d => ({ kind: "row", d, group: g.key }))]);
  }

  revealRow(d) {
    const i = this.listEntries().findIndex(e => e.kind === "row" && e.d.id === d.id);
    if (i >= 0) this.listScroll.scroll_to_item(i);
  }

  switchView(view, cx) {
    this.selections[this.view] = this.selected;
    this.view = view;
    this.handOpen = null;
    this.selected = this.selections[view];
    const d = this.items().find(d => d.id === this.selected) ?? this.items()[0];
    if (d) this.select(d, cx);
    else { this.selected = null; cx.notify(); }
  }

  // The last direct child of the messages is a small end marker: even a reply taller than the view scrolls to its end.
  scrollLatest(d) {
    const linked = this.linked(d).length, closed = this.closedLinked(d).length, notes = Boolean(d.notes.trim());
    this.scroll.scroll_to_item(Number(notes) + d.thread.length + closed + linked + Number(this.waiting(d))
      + Number(!notes && !d.thread.length && !closed && !linked));
  }

  waiting(d) { return isOpen(d) && Boolean(d.agent) && asked(d); }

  select(d, cx) {
    this.selected = d.id;
    this.form = null;
    if (this.handOpen !== d.id) this.handOpen = null;
    this.actionError = null;
    this.scrollLatest(d);
    cx.notify();
  }

  copyText(text, s, cx) {
    if (s.copying) return;
    s.copying = true;
    cx.spawn(async cx => {
      try {
        const r = await exec("sh", ["-c", 'printf %s "$1" | pbcopy', "sh", text]);
        if (r.code !== 0) throw new Error("Copy failed");
        s.copiedUntil = Date.now() + 2000;
        s.copyError = false;
        cx.timer.after(2000, cx => cx.notify());
      } catch { s.copyError = true; s.copiedUntil = 0; }
      finally { s.copying = false; cx.notify(); }
    });
  }

  // One action at a time: run it, show what failed, then read the tasks back.
  perform(work, cx) {
    if (this.busy) return;
    this.busy = true;
    this.actionError = null;
    cx.notify();
    cx.spawn(async cx => {
      try { await work(); }
      catch (e) { this.actionError = oneLine(e.message ?? e); }
      finally {
        this.busy = false;
        await this.reload();
        cx.notify();
      }
    });
  }

  // Tell the agent, then record the question, as Decisions does: a question that never arrived isn't on the task.
  ask(d, cx) {
    const s = this.drafts.get(d.id), q = s?.input.value().trim();
    if (!q || !d.agent || !live(d.agent.terminal)) return;
    this.perform(async () => {
      await this.send(d.agent.terminal, `About task "${d.title}" (id: ${d.id}): ${q}`);
      await this.command(["ask", d.id, "--text", q]);
      s.input.set_value("");
    }, cx);
  }

  // One-click asks (user, 2026-12-08): the default (Where are we? on the agent's task, Why? on one it filed for you) and
  // the ones the agent suggests (task.js --suggest). Recorded as your question so the chat shows you're waiting; what you
  // typed rides along as a note, then clears.
  quickAsks(d) {
    const own = d.owner === "agent";
    const base = own ? { label: "Where are we?", ask: "Where are we on this?", tail: " Reply on the task with a short status, and set its status if it changed.",
      tip: name => `Ask ${name} for a short status on this task.` }
      : { label: "Why?", ask: "Why do you need this, and what exactly should I do?", tail: " Reply on the task.",
        tip: name => `Ask ${name} why it needs this from you, and exactly what to do.` };
    return [base, ...(d.suggest ?? []).map(label => ({ label, ask: label, tail: " Reply on the task.",
      tip: name => `Send “${label}” to ${name} (it suggested this ask), with anything you typed above as a note.`, suggested: true }))];
  }

  quickAsk(d, q, cx) {
    if (!d.agent || !live(d.agent.terminal)) return;
    const s = this.drafts.get(d.id), note = joined(s?.input.value().trim() ?? "");
    const text = note ? `${q.ask}\n\n${note}` : q.ask;
    this.perform(async () => {
      await this.send(d.agent.terminal, `About task "${d.title}" (id: ${d.id}): ${q.ask}${note ? ` Note: ${note}` : ""}${q.tail}`);
      await this.command(["ask", d.id, "--text", text]);
      if (note) s.input.set_value("");
    }, cx);
  }

  // What the agent hears when you change a status (user, 2026-12-08): to start its task (todo to doing), that you
  // finished or dropped it, or did the one it filed for you. Other moves are yours to make quietly.
  statusMessage(d, status, note) {
    const tail = note ? ` Note: ${note}` : "";
    // Start it (user, 2026-12-08: "if I move an agent's task from todo to doing it should tell the agent to start"). A quiet
    // one it hasn't picked up yet is told too: the message carries it, and --told keeps the inbox from repeating it.
    if (d.owner === "agent" && d.status === "todo" && status === "doing")
      return `Start task "${d.title}" (id: ${d.id}) now. It's on your Tasklist (task.js show ${d.id}); set its status as you go.${tail}`;
    // A task given quietly that the agent hasn't picked up yet: it never heard of it, so there's nothing to tell it
    // (user, 2026-12-08: dropping one sent "stop work on it" for work it never had).
    if (d.seen === false) return null;
    if (d.owner === "agent" && status === "done") return `Task "${d.title}" (id: ${d.id}) was marked done by the person.${tail}`;
    if (d.owner === "agent" && status === "dropped") return `Task "${d.title}" (id: ${d.id}) was dropped by the person: stop work on it.${tail}`;
    if (d.owner === "you" && d.by === "agent" && status === "done") return `Task "${d.title}" (id: ${d.id}) is done (the person did it).${tail}`;
    return null;
  }

  // The composer's text rides along as the status note, then clears (user, 2026-12-08).
  setStatus(d, status, cx) {
    const s = this.drafts.get(d.id), note = s?.input.value().trim() ?? "";
    const message = d.agent && live(d.agent.terminal) ? this.statusMessage(d, status, note) : null;
    this.perform(async () => {
      await this.command(["status", d.id, status, "--by", "you", ...(note ? ["--note", note] : []), ...(message ? ["--told"] : [])]);
      if (note) s.input.set_value("");
      if (message) await this.send(d.agent.terminal, message);
    }, cx);
  }

  // Hand to another agent (sent now, or quietly until its next prompt), or take it yourself.
  hand(d, to, now, cx) {
    this.perform(async () => {
      await this.command(["assign", d.id, "--to", to, ...(to !== "you" && !now ? ["--quiet"] : [])]);
      this.handOpen = null;
      if (to !== "you" && now) await this.send(to, `Task handed to you (id: ${d.id}): "${d.title}". It's on your Tasklist (task.js show ${d.id}); finish what you're on first unless it says otherwise.`);
    }, cx);
  }

  // Answer or ask a linked decision from the task, exactly as the Decisions dialog's act() does (user, 2026-12-08): only
  // while its agent is live; tell it first, then record, so a message that never arrived isn't on the decision. The
  // composer's text is the note (one line), cleared after.
  decisionAct(d, x, kind, option, cx) {
    const s = this.drafts.get(d.id), note = joined(s?.input.value().trim() ?? "");
    if (!s || !live(x.terminal) || (kind === "ask" && !note)) return;
    this.perform(async () => {
      await this.send(x.terminal, kind === "ask" ? `About decision "${x.title}" (id: ${x.id}), not decided yet: ${note}`
        : `Decision on "${x.title}" (id: ${x.id}): ${option.toUpperCase()}.${note ? ` Note: ${note}` : ""}`);
      await this.decide(kind === "ask" ? ["note", "--terminal", x.terminal, "--id", x.id, "--text", note]
        : ["resolve", x.id, "--terminal", x.terminal, "--outcome", "answered", "--option", option, ...(note ? ["--note", note] : [])]);
      s.input.set_value("");
    }, cx);
  }

  // Over to the Decisions dialog on one decision (user, 2026-12-08: "click from the decision to the task, and backwards"):
  // it picks up shared "veroboard.decisionFocus" when it opens, sized as the menu's openDecision() opens it.
  openInDecisions(key) {
    setShared("veroboard.decisionFocus", key);
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
    openOverlay({ mod: "veroboard-decisions", kind: "dialog",
      width: 0.75, height: 0.75 });
  }

  remove(d, cx) { this.perform(async () => { await this.command(["remove", d.id]); }, cx); }
  // Out of Open once you've seen it's done (user, 2026-12-08); --undo brings it back.
  archive(list, undo, cx) { this.perform(async () => { for (const d of list) await this.command(["archive", d.id, ...(undo ? ["--undo"] : [])]); }, cx); }

  // `to`: who it's for, preset by a group's + ("me" or an agent's terminal); what you typed stays.
  openForm(cx, to = "me") {
    if (!this.titleInput) return;
    this.form = { for: to };
    this.handOpen = null;
    this.actionError = null;
    this.titleInput.focus();
    cx.notify();
  }

  // Add the task, select it and close the form; Send now then tells the agent (user, 2026-12-08).
  submitForm(mode, cx) {
    const title = this.titleInput.value().trim(), notes = this.notesInput.value().trim(), to = this.form?.for;
    if (!title || !to) return;
    this.perform(async () => {
      const out = await this.command(["add", "--by", "you", "--title", title, ...(notes ? ["--notes", notes] : []),
        ...(to !== "me" ? ["--terminal", to, ...(mode === "quiet" ? ["--quiet"] : [])] : [])]);
      const id = out.match(/^(?:added|updated) (\S+)/m)?.[1];
      this.titleInput.set_value("");
      this.notesInput.set_value("");
      this.form = null;
      this.view = "open";
      if (id) this.selected = id;
      if (to !== "me" && mode === "send" && id) await this.send(to, `New task from you (id: ${id}): "${title}"`
        + (notes ? `. Notes: ${oneLine(notes).slice(0, 400)}` : "") + `. It's on your Tasklist; finish what you're on first unless this says otherwise.`);
    }, cx);
  }

  diffViewer(id, hunks, t) {
    return v_flex().id(id).w_full().min_w(0).flex_none().py(8).rounded(6).bg(t.well).overflow_hidden()
      .children(hunks.flatMap((hunk, h) => [
        div().id(`${id}-hunk-${h}`).px(12).py(8).text_size(11).font_family("JetBrains Mono").text_color(t.dim)
          .child([hunk.file, hunk.oldStart != null ? `@@ −${hunk.oldStart} +${hunk.newStart} @@` : hunk.file ? "" : "⋯"].filter(Boolean).join("  ")),
        ...hunk.lines.map((line, i) => {
          const color = line.type === "add" ? t.done : line.type === "del" ? t.blocked : t.dim;
          const gutter = (side, value) => div().id(`${id}-${h}-${i}-${side}`).w(32).flex_none().text_right()
            .text_color(color).child(value === undefined ? "" : String(value));

          return h_flex().id(`${id}-${h}-${i}`).w_full().min_w(0).flex_none().items_start().gap(8).px(8)
            .font_family("JetBrains Mono").text_size(12).line_height("19px")
            .when(line.type !== "ctx", el => el.bg(alpha(color, "1f")))
            .child(gutter("old", line.old)).child(gutter("new", line.new))
            .child(div().w(12).flex_none().text_color(color).child(line.type === "add" ? "+" : line.type === "del" ? "−" : " "))
            .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(line.text || " "));
        }),
      ]));
  }

  // Word wrap breaks early; leave slack for native glyph metrics. Code shows whole; the chat scrolls.
  editorHeight(text, s, padding = 32) {
    const columns = Math.max(1, Math.floor((s.width - 20 - padding - (s.editorLineNumbers ? 40 : 0)) / 7.2 * 0.85));
    const lines = text.split(/\r\n|[\r\n\u2028\u2029]/).reduce((n, line) => n + Math.max(1, Math.ceil(line.length / columns)), 0);

    return Math.max(19, lines * 19 + 10);
  }

  markdown(d, source, text, id, t) {
    const parts = markdownParts(text);
    const nodes = parts.map((part, i) => {
      const partId = parts.length === 1 ? id : `${id}-${i}`;
      if (part.kind === "text") return prose(part.text, partId, t);
      if (part.kind === "diff") return this.diffViewer(`${partId}-diff`, part.hunks, t);
      const key = blockKey(d, source, i), s = this.blocks.get(key);
      // Not made yet (a reload is on its way): show the text as plain markdown meanwhile.
      if (!s) return prose("```" + (part.language || "") + "\n" + part.text + "\n```", `${partId}-pending`, t);
      // A ```markdown block is text to post, not code: rendered, nested like a blockquote, Copy gives the raw text.
      if (editorLanguage(part.language) === "md") return v_flex().id(`mdwrap-${key}`).w_full().min_w(0).flex_none().gap(4)
        .child(h_flex().w_full().justify_end().items_center().gap(8)
          .child(div().text_color(t.dim).text_size(10.5).child("markdown"))
          .child(button(`copy-code-${key}`, s.copyError ? "Copy failed" : s.copiedUntil > Date.now() ? "Copied" : "Copy",
            t, cx => this.copyText(part.text, s, cx), s.copying, false, "Copy this markdown, exactly as written, to the clipboard.", true)))
        .child(v_flex().id(`md-${key}`).w_full().min_w(0).flex_none().pl(14).pr(12).py(10)
          .rounded_r(6).bg(mix(t.well, t.canvas ?? "#000000", 0.35)).border_l(3).border_color(alpha(t.muted, "66"))
          .child(prose(part.text, `${partId}-md`, t)));

      return v_flex().id(`code-${key}`).w_full().min_w(0).flex_none().px(10).pt(4).pb(8).gap(0).rounded(6).bg(t.well)
        .on_size_change((size, cx) => { if (size.width > 0 && s.width !== size.width) { s.width = size.width; cx.notify(); } })
        .child(h_flex().w_full().h(24).justify_end().items_center().gap(8)
          .child(div().text_color(t.dim).text_size(10.5).child(part.language || "text"))
          .child(button(`copy-code-${key}`, s.copyError ? "Copy failed" : s.copiedUntil > Date.now() ? "Copied" : "Copy",
            t, cx => this.copyText(part.text, s, cx), s.copying, false, `Copy this ${part.language || "text"} block to the clipboard.`, true)))
        .child(Editor.new(s.editor).w_full().h(this.editorHeight(part.text, s, 20))
          .line_height("19px").text_color(t.foreground).bg(t.well));
    });

    return nodes.length === 1 ? nodes[0] : v_flex().w_full().min_w(0).flex_none().gap(12).children(nodes);
  }

  // A text's `---` sections stack with a thin line between them.
  sections(d, prefix, text, id, t) {
    const parts = ruleSections(text);
    const nodes = parts.map((s, c) => this.markdown(d, `${prefix}:${c}`, s, `${id}${parts.length > 1 ? `-${c}` : ""}`, t));
    return nodes.length === 1 ? nodes[0] : v_flex().w_full().min_w(0).flex_none().gap(12)
      .children(nodes.flatMap((node, c) => c ? [div().h(1).w_full().flex_none().bg(t.edge), node] : [node]));
  }

  // One line of text cut with "…" (full text on hover), plus an invisible unwrapped copy that measures how wide it wants to
  // be; cut(id) says whether the visible one is narrower.
  fitText(id, text, box, look) {
    const fit = (this.fits ??= {})[id] ??= {};
    const measure = (k) => (size, cx) => { if (size.width > 0 && Math.abs((fit[k] ?? 0) - size.width) > 0.5) { fit[k] = size.width; cx.notify(); } };
    return box(div().id(id).relative().overflow_hidden())
      .child(look(div().id(`${id}-shown`).truncate().tooltip(text)).on_size_change(measure("shown")).child(text))
      .child(look(div().id(`${id}-natural`).absolute().top(0).left(0).whitespace_nowrap().opacity(0)).on_size_change(measure("natural")).child(text));
  }
  cut(id) { const f = this.fits?.[id]; return Boolean(f?.natural && f?.shown && f.natural > f.shown + 1); }

  // A chat bubble with Decisions' real header band: who and what on the left, when dim beside it. Yours on the right,
  // tinted with the accent; the notes span the whole width.
  bubble(d, { you, who, what, at, body, wide = false }, t) {
    const bg = you ? alpha(t.accent, "26") : t.card, edge = you ? alpha(t.accent, "55") : t.edge;
    const header = h_flex().h(36).flex_none().w_full().min_w(0).px(12).gap(8).items_center()
      .bg(you ? alpha(t.accent, "1a") : t.strip).border_b(1).border_color(edge)
      .child(div().flex_none().text_size(12).font_semibold().text_color(you ? t.accent : t.foreground).child(who))
      .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${what}${what ? " · " : ""}${ago(Date.now() - at)} ago`));

    return h_flex().w_full().flex_none().min_w(0).when(you && !wide, el => el.justify_end())
      .child(v_flex().w(wide ? "100%" : "85%").max_w(wide ? "100%" : "85%").min_w(0).flex_none().rounded(8).overflow_hidden()
        .bg(bg).border(1).border_color(edge)
        .child(header)
        .child(v_flex().w_full().min_w(0).flex_none().p(12).gap(12).child(body)));
  }

  // One thread entry: a question or reply as a bubble; a status move or handoff as one centered muted line
  // (`<who> moved it to doing · 5m ago`), with any note under it as a quiet message (user, 2026-12-08).
  entry(d, e, name, t) {
    const i = d.thread.indexOf(e), you = e.from === "you", who = you ? "You" : name ?? "The agent";
    if (bubbly(e)) return this.bubble(d, { you, who, what: e.kind === "ask" ? "asked" : e.kind === "reply" ? "replied" : "note",
      at: e.at, body: this.sections(d, String(i), e.text, `message-${d.id}-${e.at}-${i}`, t) }, t);
    const handed = e.kind === "handoff" && e.text.match(/^Handed it to (.+)$/);
    const what = e.kind === "status" ? `moved it to ${e.status ?? "?"}` : handed ? `handed it to ${nameOf(handed[1])}`
      : e.text ? e.text[0].toLowerCase() + e.text.slice(1) : "handed it over";
    const line = h_flex().id(`line-${d.id}-${i}`).w_full().flex_none().justify_center()
      .child(div().max_w("85%").min_w(0).text_center().whitespace_normal().text_size(11).text_color(t.muted)
        .child(`${who} ${what} · ${ago(Date.now() - e.at)} ago`));
    // What a status change says (its --line, or your note) is its own quiet message under the line, on its writer's side
    // like a bubble, but headerless and dimmer, so it doesn't read as a real message (user, 2026-12-08).
    const note = e.kind === "status" ? e.text?.trim() : "";
    if (!note) return line;
    return v_flex().w_full().flex_none().min_w(0).gap(6)
      .child(line)
      .child(h_flex().w_full().flex_none().min_w(0).when(you, el => el.justify_end())
        .child(div().id(`line-note-${d.id}-${i}`).max_w("85%").min_w(0).flex_none().px(12).py(7).rounded(8)
          .bg(alpha(you ? t.accent : t.foreground, "0a")).border(1).border_color(alpha(you ? t.accent : t.foreground, "1a"))
          .whitespace_normal().text_size(12).text_color(t.muted).child(note)));
  }

  // An open decision linked to the task, as a card in its chat (user, 2026-12-08): Decisions' proposal bubble with a pink
  // edge. Header: Decision · agent · age, and Open in Decisions; then the title, its context, the body as the dialog
  // renders it, and its own thread compactly (asks and replies as bubbles, an update as one line).
  decisionCard(x, t) {
    const key = decisionKey(x), host = decisionHost(x), name = nameOf(x.terminal), c = t.blocked, edge = alpha(c, "66");
    const header = h_flex().h(36).flex_none().w_full().min_w(0).px(12).gap(8).items_center().bg(alpha(c, "14")).border_b(1).border_color(edge)
      .child(div().flex_none().text_size(12).font_semibold().text_color(c).child("Decision"))
      .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${name} · ${ago(Date.now() - x.at)} ago`))
      .child(div().flex_1())
      .child(button(`open-decision-${key}`, "Open in Decisions", t, () => this.openInDecisions(key), false, false,
        "Open this decision in the Decisions dialog.", true));
    const thread = [...x.thread].sort((a, b) => a.at - b.at).flatMap(e => {
      const i = x.thread.indexOf(e), you = e.from === "you";
      if (e.kind === "update") return [div().flex_none().w_full().text_center().text_size(11).text_color(t.muted)
        .child(`${name} updated the proposal · ${ago(Date.now() - e.at)} ago`)];
      if (e.kind !== "ask" && e.kind !== "reply") return [];
      return [this.bubble(host, { you, who: you ? "You" : name, what: you ? "asked" : "replied", at: e.at,
        body: this.sections(host, String(i), e.text, `decision-msg-${key}-${e.at}-${i}`, t) }, t)];
    });

    return v_flex().id(`decision-card-${key}`).w_full().min_w(0).flex_none().rounded(8).overflow_hidden().bg(t.card).border(1).border_color(edge)
      .child(header)
      .child(v_flex().w_full().min_w(0).flex_none().p(12).gap(12)
        .child(div().w_full().min_w(0).flex_none().whitespace_normal().text_size(13).font_semibold().text_color(t.foreground).child(x.title))
        .when(Boolean(x.context), el => el.child(div().w_full().min_w(0).flex_none().whitespace_normal().text_size(12).text_color(t.muted).child(x.context)))
        .child(this.sections(host, "body", x.body, `decision-body-${key}`, t))
        .when(thread.length > 0, el => el.child(div().h(1).w_full().flex_none().bg(t.edge))
          .child(v_flex().w_full().min_w(0).flex_none().gap(10).children(thread)))
        .when(x.waiting === "agent", el => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(`Waiting on ${name}…`))));
  }

  // A closed linked decision: one centered line in the task's chat, at the time it closed (user, 2026-12-08). A click opens
  // it in Decisions' archive.
  closedLine(x, t) {
    const key = decisionKey(x), o = x.outcome, answered = o.kind === "answered";
    const tail = o.kind === "dismissed" ? "you dismissed it" : `${nameOf(x.terminal)} withdrew it`;
    return h_flex().w_full().flex_none().justify_center()
      .child(h_flex().id(`decision-line-${key}`).max_w("85%").min_w(0).px(8).py(2).gap(4).items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(t.muted).hover(s => s.bg(alpha(t.accent, "14")).text_color(t.foreground))
        .tooltip("Open it in Decisions' archive").on_click((_e, cx) => { cx.stop_propagation(); this.openInDecisions(key); })
        .child(div().flex_none().child("Decision:"))
        .child(div().min_w(0).truncate().child(x.title))
        .when(answered, el => el.child(div().flex_none().child("→")).child(div().flex_none().text_color(t.done).child(o.option ?? ""))
          .child(div().flex_none().child(`· ${ago(Date.now() - o.at)} ago`)))
        .when(!answered, el => el.child(div().flex_none().child(`· ${tail}`))));
  }

  // A row in the left list: status dot, label and title; under them where it stands, and small marks for what's new.
  row(d, group, t) {
    const active = this.selected === d.id && !this.form, last = lastOf(d);
    const filedBy = group === "you" && d.by === "agent" && d.agent ? nameOf(d.agent.terminal) : null;
    return h_flex().id(`row-${d.id}`).w_full().min_w(0).flex_none().px(10).py(7).gap(9).items_start().rounded(6).cursor_pointer()
      .when(active, el => el.bg(alpha(t.accent, "26")))
      .when(!active, el => el.hover(s => s.bg(alpha(t.accent, "14"))))
      .on_click((_e, cx) => this.select(d, cx))
      .child(div().size(7).mt(5).flex_none().rounded(4).bg(statusColor(t, d.status)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().w_full().min_w(0).gap(6).items_center()
          .child(div().flex_none().max_w(110).truncate().text_size(11).text_color(active ? t.accent : t.muted)
            .when(ticket(d.short), el => el.font_family("JetBrains Mono")).child(d.short))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(isOpen(d) ? t.foreground : t.muted).when(active, el => el.font_semibold()).child(d.title)))
        .child(h_flex().w_full().min_w(0).gap(6).items_center().text_size(11)
          .when(Boolean(filedBy), el => el.child(div().flex_none().max_w(90).truncate().text_color(t.dim).child(filedBy)))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(d.line || STATUS_LABEL[d.status]))
          // Finished by the agent, not archived yet: say so, in its status color.
          .when(!isOpen(d) && !d.archived, el => el.child(pill(t, `${STATUS_LABEL[d.status].toLowerCase()} ✓`, statusColor(t, d.status)).h(16).px(6).text_size(10)))
          // Given quietly and not picked up yet (user, 2026-12-08).
          .when(d.seen === false && isOpen(d), el => el.child(pill(t, "queued", t.muted).h(16).px(6).text_size(10)))
          .when(isOpen(d) && asked(d), el => el.child(div().flex_none().text_size(10.5).text_color(t.blocked).child("asked")))
          // A linked decision waiting on your answer (user, 2026-12-08): Decisions' pink ?.
          .when(this.linked(d).some(x => x.waiting === "you"), el => el.child(div().id(`decision-mark-${d.id}`).flex_none()
            .tooltip("A decision waits on your answer").child(svg("mods/veroboard/question.svg").size(10).text_color(t.blocked))))
          .when(replied(d), el => el.child(div().id(`replied-${d.id}`).size(7).flex_none().rounded(4).bg(t.accent)
            .tooltip(`${last.from === "agent" && d.agent ? nameOf(d.agent.terminal) : "The agent"} replied ${ago(Date.now() - last.at)} ago`)))));
  }

  list(t) {
    const entries = this.listEntries();
    return v_flex().id("task-list").w(300).h_full().flex_none().min_h(0).bg(t.head).border_r(1).border_color(alpha(t.accent, "26"))
      .px(6).py(8).gap(2).overflow_y_scrollbar().track_scroll(this.listScroll)
      .children(entries.map((e, i) => e.kind === "row" ? this.row(e.d, e.group, t)
        : h_flex().id(`group-${e.g.key}`).w_full().min_w(0).flex_none().h(26).px(10).gap(6).items_center()
          // Agents with nothing on: a tight roster, not spaced like groups with rows.
          .when(i > 0, el => el.mt(e.g.idle && entries[i - 1]?.g?.idle ? 0 : 8))
          .text_size(10.5).font_semibold().text_color(e.g.key === "you" ? t.accent : e.g.idle ? t.dim : t.muted)
          .child(div().min_w(0).truncate().child(e.g.title))
          .when(Boolean(e.g.terminal), el => el.child(pill(t, e.g.terminal).h(16).px(6).text_size(10).font_family("JetBrains Mono")))
          .child(div().flex_1())
          .when(e.g.tasks.length > 0, el => el.child(div().flex_none().text_color(t.dim).font_normal().child(String(e.g.tasks.length))))
          // + : the new-task form, already set for this agent (or for you) (user, 2026-12-08).
          .when(e.g.key === "you" || Boolean(e.g.terminal), el => el.child(h_flex().id(`new-${e.g.key}`).size(20).flex_none().items_center().justify_center()
            .rounded(5).cursor_pointer().text_size(14).font_normal().text_color(t.muted).border(1).border_color("#00000000")
            .hover(st => st.bg(alpha(t.accent, "1a")).border_color(alpha(t.accent, "55")).text_color(t.foreground))
            .tooltip(e.g.key === "you" ? "New task for you" : `New task for ${e.g.title}`)
            .on_click((_e, cx) => { cx.stop_propagation(); this.openForm(cx, e.g.key === "you" ? "me" : e.g.terminal); })
            .child("+")))))
      // Archive every finished one at once, after you've looked them over.
      .when(this.view === "open" && this.finished().length > 1, el => el.child(h_flex().w_full().flex_none().mt(10).px(4)
        .child(button("archive-finished", `Archive ${this.finished().length} done`, t, cx => this.archive(this.finished(), false, cx), this.busy, false,
          "Move every done or dropped task out of Open, into the archive.", true))));
  }

  // The inline Hand to… list (user, 2026-12-08: inside the detail, not a popup): each live agent with Send now and Quietly,
  // then Me.
  handPanel(d, t) {
    const others = agents().filter(a => live(a.address) && !(d.owner === "agent" && d.agent?.terminal === a.address));
    const row = (id, label, terminal, actions) => h_flex().id(id).w_full().min_w(0).flex_none().h(34).px(10).gap(8).items_center().rounded(6)
      .hover(s => s.bg(alpha(t.accent, "14")))
      .child(div().min_w(0).truncate().text_size(12).text_color(t.foreground).child(label))
      .when(Boolean(terminal), el => el.child(pill(t, terminal ?? "").font_family("JetBrains Mono")))
      .child(div().flex_1()).children(actions);
    return v_flex().id(`hand-${d.id}`).flex_none().max_h(240).min_w(0).px(10).py(8).gap(2).bg(t.card).border_b(1).border_color(t.edge)
      .overflow_y_scrollbar()
      .child(div().px(10).pb(4).text_size(10.5).font_semibold().text_color(t.muted).child("Hand to"))
      .children(others.map(a => row(`hand-${d.id}-${a.address}`, a.tab_name || a.address, a.address, [
        button(`hand-${d.id}-${a.address}-now`, "Send now", t, cx => this.hand(d, a.address, true, cx), this.busy, false,
          `Give it to ${a.tab_name || a.address} and tell it now; it finishes what it's on first.`, true),
        button(`hand-${d.id}-${a.address}-quiet`, "Quietly", t, cx => this.hand(d, a.address, false, cx), this.busy, false,
          `Give it to ${a.tab_name || a.address} without interrupting: it sees it with its next prompt.`, true),
      ])))
      .when(!others.length, el => el.child(div().px(10).py(6).text_color(t.muted).child("No other live agents.")))
      .child(row(`hand-${d.id}-me`, "Me", null, [button(`hand-${d.id}-me-take`, "Take it", t, cx => this.hand(d, "you", false, cx),
        this.busy || d.owner === "you", false, d.owner === "you" ? "It's already yours." : "Make it your task. The agent isn't told.", true)]));
  }

  detail(d, t) {
    const open = isOpen(d), s = this.drafts.get(d.id), term = d.agent?.terminal, a = term ? agents().find(x => x.address === term) : null;
    const name = term ? nameOf(term) : null, gone = !term || !live(term), key = d.id;
    const top = v_flex().flex_none().bg(t.bar).border_b(1).border_color(t.edge).child(h_flex().h(44).px(16).gap(12).items_center()
      // Always one row: the title cut to fit, its label and status beside it; ⌄ opens the full title when it's cut.
      .child(h_flex().id(`head-${key}`).flex_1().min_w(0).gap(8).items_center()
        .child(this.fitText(`head-title-${key}`, d.title, el => el.flex_shrink(1).min_w(0),
          el => el.text_size(14).font_semibold().text_color(t.foreground)))
        .when(this.headOpen?.[key] || this.cut(`head-title-${key}`), el => el.child(h_flex().id(`head-more-${key}`).size(22).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
          .text_size(12).text_color(t.muted).hover(st => st.bg(alpha(t.accent, "1a")).text_color(t.foreground))
          .tooltip(this.headOpen?.[key] ? "Hide the full title" : "Show the full title")
          .on_click((_e, cx) => { this.headOpen = { ...this.headOpen, [key]: !this.headOpen?.[key] }; cx.notify(); })
          .child(this.headOpen?.[key] ? "⌃" : "⌄")))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).when(ticket(d.short), el => el.font_family("JetBrains Mono")).child(d.short))
        .child(pill(t, STATUS_LABEL[d.status], statusColor(t, d.status))))
      .when(Boolean(term), el => el.child(h_flex().flex_none().gap(6).items_center()
        .child(div().max_w(160).truncate().text_size(12).text_color(t.muted).child(name))
        .child(pill(t, term).font_family("JetBrains Mono"))
        .when(Boolean(a?.space_name), el => el.child(pill(t, a.space_name)))
        .child(div().w(1).h(16).mx(4).flex_none().bg(t.edge))
        .child(button(`focus-${key}`, "Go to agent", t, () => run("agent.focus", { terminal: term }), gone, false,
          gone ? `${name} has exited.` : `Switch to ${name}'s terminal (${term}).`)))))
      .when(Boolean(this.headOpen?.[key]), el => el.child(v_flex().px(16).pb(12)
        .child(TextView.markdown(`title-${key}`, d.title).selectable(true).text_size(14).font_semibold())));
    // The status row (user, 2026-12-08): the current one selected; a click moves it, with the composer's text as its note.
    const tip = (status) => {
      const m = d.agent && !gone ? this.statusMessage(d, status, "") : null;
      return `Move it to ${STATUS_LABEL[status].toLowerCase()}${m ? status === "doing" ? `, and tell ${name} to start it` : `, and tell ${name}` : ""}.${open && d.agent ? " What you typed below goes along as a note." : ""}`;
    };
    const statuses = h_flex().flex_none().min_w(0).px(16).py(8).gap(8).items_center().bg(t.strip).border_b(1).border_color(t.edge)
      .child(segmented(`status-${key}`, ["todo", "doing", "waiting", "done", "dropped"].map(v => ({ value: v,
        label: v === "dropped" ? "Drop" : STATUS_LABEL[v], color: statusColor(t, v), tip: tip(v) })),
        d.status, (status, cx) => this.setStatus(d, status, cx), t))
      .child(div().flex_1())
      .when(Boolean(this.busy), el => el.child(div().text_size(11.5).text_color(t.muted).child("Saving…")))
      .when(open, el => el.child(button(`hand-toggle-${key}`, this.handOpen === key ? "Close" : "Hand to…", t,
        cx => { this.handOpen = this.handOpen === key ? null : key; cx.notify(); }, false, false,
        "Give this task to another agent, or take it yourself.")))
      .when(!open && !d.archived, el => el.child(button(`archive-${key}`, "Archive", t, cx => this.archive([d], false, cx), this.busy, true,
        "You've seen it's done: move it out of Open, into the archive.")))
      .when(Boolean(d.archived), el => el.child(button(`unarchive-${key}`, "Back to Open", t, cx => this.archive([d], true, cx), this.busy, false,
        "Put it back in Open, still done.")))
      .when(!open, el => el.child(button(`remove-${key}`, "Remove", t, cx => this.remove(d, cx), this.busy, false, "Delete this task for good.")));
    // The thread and the closed linked decisions, in time order; the open ones as cards after them (user, 2026-12-08).
    const notes = d.notes.trim(), linked = this.linked(d), decision = linked[0];
    const entries = [...d.thread.map(e => ({ at: e.at, draw: () => this.entry(d, e, name, t) })),
      ...this.closedLinked(d).map(x => ({ at: x.outcome.at, draw: () => this.closedLine(x, t) }))].sort((a, b) => a.at - b.at);
    const messages = v_flex().id("task-messages").flex_1().min_h(0).min_w(0).w_full().px(16).py(16).gap(16).bg(t.list)
      .on_size_change((size, cx) => { if (size.height > 0 && this.messagesHeight !== size.height) { this.messagesHeight = size.height; cx.notify(); } })
      .overflow_y_scrollbar().track_scroll(this.scroll)
      .when(Boolean(notes), el => el.child(this.bubble(d, { you: d.by === "you", who: "Notes",
        what: d.by === "you" ? "You" : name ?? "Agent", at: d.at, wide: true, body: this.sections(d, "notes", d.notes, `notes-${key}`, t) }, t)))
      .children(entries.map(e => e.draw()))
      .children(linked.map(x => this.decisionCard(x, t)))
      .when(!notes && !entries.length && !linked.length, el => el.child(div().flex_none().w_full().text_center().text_size(11.5).text_color(t.muted)
        .child(d.agent ? `No notes or messages yet.${d.line ? ` ${name}: ${d.line}` : ""}` : "Your own task: no agent on it.")))
      .when(this.waiting(d), el => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(`Waiting on ${name}…`)))
      .child(div().h(1).flex_none());
    const error = this.actionError ? div().flex_none().px(16).py(6).min_w(0).truncate().text_size(11.5).text_color(t.ansi1 ?? t.blocked)
      .bg(t.strip).child(this.actionError) : null;
    // No composer for your own task (no agent to talk to) or a closed one (user, 2026-12-08). A gone agent keeps the box:
    // its text can still be a status note. An open linked decision always brings it, with Decisions' bar: one button per
    // option, then Where are we? (the task's) and Ask (the decision's) (user, 2026-12-08).
    const dname = decision ? nameOf(decision.terminal) : null, dgone = decision ? !live(decision.terminal) : false;
    const composer = s && ((open && d.agent) || decision) ? v_flex().id(`composer-${key}`).flex_none().min_w(0).px(16).py(12).gap(8).bg(t.strip)
      .border_t(1).border_color(t.edge).track_focus(this.focus)
      .child(Textarea.new(s.input).h(56).w_full().px(12).py(8).rounded(6).bg(t.well).border(1).border_color(alpha(t.accent, "55"))
        .text_size(12.5).text_color(t.foreground).disabled(Boolean(this.busy)))
      .child(h_flex().gap(8).items_center()
        .when(Boolean(decision), el => el.children((decision.options ?? []).map((label, i) => button(`${key}-option-${i}`, label, t,
          cx => this.decisionAct(d, decision, "answer", label, cx), this.busy || dgone, i === 0,
          dgone ? `${dname} has exited.` : `Answer “${label}”: ${dname} gets it as a message, with anything you typed above as a note.`))))
        .when(decision ? dgone : gone, el => el.child(div().text_size(11.5).text_color(t.muted).child("agent gone")))
        .child(div().flex_1())
        .when(Boolean(this.busy), el => el.child(div().text_size(11.5).text_color(t.muted).child("Sending…")))
        // The one-click asks: the default first, then the agent's suggestions (task.js --suggest); not beside an open
        // decision's options, where the bar is about answering it.
        .when(Boolean(d.agent), el => el.children(this.quickAsks(d).filter(q => !decision || !q.suggested).map((q, i) =>
          button(`quick-${key}-${i}`, q.label, t, cx => this.quickAsk(d, q, cx), this.busy || gone || !open, false,
            gone ? `${name} has exited.` : q.tip(name)))))
        .when(Boolean(decision), el => el.child(button(`ask-${key}`, "Ask", t, cx => this.decisionAct(d, decision, "ask", null, cx),
          this.busy || dgone || !s.input.value().trim(), false,
          dgone ? `${dname} has exited.` : `Send what you typed to ${dname} as a question about the decision, without deciding. It stays open. (⌘Enter)`)))
        .when(!decision, el => el.child(button(`ask-${key}`, "Ask", t, cx => this.ask(d, cx), this.busy || gone || !s.input.value().trim(), true,
          gone ? `${name} has exited.` : `Send what you typed to ${name} as a question about this task. (⌘Enter)`)))) : null;

    return v_flex().h_full().flex_1().min_h(0).min_w(0).child(top).child(statuses)
      .when(open && this.handOpen === key, el => el.child(this.handPanel(d, t)))
      .child(messages).when(Boolean(error), el => el.child(error)).when(Boolean(composer), el => el.child(composer));
  }

  // + Task (user, 2026-12-08): a title, notes, and who it's for: you, or a live agent (sent now, or quietly).
  formView(t) {
    const to = this.form.for, title = this.titleInput.value().trim();
    const label = text => div().flex_none().text_size(11).font_semibold().text_color(t.muted).child(text);
    const chip = (value, text, terminal) => {
      const active = to === value;
      return h_flex().id(`for-${value}`).h(28).px(10).gap(6).flex_none().items_center().rounded(6).cursor_pointer().border(1)
        .border_color(active ? alpha(t.accent, "55") : t.edge).bg(active ? alpha(t.accent, "26") : t.raised)
        .when(!active, el => el.hover(s => s.bg(alpha(t.accent, "14"))))
        .on_click((_e, cx) => { this.form.for = value; cx.notify(); })
        .child(div().text_size(12).text_color(active ? t.accent : t.foreground).child(text))
        .when(Boolean(terminal), el => el.child(div().text_size(10.5).font_family("JetBrains Mono").text_color(t.dim).child(terminal)));
    };
    const name = to !== "me" ? nameOf(to) : null;

    return v_flex().id("task-form").h_full().flex_1().min_h(0).min_w(0).bg(t.list)
      .child(h_flex().h(44).flex_none().px(16).items_center().bg(t.bar).border_b(1).border_color(t.edge)
        .child(div().text_size(14).font_semibold().child("New task")))
      .child(v_flex().id("task-form-body").flex_1().min_h(0).px(16).py(16).gap(8).overflow_y_scrollbar()
        .child(label("Title"))
        .child(Input.new(this.titleInput).h(32).w_full().px(10).rounded(6).bg(t.well).border(1).border_color(alpha(t.accent, "55"))
          .text_size(13).text_color(t.foreground))
        .child(label("Notes").mt(8))
        .child(Textarea.new(this.notesInput).h(140).w_full().px(12).py(8).rounded(6).bg(t.well).border(1).border_color(t.edge)
          .text_size(12.5).text_color(t.foreground))
        .child(label("For").mt(8))
        .child(h_flex().w_full().flex_wrap().gap(6)
          .child(chip("me", "Me"))
          .children(agents().filter(a => live(a.address)).map(a => chip(a.address, a.tab_name || a.address, a.address)))))
      .child(v_flex().flex_none().px(16).py(12).gap(8).bg(t.strip).border_t(1).border_color(t.edge)
        .when(Boolean(this.actionError), el => el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.ansi1 ?? t.blocked).child(this.actionError)))
        .child(h_flex().gap(8).items_center()
          .child(button("form-cancel", "Cancel", t, cx => { this.form = null; this.actionError = null; cx.notify(); }, this.busy, false, "Close the form; what you typed stays for next time."))
          .child(div().flex_1())
          .when(Boolean(this.busy), el => el.child(div().text_size(11.5).text_color(t.muted).child("Adding…")))
          .when(to === "me", el => el.child(button("form-add", "Add", t, cx => this.submitForm("me", cx), this.busy || !title, true,
            "Add it to your own tasks.")))
          .when(to !== "me", el => el
            .child(button("form-quiet", "Add quietly", t, cx => this.submitForm("quiet", cx), this.busy || !title, false,
              `Give it to ${name} without interrupting: it sees it with its next prompt.`))
            .child(button("form-send", "Send now", t, cx => this.submitForm("send", cx), this.busy || !title, true,
              `Give it to ${name} and tell it now; it finishes what it's on first.`)))));
  }

  // Decisions' surfaces: the 44px header, a list band in the header's color, the chat beside it.
  render() {
    const base = theme(), body = bodyBg(base);
    const canvas = base.canvas ?? "#000000", list = mix(body, canvas, 0.3), card = mix(body, base.raised ?? body, 0.35);
    const t = { ...base, popover: body, head: headBg(base), list, card, strip: mix(card, canvas, 0.18), bar: mix(body, canvas, 0.55), well: mix(canvas, body, 0.25),
      edge: mix(card, canvas, 0.45), border: mix(body, canvas, 0.4) };
    const open = this.tasks.filter(isOpen), forYou = open.filter(d => d.owner === "you").length, archived = this.done().length;
    const items = this.items(), selected = items.find(d => d.id === this.selected);
    const head = h_flex().h(44).flex_none().px(16).gap(8).items_center().bg(t.head).border_b(1).border_color(alpha(t.accent, "55"))
      // Lit when something is waiting on you (user, 2026-12-08).
      .child(svg("mods/veroboard/icons/list-checks.svg").size(15).flex_none().text_color(forYou ? t.accent : t.muted))
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Tasklist"))
      .child(div().flex_1())
      .child(button("new-task", "+ Task", t, cx => this.openForm(cx), Boolean(this.form) || !this.titleInput, false,
        "Add a task: yours, or one for an agent."))
      .child(segmented("view", [
        { value: "open", label: "Open", count: this.tasks.length - archived, waiting: forYou > 0, color: t.accent, tip: "Tasks for you and each agent's, and finished ones you haven't archived yet." },
        { value: "done", label: "Archive", count: archived, color: t.idle ?? t.done, tip: "Tasks you archived, newest first. Kept 30 days." },
      ], this.view, (view, cx) => this.switchView(view, cx), t));
    const empty = v_flex().h_full().flex_1().items_center().justify_center().gap(8).px(16).py(80).bg(t.list)
      .child(div().text_size(14).font_semibold().child(this.view === "done" ? "Nothing archived yet." : "No open tasks."))
      .when(this.view === "open", el => el.child(div().text_color(t.muted).child("Tasks your agents track will appear here.")));

    return v_flex().id("tasks-panel").size_full().bg(t.popover).text_color(t.foreground).text_size(11.5)
      .rounded(8).border(1).border_color(alpha(t.accent, "55")).overflow_hidden()
      .child(head)
      .when(Boolean(this.error), el => el.child(div().mx(16).mt(12).px(12).py(8).rounded(6).bg(alpha(t.blocked, "1f")).border(1)
        .border_color(alpha(t.blocked, "55")).text_color(t.foreground).truncate().child(this.error)))
      .child(!items.length && !this.form ? empty
        : h_flex().flex_1().min_h(0).min_w(0)
          .child(this.list(t))
          .child(this.form && this.titleInput ? this.formView(t) : selected ? this.detail(selected, t) : empty));
  }
}
