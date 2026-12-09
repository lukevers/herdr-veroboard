// Names each tab after what's in it: a Claude Code tab after the title Claude
// sets, a Codex tab after its thread name (/rename), a terminal tab after its
// running program, or its folder at the prompt.
// Leaves a tab alone once you rename it yourself.

import { spaces, panes, shared, setShared, run, home, readTextFile } from "herdr";

// Names the new-tab menu gives agent tabs; we may replace these.
// shortcut: only Claude Code's default name, add others if more agents set titles.
const DEFAULTS = new Set(["Claude Code", "Codex"]);
const KEY = "tab-titles.set"; // tab id -> the name we gave it

function nameFor(p, codex) {
  // Claude prefixes a spinner or ✳ while working.
  if (p.app === "claude-code") return (p.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  // Codex keeps a thread's name in its session index, not the terminal title (user, 2026-12-01: a renamed t77 still
  // said "Codex"). Unnamed threads aren't listed, so they keep the program's name.
  if (p.app === "codex" && codex.get(p.terminal)) return codex.get(p.terminal);
  if (!p.program?.shell) return p.program?.name;
  if (!p.cwd) return null;
  // This computer's home (macOS: /Users/<user>), else the Linux pattern for remote machines.
  return p.cwd === home() || p.cwd === homeOf(p.cwd) ? "~" : p.cwd.split("/").filter(Boolean).pop();
}

// shortcut: assumes /home/<user> or /root homes, read $HOME if remote machines differ.
function homeOf(cwd) {
  return cwd.match(/^\/home\/[^/]+|^\/root/)?.[0];
}

// Codex thread names by terminal: the board's Codex hook records each terminal's session id (codexSession in
// ~/.config/veroboard/state/sessions/<terminal>.json); ~/.codex/session_index.jsonl appends a line per name set,
// so the last line for that id wins. Read only while a Codex pane is open.
async function codexNames(list) {
  const out = new Map();
  if (!list.length) return out;
  let index = "";
  try { index = await readTextFile(`${home()}/.codex/session_index.jsonl`); } catch { return out; }
  for (const p of list) {
    try {
      const id = JSON.parse(await readTextFile(`${home()}/.config/veroboard/state/sessions/${p.terminal}.json`)).codexSession;
      if (typeof id !== "string" || !id) continue;
      const at = index.lastIndexOf(`"id":"${id}"`);
      if (at < 0) continue;
      const line = index.slice(index.lastIndexOf("\n", at) + 1, (index.indexOf("\n", at) + 1 || index.length + 1) - 1);
      const name = JSON.parse(line).thread_name;
      if (typeof name === "string" && name.trim()) out.set(p.terminal, name.trim());
    } catch {}
  }
  return out;
}

let syncing = false;
export async function syncNames() {
  if (syncing) return; // a slow read must not stack timer runs
  syncing = true;
  try { await sync(); } finally { syncing = false; }
}

async function sync() {
  const codex = await codexNames(panes().filter(p => p.terminal && p.app === "codex"));
  const saved = shared(KEY) ?? {};
  const ours = { ...saved };
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(t => [t.id, t]));
  // One pane per tab: its agent pane if it has one, else its first terminal.
  const pick = new Map();
  for (const p of panes()) {
    if (!p.terminal) continue;
    const cur = pick.get(p.tab);
    const agent = (x) => x.app === "claude-code" || x.app === "codex" || x.app === "antigravity";
    if (!cur || (agent(p) && !agent(cur))) pick.set(p.tab, p);
  }
  for (const [id, p] of pick) {
    const tab = tabs.get(id);
    const name = nameFor(p, codex);
    if (!tab || !name || tab.name === name) continue;
    if (tab.named && !DEFAULTS.has(tab.name) && ours[tab.id] !== tab.name) continue;
    run("tab.rename", { id: tab.id, name });
    ours[tab.id] = name;
  }
  for (const id of Object.keys(ours)) if (!tabs.has(id)) delete ours[id];
  if (JSON.stringify(ours) !== JSON.stringify(saved)) setShared(KEY, ours);
}
