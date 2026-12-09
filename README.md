# Veroboard

A Kanban board for your Claude Code, Codex and Antigravity agents, as a [Herdr](https://herdr.dev) layout.

![Veroboard](veroboard/preview.png)

- **Four lanes:** Blocked, Waiting, Working, Done.
- **Patch cables** from an agent to the agents it opened.
- **Blocked says why:** a question for you, an open dialog, or who it's waiting on.
- **⌘F** filters by anything on a card. **⌘1–⌘9** pick a space.
- **Right-click** a card to pin it to Blocked or move it to Done.
- **Decisions:** an agent queues what it needs you to approve, with the exact text. You answer in one dialog (the ?
  in the top bar), and the answer goes back to the agent.
- **Tasklist:** what each agent is working on, and what it needs you to do, kept out of the chat. Ask about one task,
  hand tasks out, and agents get their open tasks back after a compaction.
- **Notifications** where you place them, over the board or the terminal, and a **bell** with the history, newest first.
- **Child agents stay in their parent's space:** an agent's new tab opens next to it, not in the space you're viewing.
- **The gear** opens settings: arrange the card and top bar, tune the Blocked rules, test a message.

## Install

Needs Herdr with its Claude Code, Codex or Antigravity integration, Node 18+, and macOS.

1. **Add the layout.** In Herdr, ask an agent: *"add herdr.dev/layouts/lukevers/veroboard"*. It copies the layout and
   its mods (the board's agent scripts come inside them) and adds the board's keys. Or, from a clone of this repo,
   run `./install.sh`, which does the same; it never overwrites your files or key bindings (`--force` moves yours aside).
2. **Switch to it** with `ctrl-shift-l`.
3. **Connect your agents.** Open the gear (top left of the board) → **Agents** → **Connect**, for Claude Code, Codex
   and/or Antigravity. It shows what it will change before it does, and saves a copy of each file first. The next time
   Codex starts, it asks you once to trust the new hooks. Antigravity picks them up when a session starts.

What Connect adds. **Disconnect** takes out these and nothing else:

| Agent | File | Entry | What it does |
|---|---|---|---|
| Claude Code | `~/.claude/settings.json` | `statusLine` | Runs `tap.js`, which records the agent's facts for its card, then runs your own status line (kept after `--`). |
| | | `subagentStatusLine` | Gives the card its sub-agent rows. If you have your own, it's kept and those rows don't show. |
| | | `PreToolUse` hook (Bash) | The [launch guard](#launch-guard): a tab it opens for another agent lands in its own space, not the one you're viewing. |
| | | `Stop`, `Notification` hooks | Ping the card: its glow, and the Blocked and Done clocks. |
| | | `SessionStart` hook | Gives each session the [decision rules](#decisions) and the [task rules](#tasklist), and after a resume or compaction its open tasks. Inside Herdr only. |
| | | `UserPromptSubmit` hook (Quiet tasks) | Hands the agent tasks you gave it [quietly](#tasklist), with its next prompt. |
| Codex | `~/.codex/hooks.json` | `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PermissionRequest`, `Stop`, `Interrupt` hooks | Run `hook.js`, which records the agent's facts for its card. |
| | | `PreToolUse` hook (Bash) | The [launch guard](#launch-guard), as for Claude Code. |
| | | `SessionStart` hook (Decision and task rules) | The [decision rules](#decisions) and [task rules](#tasklist), as for Claude Code. |
| | | `UserPromptSubmit` hook (Quiet tasks) | [Quiet tasks](#tasklist), as for Claude Code. |
| | `~/.codex/config.toml` | `hooks = true` under `[features]` | Codex runs hooks only with this on. Disconnect leaves it. |
| Antigravity | `~/.gemini/config/hooks.json` | A `veroboard` block, beside your own: `SessionStart`, `PreInvocation`, `PostToolUse`, `Stop` hooks | Run `hook.js`, which records the agent's facts for its card. |
| | | `SessionStart` hook (Decision and task rules) | The [decision rules](#decisions) and [task rules](#tasklist), as for Claude Code. |
| | | `PreInvocation` hook (Quiet tasks) | [Quiet tasks](#tasklist), on the first model call of each turn (agy has no prompt hook). |
| | | `PreToolUse` hook (`run_command`) | The [launch guard](#launch-guard), as for Claude Code. |

The board shows every agent without step 3, but only its lane, name and folder: the model, context, why it's blocked,
its sub-agents and the rest come from the connected scripts.

## Configure

Every setting below is in the gear's dialog, one section per tab. Each change saves at once to
`~/.config/veroboard/config.json` (the format: `config.example.json`). The Board, Card, Notifications and Decisions & tasks settings go
in its `"board"` section. A setting you leave out uses its default. Reset (beside a changed setting) puts it back.

### Board

**Top bar**

![The top bar](docs/settings/top-bar.png)

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Top bar | `top` | Every item shown, in the places listed below. | Drag items between left, right and Hidden. + Divider adds more. | Which items show in the top bar, and where. The gear can't be hidden. |

The items, in their default order:

| Item | ID | Default place | What it does |
|---|---|---|---|
| Settings | `gear` | Left, 1st | Opens the settings. It can be moved, but not hidden. |
| Notifications | `bell` | Left, 2nd | Lists what Herdr notified you about, newest first. The pill counts the new ones. |
| Decisions | `decisions` | Left, 3rd | The ? button: opens the [Decisions](#decisions) dialog. The pill counts the decisions waiting on you, and turns it pink. |
| Tasklist | `tasks` | Left, 4th | The ✓ button: opens the [Tasklist](#tasklist). The pill counts the open tasks for you, and finished ones you haven't archived. |
| Filter box | `filter` | Left, 5th | A search icon. Click it or press ⌘F and it opens as a box that filters the board by session name. Empty, it folds back on blur or Esc. |
| Divider | `divider` | Left, 6th | A short line that sets items apart. + Divider adds more (`divider2`, `divider3`, …). Drag an added one into Hidden to remove it. |
| Spaces | `spaces` | Left, 7th | All Spaces, then a chip for each space. Click a chip to show only that space's agents. |
| New space | `newSpace` | Left, 7th | The + button. It opens a new space. |
| Agent count | `count` | Right, 1st | How many agents are on the board, or how many match the filter. |
| Status pie | `pie` | Right, 2nd | How the agents split between Blocked, Waiting, Working and Done. |

**Patch cables**

![Patch cables in rainbow colors](docs/settings/cables-rainbow.png)
![Patch cables in grey](docs/settings/cables-grey.png)

> **Top:** Rainbow, cables through cards 5% (the default).<br>
> **Bottom:** Grey, cables through cards 30%.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Show patch cables | `cables` | On | On, Off | Draws a line from each agent to the agents it opened. |
| Cable colors | `cableColors` | Rainbow | `rainbow`, `grey` | Theme colors, or shades of grey. |
| Cables through cards | `cablesThroughCards` | 5% | 0–30% | How much the cables show through the cards. |

### Card

**Card layout**

![A card with its background rows, glowing](docs/settings/card.gif)

> The pink pulse is the **glow**: a card pulses when its agent finishes or asks you something. On the board it pulses once. Turn it off with **Glow on finish or ask**, under Look.
>
> Example "background workers" in the screenshot above, explained:<br/>
> * **Sub-agent** (Explore): an agent this one runs inside its own session. The row shows its type, its task and how long it has run.<br/>
> * **Background shell** (npm run dev): a command it left running, such as a dev server. The row shows how long it has run.<br/>
> * **Monitor** (Watch CI): something it watches until it ends. The row shows the latest event ("build passed"). 9m / 30m means it has watched for 9 minutes, out of 30.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Card layout | `card` | Every badge but Opened by, in the places listed below. | Drag badges between three lines (left and right side each) and Hidden. | What each card shows, and where. |

The badges, in their default order. The name always starts line 1.

| Badge | ID | Default place | What it shows |
|---|---|---|---|
| Time in lane | `laneTime` | Line 1, right, 1st | Working: this turn. Waiting: its oldest background work. Done: how long it has been in Done. |
| Blocked reason | `why` | Line 1, right, 2nd | Why it's in Blocked (You, Prompt, Pinned, or who it waits on) and for how long. Hover it to see the rule. |
| Agents it opened | `launched` | Line 1, right, 3rd | How many agents it opened that still run. |
| Terminal ID | `address` | Line 1, right, 4th | Its Herdr terminal ID (`t21`): what `hc` and other agents call it. |
| Decisions | `decisions` | Line 1, right, 5th | How many decisions this agent is waiting on you for. |
| Tasks | `tasks` | Line 1, right, 6th | How many open tasks it tracks in the Tasklist (its own, not the ones for you). |
| Opened by | `openedBy` | Hidden | The terminal ID of the agent that opened it, while that agent runs. Hover it to see that agent's name. Useful with patch cables off. Shown, it goes to line 1, right. |
| Folder | `folder` | Line 2, left | The last folder of where it runs. |
| Branch | `branch` | Line 2, right | Its git branch. Blue with a layers icon in a worktree. A merge or rebase in progress shows next to it. |
| Model | `model` | Line 3, left, 1st | The model, in a color of its own. |
| Effort | `effort` | Line 3, left, 2nd | The reasoning effort. |
| Context window | `window` | Line 3, left, 3rd | The context window's size (200K, 1M). When Claude Code auto-compacts sooner, it shows where first: `400K/1M`. |
| Space | `space` | Line 3, right, 1st | Its Herdr space. Not shown while the board shows one space. |
| Context bar | `context` | Line 3, right, 2nd | How full its context is, up to where it auto-compacts. The colors follow the context bar's color ramp, below. |

**Look**

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Highlight the card shown below | `activeRing` | On | On, Off | A ring and a faint wash on the agent whose terminal is on screen. |
| Glow on finish or ask | `glow` | On | On, Off | A card pulses once when its agent finishes or asks you something. |
| Grey Done cards once seen | `greyWhenSeen` | On | On, Off | A Done card turns grey after you look at it, so green means new. |
| Time in Done | `doneTimer` | On | On, Off | The lane time badge also counts time in Done. |

**Context bar**

![The context bar's color ramp, changed and reset](docs/settings/context-bar.gif)

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Color ramp | `contextRamp` | 50%, 85% | Two marks, 0–100% | Plain below the first mark, peach to red between them, fully red at the second. |

Claude Code 2.1.334 and later auto-compacts near 400K on 1M models (change it with `/autocompact`), and since 2.1.336 its percent counts toward that point. The bar shows that percent, so a full bar means the agent is about to compact, not that its 1M window is full. Claude Code doesn't report the compaction point, so the board works it out from the tokens and the percent once the agent passes 5%.

**Background work**

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Sub-agents | `card.rowKinds.task` | On | On, Off | A row under the card for each sub-agent it runs. |
| Sub-agent looks stuck after | `stuckTask` | 15 min | 5–60 min | A sub-agent running this long shows its time in pink. |
| Background shells | `card.rowKinds.shell` | On | On, Off | A row for each shell it runs in the background. |
| Shell looks stuck after | `stuckShell` | 15 min | 5–60 min | A shell it waits on, running this long, shows its time in pink. A dev server never does. |
| Monitors | `card.rowKinds.monitor` | On | On, Off | A row for each monitor it watches, with the latest event. |
| Monitor looks stuck after | `stuckMonitor` | 30 min | 5–60 min | A monitor with no new event for this long shows its time in pink. |

Hidden rows still count toward Waiting.

**Waiting**

What keeps a card in Waiting after its turn ends. Off: the card goes to Done instead.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Sub-agents | `waitTask` | On | On, Off | While a sub-agent runs. |
| Shells it waits on | `waitShell` | On | On, Off | While a shell the agent will be woken by runs (a build, tests, a CI watch). A dev server never counts. |
| Monitors | `waitMonitor` | On | On, Off | While a monitor it watches runs (CI, a deploy). |
| Helper terminals | `waitHelper` | On | On, Off | While a terminal it opened with `hc` is open. |

### Notifications

![A notification: cart-ui is done](docs/settings/notification.png)

**Pop-up notifications**

![Placement and Area, changed and reset](docs/settings/placement.gif)

Send a test (Try it) shows a test notification where you picked. The dialog closes so you can see it.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Area | `toastArea` | Board | `board`, `terminal` | Where notifications pop up: over the board at the top, or over the terminal at the bottom. |
| Placement | `toastPlace` | Top right | `top-left`, `top-center`, `top-right`, `middle-left`, `middle-center`, `middle-right`, `bottom-left`, `bottom-center`, `bottom-right` | The spot inside that area. The newest notification sits nearest the edge. The bell's list still opens under the bell. |

**Read and unread**

![The bell's list: two new notifications, two read](docs/settings/bell-list.png)

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Mark as read | `noticeRead` | On visit | `open` (On open), `visit` (On visit), `hand` (By hand) | When a notification counts as read. On open: opening the bell's list marks all it shows. On visit: clicking it, or going to its agent's terminal any other way (its card, its tab, a key). By hand: clicking it, or its ✓ in the list. |

In every mode, each row in the list has ✓ or ↺ (mark read or unread) and × (remove), and Mark all read works.

### Decisions

An agent that needs your approval (text to post, a merge, a pick between options) queues a decision instead of asking
in chat. You see the exact text it proposes and answer in the Decisions dialog: the ? in the top bar, or right-click a
card and pick the decision. The answer goes back to the agent as a message (`hc send`).

![The Decisions dialog: a proposal with SQL, your question and the agent's reply](docs/decisions.png)

> db-index-review asks to add an index in production. You asked about checkout, it replied, and **Run it** or **Not now** answers.

- **One tab per decision**, labeled with its ticket, PR or a short name. Those waiting on you come first. **Open** and
  **Archive** switch lists; the archive keeps the last 200, and you can clear all of it or remove one.
- **The thread reads like a chat.** The proposal, rendered as markdown (or **Raw**, to select and copy any part), with
  code in its language's colors. Your questions sit on the right, the agent's replies on the left. When the agent
  changes its proposal, "updated the proposal ▾" shows what changed from the version before.
- **Changes to the current text.** When the agent edits something that exists (a PR body, a ticket), it passes the
  live text too, and the dialog shows the diff above the new text.
- **Answer** with one button per option (Yes / No unless the agent gave others), or **Ask** (⌘Enter) to ask a
  question first. Enter adds a line. **Go to agent** jumps to its terminal; **Dismiss** closes the
  decision without telling the agent.
- **Part of a task.** A decision an agent asks while working on a task carries that task's label next to the agent's
  name. Click it to open the task in the [Tasklist](#tasklist).

The rules reach each agent through the `SessionStart` hook that Connect adds. Agents run
`mods/veroboard/agent/core/decide.js` (`--help` lists every command); decisions live in
`~/.config/veroboard/state/decisions/`.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Keep it in Blocked | `decisionBlocks` | On | On, Off | An agent with a decision waiting on you shows in Blocked, with the reason Decision, not in Done. Working and Waiting agents stay where they are. A card you moved to Done by hand stays there. |
| Notify | `decisionToast` | On | On, Off | A notification when an agent asks a new decision, replies to your question, or changes its proposal. |
| Sound | `decisionSound` | Off | On, Off | Herdr's "blocked" sound for the same events, once however many arrive together. |
| Tab order | `decisionOrder` | Oldest first | `oldest`, `newest` | Decisions waiting on you come first either way; this orders them by when they were asked. |
| Show changes open | `decisionDiffOpen` | On | On, Off | Show "Changes to the current text" open. Off folds it behind ▾. |

### Blocked rules

The People, Asks, Patterns and Rules tabs decide when a card goes to Blocked. They edit the `people` and `blocked`
sections of `config.json`. Every list adds to the package's own (`defaults.json` in `mods/veroboard/agent/core`). Agents
use a change on their next status-line run.

**People**

| Setting | Key | Default | What it does |
|---|---|---|---|
| People | `people.names` | Empty: any capitalized name counts | If you add names, only these count as people an agent waits on. Agents (`t22`) always count. |
| Not people | `people.notPeople` | CI, Codex, Fable, Opus, Sonnet, Haiku, GitHub, Claude | Tools, bots and models. "Waiting on Sonnet" is background work, not a reason for Blocked. |

**Asks**

Phrases match whole words, in any case.

| Setting | Key | Default | What it does |
|---|---|---|---|
| Asks | `blocked.asks` | Empty | Phrases near the end of a message that mean it waits for you (Blocked · You). |
| Not asks | `blocked.notAsks` | Empty | A sentence with one of these is ignored when looking for an ask. |
| Nothing for you | `blocked.nothingForYou` | Empty | Phrases near the end that say you have nothing to do: never Blocked · You. |
| To-do labels | `blocked.todoLabels` | yours, for you, next for you, on you | Labels that start a line and hand you a to-do ("Still yours: add the key"). |

**Patterns**

JavaScript regular expressions, case-insensitive, for what plain phrases can't say.

| Setting | Key | Default | What it does |
|---|---|---|---|
| Ask patterns | `blocked.patterns.asks` | Empty | A match near the end means an ask (Blocked · You). |
| Not-ask patterns | `blocked.patterns.notAsks` | Empty | A sentence matching one of these is ignored. |

**Rules**

The built-in rules, each with a switch. Switching one off adds its ID to `blocked.disable` (default: empty).

| ID | Group | What it looks for |
|---|---|---|
| `named-wait` | Waits on someone | Its Next line says it waits for someone |
| `wait-line` | Waits on someone | A line of its own says it waits |
| `next-nothing` | Not blocked | "Next: nothing" means not blocked |
| `nothing-for-you` | Not blocked | It says you have nothing to do |
| `elsewhere` | Ignored sentences | Ignores an ask answered in another agent's tab |
| `outside-if` | Ignored sentences | Ignores an ask that hangs on an outside event |
| `offer` | Ignored sentences | Ignores an optional offer |
| `past-decision` | Ignored sentences | Ignores your earlier decision |
| `question` | Asks you | It ends with a question |
| `negated-ask` | Ignored sentences | Ignores a negated ask |
| `tell-me` | Asks you | "tell me …" |
| `let-me-know` | Asks you | "let me know which / whether / if …" |
| `your-call` | Asks you | "your call / decision / approval …" |
| `needs-you` | Asks you | "needs your …", "needs you to …" |
| `waiting-on-you` | Asks you | "waiting on / for you" |
| `on-hold-until` | Asks you | "on hold until you …" |
| `once-you` | Asks you | "once you decide / confirm / approve …" |
| `on-your-word` | Asks you | "on your go / word / ok" |
| `say-quoted` | Asks you | say / reply / answer, then a quoted word |
| `reply-with` | Asks you | "reply with …" |
| `quoted-when-ready` | Asks you | "'go' when ready" |
| `paste` | Asks you | "paste …" as an instruction |
| `pending-your` | Asks you | "pending your …" |
| `todo-label` | Asks you | A line-start to-do label for you |
| `is-yours` | Asks you | "… is yours" |
| `say-the-word` | Asks you | "say the word / go / yes / which" |
| `do-and-ill` | Asks you | "approve … and I'll …" |
| `pick-one` | Asks you | "pick one", "choose between", "which option" |
| `send-wait` | Waits on someone | After hc send, it says it waits for the answer |


**Test**

![Three messages tested: Done, Blocked · You, Blocked · t22](docs/settings/test.gif)

Paste an agent's last message to see which lane its card would go to, by your saved rules. **See rule** opens the rule that matched.

### Tasklist

An agent juggling several things (tickets, then a PR review you asked for in passing) tracks each one as a task, and
files what it needs from you ("Request a reviewer on #1234") as a task for you. You see them in the Tasklist, the ✓
in the top bar, instead of scrolling the chat. Right-click a card to open one of its tasks.

![The Tasklist: tasks for you and per agent, one waiting on a linked decision](docs/tasklist.png)

> migrate-auth's task waits on you: its status line with the note under it, then the linked decision with **Keep it** and **Remove it**. On the left, **For you**, then one group per agent.

- **List and detail.** On the left: **For you**, then one group per agent (doing, then waiting, then todo), then
  **Ended** for agents that exited. Each task shows its label, its status and one line on where it stands. **Open**
  and **Archive** switch lists.
- **You archive, not the agent.** A task an agent finishes or drops stays in Open, marked done, until you've seen it
  and click **Archive** (or **Archive N done** for all of them). One you mark done yourself goes straight to the
  archive. Archived tasks are kept 30 days.
- **Talk about one task.** **Ask** (⌘Enter) sends the agent a question about that task; **Where are we?** asks for its
  status in one click (on a task it filed for you, **Why?** asks why it needs it and what exactly to do). The agent can
  add up to 3 asks of its own as buttons, like "Show me the diff". It answers on the task, not in chat.
- **Change it.** Todo, Doing, Waiting, Done or Drop. Moving an agent's task from Todo to Doing tells it to start. When
  you finish a task the agent filed for you, or drop or finish one of its own, the agent is told too. **Hand to…** gives a task to another agent, or to you.
- **+ Task** adds one for yourself or for an agent (the + next to a group's name picks that agent): **Send now**
  messages the agent; **Add quietly** reaches it with its next prompt instead, without interrupting.
- **Decisions on a task.** When an agent needs your answer while working on a task, it queues a
  [decision](#decisions) linked to the task. The task shows it as a card in its chat, and you answer it there with the
  same buttons, or click **Open in Decisions**. Once answered, the task keeps one line ("Decision: Post this? → Yes");
  click it to see the decision in the archive.
- **Nothing gets lost.** After a compaction or a resume, the `SessionStart` hook gives the agent its open tasks again.
  A session resumed in a new terminal takes its tasks along.
- Agents don't recap their tasks in chat unless you ask.

Agents run `mods/veroboard/agent/core/task.js` (`--help` lists every command); tasks live in
`~/.config/veroboard/state/tasks/`. The settings are under Decisions & tasks.

| Setting | Key | Default | Choices | What it does |
|---|---|---|---|---|
| Notify | `taskToast` | On | On, Off | A notification when an agent files a task for you, replies on a task, or finishes or drops one. The Decisions Sound switch plays for these too. |

## How it works

`tap.js` wraps your status line. Each run, it records the agent's context, model, git state, background work and
whether it's waiting on someone, in `~/.config/veroboard/state/sessions/`. The board reads those files. `ping.sh` notes when an
agent finishes or asks for attention. The scripts live in the board mod's folder,
`mods/veroboard/agent/` (`core/` the Blocked rules, `adapters/` one folder per agent). For Codex, `adapters/codex/hook.js` writes the same files from Codex's hooks and
session log. It only writes for a Herdr terminal that runs Codex in the session's folder, so Codex run by another agent
never touches that agent's card. For Antigravity (`agy`), `adapters/antigravity/hook.js` does the same from agy's hooks
and transcript; its hooks run without your shell's PATH, so they start Node through `core/node.sh`, which finds it.
Hooks from an agy sub-agent, or from an agy another agent ran in its own terminal (`agy -p` from Claude's shell), are
skipped: only the agy a terminal runs writes to that terminal's card and tasks.

### Launch guard

Herdr opens a new tab in the space you're looking at. So when an agent opens a tab for another agent while you view a
different space, the child lands there. The `PreToolUse` hook (`agent/core/launch-guard.sh`, for Claude, Codex and Antigravity) blocks a
`herdr-app do tab.new` without a space and tells the agent its own space id; the agent retries with it. If you ask for
another space, the agent passes that one. Every other command exits in under 5 ms, untouched.

## Limits

- Codex cards have no Waiting lane, background rows or sub-agent rows yet. A Codex card updates on its hooks (each
  prompt, tool call and stop), not continuously.
- Antigravity cards have no Waiting lane, background rows or sub-agent rows yet, and update on hooks like Codex's.
  Context is counted against a 1M window, the size of every model agy offers today.
- Codex's sandbox blocks Herdr's socket, so a Codex agent asks you before each `herdr-app do` (opening tabs for
  other agents).
- Other agents Herdr runs show up as basic cards: lane, name and folder.
- The Blocked rules were tuned on one person's agents. Expect some cards in the wrong lane, and tune the rules.
- A card updates when Claude Code reruns the status line, so an idle agent can lag a little.
- A card you move to Done by hand doesn't go back to Blocked for a new decision until its agent's next prompt.
- "Changes to the current text" compares against the live text when the agent queued it. An edit made elsewhere since
  then doesn't show until the agent queues it again.

## Uninstall

First the gear → **Agents** → **Disconnect** for each agent. Then delete `~/.config/herdr-app/layouts/veroboard.json`,
`~/.config/herdr-app/mods/veroboard*` and `~/.config/veroboard` (your rules and the board's state).

**Upgrading from an older install** (scripts in `~/.config/veroboard/core` and `adapters`): the Agents tab shows
"Connected to an older copy"; **Update** points the hooks at the board mod's copy. Then `~/.config/veroboard/core` and
`~/.config/veroboard/adapters` can go.

## Development

`./export.sh` copies your live setup into this folder. Tests: `node tests/agents.test.js`, `node tests/rules.test.js`, `node tests/codex.test.js`, `node tests/antigravity.test.js`, `node tests/guard.test.js`,
`node tests/topbar.test.js`, `node tests/rows.test.js`, `node tests/view.test.js` and `bash tests/install.test.sh`. The
decision queue's own: `node veroboard/mods/veroboard/agent/tests/decide.test.cjs`,
`node veroboard/mods/veroboard/agent/tests/decisions-context.test.cjs` and
`node veroboard/mods/veroboard-decisions/tests/decisions.test.cjs`. The Tasklist's:
`node veroboard/mods/veroboard/agent/tests/task.test.cjs`.

Pairs well with [Dusk](https://github.com/lukevers/herdr-dusk). MIT licensed.
