// The board's top bar: the space chips, the new-space button, the agent count, the status pie, the divider, the
// settings gear and the filter box, each placed where Veroboard settings → Board puts it (VIEW.top). main.js builds the
// live pieces; the settings dialog builds look-alikes for its example. renderTopBar arranges either.
import { div, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { keys } from "herdr";
import { alpha, dot, mix, VIEW, topLayout, isAddedDivider } from "./card.js";

const SYMBOL = { cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧" };

const hint = action => keys().find(k => k.section === "layout:veroboard" && k.action === action)?.keys
  .split("-").map(k => SYMBOL[k] ?? (k.length === 1 ? k.toUpperCase() : k)).join("") ?? "";

// The header's status pie: one slice per column, sized by its agent count, clockwise from
// 12 o'clock in column order. Grey with no agents.
// Slices are painted as stacked wedges from 12 o'clock over a full circle, so no seams show between them.
// The point on the pie's edge `a` degrees clockwise from 12 o'clock.
const at = a => [`${50 + 50 * Math.sin(a * Math.PI / 180)}%`, `${50 - 50 * Math.cos(a * Math.PI / 180)}%`];
const wedge = (deg, color) => {
  const path = PathBuilder.fill().move_to("50%", "50%").line_to("50%", "0%")
    .arc_to("50%", "50%", 0, deg > 180, true, ...at(deg)).close().build();
  // `window` here is Herdr's; the GPUI window is the global one.
  return globalThis.window.paint_path(path, color).absolute().top(0).left(0).size_full();
};
// A dark line from the center to the edge at `deg`: the pie's slices are pastels of about the same
// lightness, so at this size they blur together without a line between them.
const seamLine = (deg, color, width) => globalThis.window
  .paint_path(PathBuilder.stroke(width).move_to("50%", "50%").line_to(...at(deg)).build(), color)
  .absolute().top(0).left(0).size_full();
// A pie of `size` px; `tint` maps each slice's color (the glow rings use it to fade toward the bar).
// With `seam` (a color), a line of that color divides the slices.
const pie = (slices, size, tint = c => c, seam = null) => {
  if (slices.length < 2) return dot(tint(slices[0].color), size);
  const total = slices.reduce((n, s) => n + s.n, 0);
  let sum = 0;
  const ends = slices.map(s => (sum += s.n) / total * 360);
  return div().relative().size(size).flex_none()
    .child(dot(tint(slices.at(-1).color), size).absolute().top(0).left(0))
    .children(slices.slice(0, -1).map((s, i) => wedge(ends[i], tint(s.color))).reverse())
    .when(Boolean(seam), el => el.children([0, ...ends.slice(0, -1)].map(deg => seamLine(deg, seam, 0.5))));
};

const chip = (t, label, selected = false, hotkey = "") => h_flex().h(27).px(11).gap(7).items_center().rounded(6).flex_none().cursor_pointer()
  .bg(selected ? alpha(t.accent, "26") : t.surface).border(1).border_color(selected ? alpha(t.accent, "55") : t.border)
  .text_size(11).text_color(selected ? t.accent : t.muted).child(label)
  .when(hotkey !== "", el => el.child(div().text_size(10).text_color(selected ? alpha(t.accent, "99") : t.dim).child(hotkey)));

// The notification bell (user, 2026-11-18): what Herdr notified, kept by mods/veroboard-toast; a click opens the list.
// A small accent pill counts the ones since you last opened it; the bell turns accent too, as Decisions turns pink, with the
// selected space chip's wash behind it (accent at 26; user, 2026-11-20).
const bellButton = (t, unread = 0) => h_flex().id("board-bell").relative().size(27).flex_none().items_center().justify_center().rounded(6)
  .cursor_pointer().bg(unread ? alpha(t.accent, "26") : t.surface).border(1).border_color(unread ? alpha(t.accent, "55") : t.border).text_color(unread ? t.accent : t.muted)
  .tooltip("Notifications").hover((s) => s.bg(t.hover).text_color(t.foreground))
  .child(svg("mods/veroboard/bell.svg").size(13))
  .when(unread > 0, (el) => el.child(h_flex().absolute().top(-6).right(-7).min_w(15).h(15).px(4).rounded(8).items_center().justify_center()
    .bg(t.accent).text_color(t.accent_foreground ?? t.canvas).text_size(9.5).font_semibold().child(unread > 9 ? "9+" : String(unread))));

// Only decisions waiting on you count; the dialog keeps every conversation (user, 2026-11-20).
const decisionsButton = (t, n = 0) => h_flex().id("board-decisions").relative().size(27).flex_none().items_center().justify_center().rounded(6)
  .cursor_pointer().bg(n ? alpha(t.blocked, "26") : t.surface).border(1).border_color(n ? alpha(t.blocked, "55") : t.border).text_color(n ? t.blocked : t.muted)
  .tooltip(n ? `${n} decision${n === 1 ? "" : "s"} waiting on you` : "Decisions").hover(s => s.bg(t.hover).text_color(t.foreground))
  .child(svg("mods/veroboard/question.svg").size(13))
  .when(n > 0, el => el.child(h_flex().absolute().top(-6).right(-7).min_w(15).h(15).px(4).rounded(8).items_center().justify_center()
    .bg(t.blocked).text_color(t.canvas).text_size(9.5).font_semibold().child(n > 9 ? "9+" : String(n))));

// The Tasklist (mods/veroboard-tasks; user, 2026-12-08): what agents are working on and what they need from you. Only the
// open tasks for you, and finished ones you haven't archived, count, in the Working color, as Decisions counts in Blocked pink.
const tasksButton = (t, n = 0) => h_flex().id("board-tasks").relative().size(27).flex_none().items_center().justify_center().rounded(6)
  .cursor_pointer().bg(n ? alpha(t.working, "26") : t.surface).border(1).border_color(n ? alpha(t.working, "55") : t.border).text_color(n ? t.working : t.muted)
  .tooltip(n ? `${n} task${n === 1 ? "" : "s"} for you to do or look over` : "Tasklist").hover(s => s.bg(t.hover).text_color(t.foreground))
  .child(svg("mods/veroboard/icons/list-checks.svg").size(13))
  .when(n > 0, el => el.child(h_flex().absolute().top(-6).right(-7).min_w(15).h(15).px(4).rounded(8).items_center().justify_center()
    .bg(t.working).text_color(t.canvas).text_size(9.5).font_semibold().child(n > 9 ? "9+" : String(n))));

// The filter, folded (user, 2026-11-20): a search icon and its key (⌘F), as tall as the other buttons. A click or ⌘F
// opens the box in its place (main.js), focused; it folds back when it loses focus with nothing typed, or on Esc.
const searchButton = (t) => h_flex().id("board-search-open").h(27).px(8).gap(5).flex_none().items_center().justify_center().rounded(6)
  .cursor_pointer().bg(t.surface).border(1).border_color(t.border).text_color(t.muted).tooltip("Filter the board")
  .hover((s) => s.bg(t.hover).text_color(t.foreground))
  .child(svg("mods/veroboard/icons/search.svg").size(13).flex_none())
  .when(hint("veroboard.search") !== "", (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(hint("veroboard.search"))));

// The agent count: one slim pill as tall as the status pie (18px; user, 2026-11-18), like the cards' badges.
// Segments are [strong, soft]: the number bright, its word muted, a thin divider between segments.
//   14 agents (in the shown spaces)    filtering: 3 of 14 match
const word = (n, w) => `${w}${n === 1 ? "" : "s"}`;
// Its edge is the muted text color at a third, not the theme border: with that it blended into the bar and read
// shorter than the pie beside it, though both are 18px (user, 2026-11-18).
const statPill = (t, segments) => h_flex().flex_none().h(18).px(8).gap(7).items_center().rounded(9)
  .bg(t.surface).border(1).border_color(alpha(t.muted, "55")).text_size(11)
  .children(segments.flatMap(([strong, soft], i) => [
    ...(i ? [div().w(1).h(9).bg(t.border)] : []),
    h_flex().gap(3).items_center()
      .when(strong !== "", (el) => el.child(div().font_semibold().text_color(t.foreground).child(strong)))
      .when(soft !== "", (el) => el.child(div().text_color(t.muted).child(soft))),
  ]));

// The new-space button, the gear and the divider: the same in the bar and in the example.
const newSpaceButton = (t) => h_flex().id("chip-new-space").size(27).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
  .bg(t.surface).border(1).border_color(t.border).text_size(14).text_color(t.muted)
  .hover((s) => s.bg(t.hover).text_color(t.foreground)).child("+");
const gearButton = (t) => h_flex().id("board-settings").size(27).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
  .bg(t.surface).border(1).border_color(t.border).text_color(t.muted).tooltip("Veroboard settings")
  .hover((s) => s.bg(t.hover).text_color(t.foreground))
  .child(svg("mods/veroboard/icons/settings.svg").size(13));
// A short divider in the lane dividers' color (user, 2026-11-16).
const dividerLine = (t) => div().w(1).h(17).flex_none().mx(4).bg(mix(t.canvas, t.border, 0.5));

// The bar: the left side's pieces, a gap that takes what's left, then the right side's. A piece that's missing
// (null) is skipped. o: { pick, picked, decorate } as for renderCard (the example's pieces are clickable/draggable).
const renderTopBar = (pieces, t, o = {}) => {
  const layout = o.layout ?? VIEW.top ?? topLayout(null);
  const place = (id) => {
    // A divider you added has no piece of its own: each gets a fresh line (elements are single-use).
    const el = pieces[id] ?? (isAddedDivider(id) ? dividerLine(t) : null);
    if (!el) return null;
    if (!o.pick) return el;
    return div().id(`pick-${id}`).flex_none().when(id === "spaces", (d) => d.flex_shrink(1).min_w(0))
      .flex().items_center().rounded(7).p(1).border(1).border_color(o.picked === id ? t.accent : alpha(t.accent, "00"))
      .bg(o.picked === id ? alpha(t.accent, "26") : alpha(t.accent, "00")).cursor_pointer()
      .hover((s) => s.border_color(alpha(t.accent, "88")))
      .on_click((_e, cx) => o.pick(id, cx))
      .when(Boolean(o.decorate), (d) => o.decorate(d, id))
      .child(el);
  };
  const line = layout.lines[0];
  return h_flex().flex_1().min_w(0).h_full().gap(7).items_center()
    .children(line.left.map(place).filter(Boolean))
    .child(div().flex_1())
    .children(line.right.map(place).filter(Boolean));
};

export { statPill, word, bellButton, decisionsButton, tasksButton, searchButton, SYMBOL, hint, pie, chip, newSpaceButton, gearButton, dividerLine, renderTopBar };
