import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * AG-WEB-READY-10-P21 — mobile quality at 200% zoom and narrow screens.
 *
 * Pins the contract the work order's browser evidence measures (fit, clipping, contrast, hit tests, focus and scrolling are
 * measured in a real browser at the order's widths; these checks keep the source from drifting away from what was measured):
 *  - the current page is told apart in ordinary colours by a mark of its own, not by colour alone (phone tab, tablet rail;
 *    the drawer's underline is pinned with the drawer's other behaviour in web-ready10-p20-mobile-navigation.test.tsx);
 *  - a drawer link to the page already shown closes the drawer in place; every other activation is left to the link;
 *  - Progress Hub records: a 2px focus ring inside the record, scroll margins from the shell's own bar sizes, legible labels
 *    and status, and a desktop table that scrolls inside the card with a named, focusable region and named 44px record links;
 *  - My Bag, My Lessons, Coach Portal and Admin stack their controls on the narrowest screens with their type sizes unchanged.
 */

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (as the other render tests arrange).
(globalThis as Record<string, unknown>).React = React;

const nav = vi.hoisted(() => ({ path: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

import MobileDashboardNavigation, { closesInPlace } from "@/components/navigation/MobileDashboardNavigation";
import VirtualBag, { type ClubRecord } from "@/components/swing/VirtualBag";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(path.join(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");
const DASHBOARD = read("app/(dashboard)/dashboard/page.tsx");
const LAYOUT = read("app/(dashboard)/layout.tsx");
const COACH_CONNECT = read("app/(dashboard)/lessons/CoachConnect.tsx");
const MOBILE_NAV = read("components/navigation/MobileDashboardNavigation.tsx");

const unescape = (s: string) => s.replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const attrsOf = (s: string) => Object.fromEntries(Array.from(s.matchAll(/\s([a-zA-Z-]+)="([^"]*)"/g), (m) => [m[1]!, unescape(m[2]!)]));
const split = (cls: string | undefined) => (cls ?? "").split(/\s+/).filter(Boolean);
/** the tokens of the JSX className="…" literal that `open` (a pattern ending in `className="`) leads into */
function jsxClasses(source: string, open: RegExp): string[] {
  expect(open.source.endsWith('className="'), "the pattern ends at the literal's opening quote").toBe(true);
  const m = open.exec(source);
  expect(m, `${open} is in the source`).not.toBeNull();
  const start = m!.index + m![0].length;
  return split(source.slice(start, source.indexOf('"', start)));
}

// ─── Know where you are ──────────────────────────────────────────────────────

// Independently transcribed (not read back from dashboard-navigation.tsx): each role's four bottom destinations, in order.
const TABS: Record<string, string[]> = {
  golfer: ["/dashboard", "/analyze", "/bag", "/goals"],
  coach: ["/coach", "/coach/golfers", "/coach/reviews", "/coach/lesson-plans"],
  admin: ["/admin", "/admin/users", "/admin/coaches", "/admin/swings"],
};
const BADGES: Record<string, [string, string]> = {
  golfer: ["Free", "bg-white/5 border-white/10 text-gray-500"],
  coach: ["Coach Pro", "bg-blue-500/10 border-blue-500/30 text-blue-400"],
  admin: ["Admin", "bg-red-500/10 border-red-500/30 text-red-400"],
};
function render(role: string, route: string): string {
  nav.path = route;
  const [roleLabel, roleBadgeClassName] = BADGES[role]!;
  return renderToStaticMarkup(
    React.createElement(MobileDashboardNavigation, {
      role, displayName: "Avery Fairway", roleLabel, roleBadgeClassName, showUpgradeCallout: role === "golfer",
      userId: "11111111-2222-4333-8444-555555555555", endSessionLineage: null,
    }),
  );
}
type Control = { tag: string; attrs: Record<string, string>; classes: string[] };
/** the two "Primary" bars (the phone tab bar, then the tablet rail) with their direct link and button controls */
function bars(html: string): Control[][] {
  return Array.from(html.matchAll(/<nav aria-label="Primary" class="[^"]*"[^>]*>([\s\S]*?)<\/nav>/g), (m) =>
    Array.from(m[1]!.matchAll(/<(a|button)(\s[^>]*)>/g), (c) => {
      const attrs = attrsOf(c[2]!);
      return { tag: c[1]!, attrs, classes: split(attrs.class) };
    }));
}
// the marks only the current page has: a 4px bar along the phone tab's top edge (2px of it below the 2px inset focus ring), a
// 3px bar at the rail's left edge (beside the icon, never a box like the focus ring), both drawn by a pseudo-element of the (now
// positioned) control and, in forced-colors mode, painted in the system text colour
const FORCED_BAR = ["forced-colors:before:forced-color-adjust-none", "forced-colors:before:bg-[color:CanvasText]"];
const TAB_CUE = ["before:absolute", "before:top-0", "before:inset-x-2", "before:h-1", "before:rounded-b-full", "before:bg-golf-green", ...FORCED_BAR];
const RAIL_CUE = ["before:absolute", "before:-left-2", "before:top-2", "before:bottom-2", "before:w-[3px]", "before:rounded-r-full", "before:bg-golf-green", ...FORCED_BAR];
const MARK = (k: string) => k.includes("before:");
// below 256px the phone tabs wrap into two rows; the fourth tab (the lower row) draws its bar along its bottom edge
const LOWER_ROW = ["max-[255.98px]:before:top-auto", "max-[255.98px]:before:bottom-0", "max-[255.98px]:before:rounded-b-none", "max-[255.98px]:before:rounded-t-full"];
const COLOUR = /^(text-golf-green|text-gray-400|hover:text-white|bg-golf-green\/10|hover:bg-white\/5)$/;

describe("AG-WEB-READY-10-P21 — the current page has a mark of its own in ordinary colours", () => {
  const cases = Object.entries(TABS).flatMap(([role, routes]) => routes.map((route) => [role, route] as const));
  it.each(cases)("%s on %s: only the current tab and rail item carry the mark; the rest and More are legible grey", (role, route) => {
    const [phone, rail] = bars(render(role, route));
    for (const [bar, cue] of [[phone!, TAB_CUE], [rail!, RAIL_CUE]] as const) {
      const tabs = bar.slice(0, 4);
      const current = tabs.filter((c) => c.attrs["aria-current"] === "page");
      expect(current.map((c) => c.attrs.href)).toEqual([route]);
      expect(current[0]!.classes).toEqual(expect.arrayContaining(["relative", "text-golf-green", ...cue]));
      if (bar === phone && tabs.indexOf(current[0]!) >= 3) expect(current[0]!.classes).toEqual(expect.arrayContaining(LOWER_ROW));
      else for (const k of LOWER_ROW) expect(current[0]!.classes, route).not.toContain(k);
      for (const c of tabs.filter((x) => x !== current[0])) {
        expect(c.classes.filter(MARK), c.attrs.href).toEqual([]);
        expect(c.classes, c.attrs.href).toContain("text-gray-400");
      }
      // More (phone) and the rail's menu button: the same legible grey, no mark
      expect(bar[4]!.tag).toBe("button");
      expect(bar[4]!.classes).toContain("text-gray-400");
      expect(bar[4]!.classes.filter(MARK)).toEqual([]);
      // nothing in the bar keeps the old, too-faint grey
      for (const c of bar) expect(c.classes.filter((k) => /^text-gray-[5-9]00$/.test(k)), c.attrs.href ?? c.attrs["aria-label"]).toEqual([]);
    }
  });

  it.each([["golfer", "/lessons"], ["golfer", "/upgrade"], ["coach", "/upgrade"]] as const)("%s on %s (reached from the drawer only): no tab or rail item is marked", (role, route) => {
    for (const bar of bars(render(role, route))) {
      expect(bar.filter((c) => c.attrs["aria-current"] !== undefined)).toEqual([]);
      for (const c of bar) expect(c.classes.filter(MARK)).toEqual([]);
    }
  });

  it("the mark changes no control's size or position: apart from colour and the mark, the current item's classes are a neighbour's", () => {
    const [phone, rail] = bars(render("golfer", "/dashboard"));
    for (const bar of [phone!, rail!]) {
      const [current, other] = [bar[0]!, bar[1]!]; // the first two tabs share a layout (both span two columns of the phone grid)
      const layout = (c: Control) => c.classes.filter((k) => !MARK(k) && !COLOUR.test(k)).sort();
      expect(layout(current)).toEqual(layout(other));
      expect(current.classes).toContain("relative");
      expect(other.classes).toContain("relative");
    }
  });

  it("the forced-colors marks are kept, and in ordinary colours the drawer marks its current page with an underline", () => {
    for (const forced of ['const CURRENT_TAB_FORCED = "forced-colors:aria-[current=page]:border-t-2";', 'const CURRENT_RAIL_FORCED = "forced-colors:aria-[current=page]:border-2";', 'const CURRENT_DRAWER_FORCED = "forced-colors:aria-[current=page]:underline";']) {
      expect(MOBILE_NAV).toContain(forced);
    }
    expect(MOBILE_NAV).toContain('const CURRENT_DRAWER_CUE = "underline decoration-2 underline-offset-4";');
    // every drawer destination and Plan & Billing: the underline on the current page only (the ternary's current branch)
    expect(MOBILE_NAV.match(/\? `text-golf-green bg-golf-green\/10 \$\{CURRENT_DRAWER_CUE\}` : "text-gray-400 hover:text-white hover:bg-white\/5"/g)).toHaveLength(2);
    // the drawer's account name is legible grey too
    expect(MOBILE_NAV).toContain('<p className="min-w-0 text-[10px] font-black uppercase tracking-widest text-gray-400 truncate">{displayName}</p>');
    // and so is the drawer's End Session control (gray-600 measured about 2.4:1 there); its form, props and label are unchanged
    const endSession = MOBILE_NAV.slice(MOBILE_NAV.indexOf("<EndSessionForm"), MOBILE_NAV.indexOf("</EndSessionForm>"));
    expect(endSession).toMatch(/className=\{`flex items-center gap-2 [^`]*rounded-2xl text-left text-gray-400 hover:text-white [^`]*\$\{FOCUS_RING\}`\}/);
    expect(endSession).toContain("{SIGN_OUT.label}");
    // the drawer footer's tagline is legible too (gray-700 measured about 1.9:1)
    expect(MOBILE_NAV).toContain('<p className="text-[9px] font-bold uppercase tracking-[0.15em] text-gray-400">AI-Integrated Analysis</p>');
  });
});

// ─── Close in place ──────────────────────────────────────────────────────────

describe("AG-WEB-READY-10-P21 — a drawer link to the page already shown closes the drawer in place", () => {
  const HERE = "http://127.0.0.1:3000/upgrade";
  const plain = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  const link = (href: string, o: { target?: string; download?: boolean } = {}) => ({ href, target: o.target ?? "", hasAttribute: (n: string) => n === "download" && !!o.download });

  it("a tap, a click or Enter (a primary-button click event, unmodified) on the exact current URL closes in place", () => {
    expect(closesInPlace(plain, link(HERE), HERE)).toBe(true);
    expect(closesInPlace(plain, link(HERE, { target: "_self" }), HERE)).toBe(true);
  });

  it.each([
    ["another page", "http://127.0.0.1:3000/dashboard"],
    ["a query change", "http://127.0.0.1:3000/upgrade?plan=pro"],
    ["a fragment change", "http://127.0.0.1:3000/upgrade#plans"],
    ["another origin", "http://localhost:3000/upgrade"],
  ])("%s is left to the link", (_label, href) => {
    expect(closesInPlace(plain, link(href), HERE)).toBe(false);
  });

  it.each([
    ["Ctrl (a new tab)", { ctrlKey: true }], ["Cmd (a new tab)", { metaKey: true }], ["Shift (a new window)", { shiftKey: true }],
    ["Alt (a download)", { altKey: true }], ["the middle button", { button: 1 }], ["the secondary button", { button: 2 }],
    ["an activation already handled", { defaultPrevented: true }],
  ])("%s on the current URL is left to the link", (_label, o) => {
    expect(closesInPlace({ ...plain, ...o }, link(HERE), HERE)).toBe(false);
  });

  it("a link opened elsewhere or a download is left to the link", () => {
    expect(closesInPlace(plain, link(HERE, { target: "_blank" }), HERE)).toBe(false);
    expect(closesInPlace(plain, link(HERE, { download: true }), HERE)).toBe(false);
  });

  it("the drawer's destinations, its Upgrade link and Plan & Billing use it, through the existing close-in-place path; sign-out does not", () => {
    expect(MOBILE_NAV).toMatch(/function closeOnSamePage\(event: ReactMouseEvent<HTMLAnchorElement>\) \{\s*if \(!closesInPlace\(event, event\.currentTarget, window\.location\.href\)\) return;\s*event\.preventDefault\(\);\s*closeDrawerInPlace\(\);\s*\}/);
    expect(MOBILE_NAV).toMatch(/function closeDrawerInPlace\(\) \{\s*closedInPlaceRef\.current = true;\s*setIsDrawerOpen\(false\);\s*\}/);
    expect(MOBILE_NAV.match(/onClick=\{closeOnSamePage\}/g)).toHaveLength(3);
    expect(MOBILE_NAV).toMatch(/href=\{item\.href\}\s*onClick=\{closeOnSamePage\}/);
    expect(MOBILE_NAV).toMatch(/href=\{UPGRADE_CALLOUT\.href\}\s*onClick=\{closeOnSamePage\}/);
    expect(MOBILE_NAV).toMatch(/href=\{PLAN_AND_BILLING\.href\}\s*aria-current=\{[^}]*\}\s*onClick=\{closeOnSamePage\}/);
    // the phone tabs and the rail are outside the drawer: unchanged
    expect(MOBILE_NAV).toMatch(/key=\{item\.href\}\s+href=\{item\.href\}\s+aria-label=\{item\.label\}/);
    expect(MOBILE_NAV.slice(MOBILE_NAV.indexOf("<EndSessionForm"))).not.toContain("closeOnSamePage");
  });
});

// ─── Progress Hub records ────────────────────────────────────────────────────

describe("AG-WEB-READY-10-P21 — Progress Hub records: focus, legibility and the desktop table", () => {
  const list = DASHBOARD.slice(DASHBOARD.indexOf('<ul className="md:hidden'), DASHBOARD.indexOf("</ul>", DASHBOARD.indexOf('<ul className="md:hidden')));
  const table = DASHBOARD.slice(DASHBOARD.indexOf('<div className="hidden md:block'), DASHBOARD.indexOf("</table>"));

  it("a phone record draws its 2px focus ring inside itself; the last record's ring follows the card's lower corners", () => {
    const record = jsxClasses(list, /<Link\s+href=\{`\/swings\/\$\{swing\.id\}`\}\s+className="/);
    expect(record).toEqual(expect.arrayContaining(["block", "focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green", "[li:last-child>&]:rounded-b-[39px]"]));
    // no ring outside the record (the card clips it), no shadow or ring utility standing in for the outline
    expect(record.filter((k) => /outline-offset-(?!2)|^focus-visible:(ring|shadow)/.test(k))).toEqual([]);
    // the card's corner radius less its border: rounded-5xl (2.5rem = 40px) with a 1px border
    expect(DASHBOARD).toMatch(/rounded-5xl[^"]*overflow-hidden|overflow-hidden[^"]*rounded-5xl/);
  });

  it("a focused record stops clear of the fixed top bar and phone tabs: its scroll margins are the shell's own bar sizes", () => {
    const record = jsxClasses(list, /<Link\s+href=\{`\/swings\/\$\{swing\.id\}`\}\s+className="/);
    expect(record).toEqual(expect.arrayContaining(["scroll-mt-[calc(var(--shell-header)+env(safe-area-inset-top))]", "scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"]));
    // the variables are the ones the layout's <main> sets and offsets itself by (96px/56px top bar, 88px/64px tabs)
    const main = split(LAYOUT.match(/<main\s+className="([^"]*)"/)?.[1]);
    expect(main).toEqual(expect.arrayContaining(["[--shell-header:6rem]", "min-[220px]:[--shell-header:3.5rem]", "[--shell-nav:5.5rem]", "min-[256px]:[--shell-nav:4rem]",
      "pt-[calc(var(--shell-header)+env(safe-area-inset-top))]", "pb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"]));
  });

  it("on short phone screens, where the top bar scrolls away, a focused record keeps only the top inset clear (the header's own condition)", () => {
    const record = jsxClasses(list, /<Link\s+href=\{`\/swings\/\$\{swing\.id\}`\}\s+className="/);
    const short = "max-md:[@media(max-height:459px)]";
    expect(record).toContain(`${short}:scroll-mt-[env(safe-area-inset-top)]`);
    // the same condition under which the header stops being fixed
    expect(MOBILE_NAV).toMatch(/<header className="fixed max-md:\[@media\(max-height:459px\)\]:absolute /);
    // the bottom margin is not conditional: the phone tabs stay fixed at every height
    expect(record.filter((k) => k.includes("scroll-mb-"))).toEqual(["scroll-mb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"]);
  });

  it("phone record labels and status use the legible grey (gray-600 measured 2.2:1 on the card); the status chip keeps its type", () => {
    const texts = Array.from(list.matchAll(/<(p|span) className="([^"]*)"/g), (m) => split(m[2]));
    expect(texts.length).toBeGreaterThanOrEqual(7);
    for (const t of texts) expect(t.filter((k) => /^text-gray-[5-9]00$/.test(k))).toEqual([]);
    const labels = Array.from(list.matchAll(/<p className="([^"]*)">(Timestamp|Status|Club|Score|Tempo)<\/p>/g), (m) => [m[2], split(m[1])] as const);
    expect(labels.map(([l]) => l)).toEqual(["Timestamp", "Status", "Club", "Score", "Tempo"]);
    for (const [l, cls] of labels) expect(cls, l).toEqual(expect.arrayContaining(["text-[9px]", "font-black", "text-gray-400"]));
    const chip = list.match(/<p className="[^"]*">Status<\/p>\s*<span className="([^"]*)">/)?.[1];
    expect(split(chip)).toEqual(expect.arrayContaining(["text-[9px]", "font-black", "text-gray-400", "break-words", "max-w-full"]));
  });

  it("the desktop table scrolls inside the card: a named region that takes keyboard focus, with edge shading while more lies beyond", () => {
    const scroller = DASHBOARD.match(/<div className="(hidden md:block [^"]*)"\s+role="region" aria-label="Recent telemetry logs table" tabIndex=\{0\} style=\{TABLE_SCROLL_CUES\}>/);
    expect(scroller).not.toBeNull();
    // positioned, so the links' visually hidden names (position: absolute) are laid out and clipped inside it, not on the page
    expect(split(scroller![1])).toEqual(expect.arrayContaining(["relative", "overflow-x-auto", "w-full", "rounded-b-[39px]", "focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green"]));
    // covers in the card's own colour move with the table; shadings stay at the scroller's edges
    expect(read("tailwind.config.ts")).toContain('"golf-surface": "#1C1F18"');
    expect(DASHBOARD).toMatch(/backgroundColor: "#1C1F18",/);
    expect(DASHBOARD).toMatch(/backgroundAttachment: "local, local, scroll, scroll",/);
    expect(DASHBOARD.match(/linear-gradient\(to (right|left), #1C1F18 40%, rgba\(28, 31, 24, 0\)\)/g)).toHaveLength(2);
    // the green shadings start at half strength: #4ADE80 at 0.5 over #1C1F18 is about 3.4:1 against the card
    expect(DASHBOARD.match(/linear-gradient\(to (right|left), rgba\(74, 222, 128, 0\.5\), rgba\(74, 222, 128, 0\)\)/g)).toHaveLength(2);
    expect(table).toContain('<table className="w-full text-left min-w-[800px]">');
  });

  it("the table's labels and full status are legible and whole; its date icon keeps its 12px", () => {
    expect(table).toContain('<tr className="bg-black/20 text-gray-400 text-[9px] uppercase tracking-[0.3em] font-black">');
    expect(table).toContain('<Calendar size={12} className="text-gray-600 shrink-0" />');
    expect(table).toMatch(/<span className="inline-block whitespace-nowrap px-3 py-1 bg-white\/5 text-gray-400 rounded-full text-\[9px\] font-black uppercase tracking-widest border border-white\/5" id=\{`swing-\$\{swing\.id\}-status`\}>\s*\{jobLabel\(swing\) \?\? swing\.status \?\? "pending"\}/);
  });

  it("each row's icon-only record link is a 44px target named for its own record from the row's own date, club, score and status cells", () => {
    const link = table.match(/<Link\s+href=\{`\/swings\/\$\{swing\.id\}`\}\s+aria-labelledby=\{`([^`]*)`\}\s+className="([^"]*)"\s*>\s*<span id=\{`swing-\$\{swing\.id\}-open`\} className="sr-only">Open swing record<\/span>\s*<ChevronRight size=\{16\} aria-hidden="true" \/>/);
    expect(link).not.toBeNull();
    expect(link![1]!.split(" ")).toEqual(["open", "date", "club", "score", "status"].map((k) => `swing-\${swing.id}-${k}`));
    expect(split(link![2])).toEqual(expect.arrayContaining(["-m-2.5", "inline-flex", "items-center", "justify-center", "min-h-11", "min-w-11", "focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green"]));
    // the referenced cells are the row's visible date, club, score ("82 pts" or the neutral dash) and status, each id once per row
    expect(table).toMatch(/<span className="text-xs font-mono text-gray-400" id=\{`swing-\$\{swing\.id\}-date`\}>\s*\{new Date\(swing\.created_at\)\.toLocaleDateString\(/);
    expect(table).toMatch(/<span className="text-sm font-bold text-gray-200 capitalize" id=\{`swing-\$\{swing\.id\}-club`\}>\s*\{getHistoricalEquipmentDisplayName\(swing\.equipment_snapshot\) \?\? swing\.swing_video\?\.club \?\? "Unknown"\}/);
    expect(table).toMatch(/\$\{scoreBandClassName\(swing\)\}`\} id=\{`swing-\$\{swing\.id\}-score`\}>\s*\{fullSwingScore\(swing\) !== null \? `\$\{swing\.score\} pts` : "—"\}/);
    for (const k of ["open", "date", "club", "score", "status"]) expect(DASHBOARD.split(`id={\`swing-\${swing.id}-${k}\`}`)).toHaveLength(2);
    // the phone records keep their own visible text as their name (no label added there)
    expect(list).not.toMatch(/aria-label/);
  });
});

// ─── My Bag ──────────────────────────────────────────────────────────────────

const club = (id: string, club_type: ClubRecord["club_type"], custom_model: string): ClubRecord => ({
  id, club_type, club_designation: null, brand: null, model: null, shaft_flex: "Stiff", shaft_weight: null, loft_deg: null,
  custom_club: true, custom_brand: "Synthetic", custom_model, is_primary: false, created_at: "2026-12-01T00:00:00Z",
});
const noop = () => {};
function bag(clubs: ClubRecord[]): string {
  return renderToStaticMarkup(React.createElement(VirtualBag, { clubs, onAddClub: noop, onEditClub: noop, onRemoveClub: noop, onGetFitting: noop }));
}
/** every opening tag in the markup, with its attributes and classes */
const tags = (html: string) => Array.from(html.matchAll(/<([a-z0-9]+)(\s[^>]*)?>/g), (m) => ({ tag: m[1]!, attrs: attrsOf(m[2] ?? ""), classes: split(attrsOf(m[2] ?? "").class) }));

describe("AG-WEB-READY-10-P21 — My Bag stacks its controls inside the card on the narrowest screens", () => {
  const html = bag([club("c-driver", "Driver", "Fixture Driver"), club("c-iron", "Iron", "Fixture Iron"), club("c-wedge", "Wedge", "Hyperforgedultralightcarbonprototypewedge")]);
  const all = tags(html);
  const buttons = all.filter((t) => t.tag === "button");
  /** a button by its visible text */
  const byText = (h: string, text: RegExp) => {
    const m = Array.from(h.matchAll(/<button(\s[^>]*)>([\s\S]*?)<\/button>/g)).find((b) => text.test(b[2]!.replace(/<[^>]+>/g, "").trim()));
    return m ? { attrs: attrsOf(m[1]!), classes: split(attrsOf(m[1]!).class) } : undefined;
  };

  it("the header wraps Add Club under the heading when both no longer fit, and Add Club never runs past the card", () => {
    const add = byText(html, /^Add Club$/);
    expect(add).toBeDefined();
    expect(add!.classes).toEqual(expect.arrayContaining(["min-h-11", "min-w-11", "max-w-full", "px-2", "min-[256px]:px-3"]));
    expect(all.some((t) => ["flex", "flex-wrap", "items-center", "justify-between", "gap-y-3", "px-3", "min-[256px]:px-5", "py-4"].every((k) => t.classes.includes(k)))).toBe(true);
  });

  it("each group heading wraps its count under the type, with its chevron kept at size", () => {
    const groups = buttons.filter((b) => b.attrs["aria-expanded"] !== undefined);
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g.classes).toEqual(expect.arrayContaining(["w-full", "min-h-11", "flex", "flex-wrap", "px-3", "min-[256px]:px-5"]));
    const chevrons = all.filter((t) => t.tag === "svg" && /lucide-chevron-(down|right)/.test(t.attrs.class ?? ""));
    expect(chevrons.length).toBe(3);
    for (const c of chevrons) expect(c.classes).toContain("shrink-0");
  });

  it("each club row keeps its type icon, gives the name a full line below 220px and wraps its 44px actions inside the row", () => {
    for (const [id, name] of [["c-driver", "Synthetic Fixture Driver"], ["c-iron", "Synthetic Fixture Iron"], ["c-wedge", "Synthetic Hyperforgedultralightcarbonprototypewedge"]]) {
      const actions = [`Analyze a swing with ${name}`, `Edit ${name}`, `Remove ${name} from bag`].map((l) => buttons.find((b) => b.attrs["aria-label"] === l));
      for (const a of actions) {
        expect(a, `${id} action`).toBeDefined();
        expect(a!.classes).toEqual(expect.arrayContaining(["min-h-11", "min-w-11"]));
      }
      expect(actions[0]!.classes).toContain("[&_svg]:shrink-0");
    }
    // nothing is hidden to make room: the type icons are shown at every width
    const icons = all.filter((t) => ["shrink-0", "w-7", "h-7", "rounded-lg", "bg-white/5", "flex"].every((k) => t.classes.includes(k)));
    expect(icons).toHaveLength(3);
    for (const i of icons) expect(i.classes.filter((k) => /(^|:)hidden$/.test(k))).toEqual([]);
    expect(all.filter((t) => t.classes.includes("max-[219.98px]:basis-full") && t.classes.includes("min-w-0") && t.classes.includes("flex-1"))).toHaveLength(3);
    const actionRows = all.filter((t) => ["flex", "flex-wrap", "items-center", "justify-end", "gap-1", "lg:shrink-0", "max-lg:ml-auto"].every((k) => t.classes.includes(k)));
    expect(actionRows).toHaveLength(3);
    // the stats line starts at the row's edge below 220px (where the name does), beside the icon from 220px
    expect(read("components/swing/VirtualBag.tsx").match(/pl-0 min-\[220px\]:pl-10 lg:pl-0/g)).toHaveLength(2);
  });

  it("the empty bag keeps Add First Club inside the card", () => {
    const emptyHtml = bag([]);
    const first = byText(emptyHtml, /^Add First Club$/);
    expect(first).toBeDefined();
    expect(first!.classes).toEqual(expect.arrayContaining(["min-h-11", "max-w-full", "px-3", "min-[256px]:px-4"]));
    expect(tags(emptyHtml).some((t) => ["py-16", "px-3", "min-[256px]:px-6", "text-center"].every((k) => t.classes.includes(k)))).toBe(true);
  });

});

describe("AG-WEB-READY-10-P21 — no type was shrunk to make anything fit", () => {
  // every font-size utility (with its variants) in each file P21 changed, counted; transcribed from the parent (ea3d32d0)
  const PARENT_SIZES: Record<string, Record<string, number>> = {
    "components/swing/VirtualBag.tsx": { "text-[10px]": 1, "text-[11px]": 3, "text-base": 1, "text-sm": 5, "text-xs": 10 },
    "app/(dashboard)/lessons/CoachConnect.tsx": { "text-[10px]": 2, "text-base": 1, "text-lg": 1, "text-sm": 9, "text-xs": 4 },
    "app/(dashboard)/lessons/page.tsx": { "text-4xl": 1, "text-[10px]": 3, "text-sm": 1, "text-xs": 2 },
    "app/(dashboard)/coach/page.tsx": { "text-3xl": 1, "text-4xl": 1, "text-[10px]": 3, "text-[9px]": 1, "text-sm": 1 },
    "app/(dashboard)/admin/page.tsx": { "text-3xl": 1, "text-4xl": 1, "text-[10px]": 1, "text-[9px]": 2 },
    "app/(dashboard)/dashboard/page.tsx": { "md:text-5xl": 1, "text-5xl": 3, "text-[10px]": 5, "text-[9px]": 16, "text-sm": 2, "text-xs": 6 },
    "components/navigation/MobileDashboardNavigation.tsx": { "text-[10px]": 5, "text-[11px]": 1, "text-[8px]": 3, "text-[9px]": 1, "text-sm": 1 },
  };
  const SIZE = /(?<![\w:[-])(?:[\w-]+:)*text-(?:xs|sm|base|lg|xl|[2-9]xl|\[\d+(?:\.\d+)?(?:px|rem)\])(?![\w-])/g;
  it.each(Object.keys(PARENT_SIZES))("%s: the same font sizes as the parent, token for token", (file) => {
    const counts: Record<string, number> = {};
    for (const k of read(file).match(SIZE) ?? []) counts[k] = (counts[k] ?? 0) + 1;
    expect(counts).toEqual(PARENT_SIZES[file]);
    // and no fluid (viewport-relative) size was introduced
    expect(read(file).match(/text-\[length:/g)?.length ?? 0).toBe(file.endsWith("dashboard/page.tsx") ? 1 : 0); // Progress Hub's heading (P20)
  });
});

// ─── My Lessons, Coach Portal, Admin ─────────────────────────────────────────

describe("AG-WEB-READY-10-P21 — the role home headings, cards and the coach card fit at 200% zoom with their type kept", () => {
  it.each([
    ["app/(dashboard)/lessons/page.tsx", "My Lessons"], ["app/(dashboard)/coach/page.tsx", "Coach Portal"], ["app/(dashboard)/admin/page.tsx", "Admin"],
  ])("%s: the 36px italic heading breaks a word only where it is wider than the line; its italic lean falls into the page padding", (file, text) => {
    const src = read(file);
    const h1 = src.match(new RegExp(`<h1 className="([^"]*)">${text}</h1>`));
    expect(h1).not.toBeNull();
    const cls = split(h1![1]);
    expect(cls).toEqual(expect.arrayContaining(["text-4xl", "font-black", "italic", "uppercase", "break-words"]));
    // no padding of its own that would narrow the line and break a word that fits the content width
    expect(cls.filter((k) => /^(p|px|pr|pl)-/.test(k))).toEqual([]);
    // never shrunk, cut short or clipped to make it fit
    expect(cls.filter((k) => /^(text-\[|truncate|overflow-|text-ellipsis|line-clamp-|whitespace-nowrap|max-w-)/.test(k))).toEqual([]);
    expect(src).not.toMatch(/clamp\(/);
  });

  it.each(["app/(dashboard)/coach/page.tsx", "app/(dashboard)/admin/page.tsx"])("%s: one card per row below 360px, two from 360px, four from md; padding narrows on the narrowest screens", (file) => {
    const src = read(file);
    expect(src).toContain('grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-4');
    expect(src).not.toMatch(/"grid grid-cols-2 /);
    expect(src).toMatch(/p-3 min-\[256px\]:p-4 min-\[360px\]:p-5 md:p-6/);
    expect(src).toMatch(/tracking-wide min-\[256px\]:tracking-widest/);
  });

  it("Coach Portal's action tiles wrap their content and narrow their padding", () => {
    const src = read("app/(dashboard)/coach/page.tsx");
    expect(src.match(/rounded-4xl p-3 min-\[256px\]:p-6 [^"]*flex flex-wrap items-center gap-4/g)).toHaveLength(2);
  });

  it("Connect with your coach: narrower insets and letter-spacing on the narrowest screens, the code field's 16px type kept", () => {
    expect(COACH_CONNECT).toMatch(/<section aria-labelledby="coach-connect-heading" className="bg-golf-surface border border-white\/5 rounded-4xl p-3 min-\[256px\]:p-6 mb-8">/);
    expect(COACH_CONNECT).toContain('<div className="flex flex-wrap items-center gap-3 mb-4">');
    const field = split(COACH_CONNECT.match(/const FIELD =\s*"([^"]*)"/)?.[1]);
    expect(field).toEqual(expect.arrayContaining(["w-full", "min-h-11", "text-base", "font-mono", "uppercase", "px-2", "min-[220px]:px-4", "tracking-[0.05em]", "min-[220px]:tracking-[0.25em]"]));
    expect(field.filter((k) => /^text-(xs|sm|\[)/.test(k))).toEqual([]);
    expect(COACH_CONNECT).toMatch(/id="coach-connections-heading" className="text-\[10px\] font-bold uppercase tracking-wide min-\[256px\]:tracking-\[0\.2em\] text-gray-400 mb-1"/);
  });

  it("a connected coach's name wider than the whole line wraps inside the card (its size and weight unchanged)", () => {
    expect(COACH_CONNECT).toContain('<li key={i} className="text-sm font-semibold text-white break-words">{name}</li>');
  });

  it("the card's heading stays beside its icon while it has 8rem there (as on the parent at ordinary phone widths)", () => {
    expect(COACH_CONNECT).toContain('<h2 id="coach-connect-heading" className="min-w-0 flex-1 basis-32 text-lg font-black text-white">Connect with your coach</h2>');
  });

  it("the card's buttons narrow their padding and letter-spacing below 256px and wrap a longer label; 14px type and 44px targets kept", () => {
    const primary = split(COACH_CONNECT.match(/const PRIMARY =\s*"([^"]*)"/)?.[1]);
    const secondary = split(COACH_CONNECT.match(/const SECONDARY =\s*"([^"]*)"/)?.[1]);
    expect(primary).toEqual(expect.arrayContaining(["inline-flex", "flex-wrap", "max-w-full", "min-h-11", "min-w-11", "px-1", "min-[256px]:px-5", "text-sm", "font-black", "uppercase", "tracking-normal", "min-[256px]:tracking-widest", "text-center", "[overflow-wrap:anywhere]"]));
    expect(secondary).toEqual(expect.arrayContaining(["inline-flex", "flex-wrap", "max-w-full", "min-h-11", "min-w-11", "px-1", "min-[256px]:px-4", "text-sm", "text-center", "[overflow-wrap:anywhere]"]));
    for (const c of [primary, secondary]) expect(c.filter((k) => /^(text-(xs|\[)|whitespace-nowrap|truncate)/.test(k))).toEqual([]);
  });
});

describe("AG-WEB-READY-10-P24 — the Connect row on tablets and desktops", () => {
  // P24: from sm the code field and the Connect button share a row; the field took the button's width away and "CONNECT"
  // broke inside the button ("CONNE" / "CT", iPad Safari, S19). The field now takes the remaining width (it may shrink) and
  // the button keeps its label's width; below sm they stay stacked. Layout tokens only: type, targets and states unchanged.
  const row = COACH_CONNECT.match(/<div className="flex flex-col sm:flex-row gap-3">\s*<input([\s\S]*?)\/>\s*<button type="submit"([^>]*)>([\s\S]*?)<\/button>\s*<\/div>/);

  it("stacked below sm, a row from sm", () => {
    expect(row).not.toBeNull();
    expect(COACH_CONNECT.match(/<div className="flex flex-col sm:flex-row gap-3">/g)).toHaveLength(1);
  });

  it("the code field takes the remaining width from sm and may shrink there; only layout tokens are added to FIELD", () => {
    expect(row![1]).toContain('id="coach-invite-code"');
    expect(row![1]).toContain("className={`${FIELD} sm:min-w-0 sm:flex-1`}");
    expect(COACH_CONNECT.match(/className=\{`\$\{FIELD\}/g)).toHaveLength(1);
    // FIELD itself is unchanged: its 16px type, 44px height and narrow-screen tokens (asserted above), no width cap
    const field = split(COACH_CONNECT.match(/const FIELD =\s*"([^"]*)"/)?.[1]);
    expect(field.filter((k) => /^(sm:|max-w-|basis-|flex-|shrink|grow)/.test(k))).toEqual([]);
    // the field's guards are unchanged
    expect(row![1]).toContain("disabled={!hydrated}");
    expect(row![1]).toContain("readOnly={isPending}");
    expect(row![1]).toContain('aria-describedby="coach-invite-code-hint coach-connect-status"');
  });

  it("the Connect button keeps its label's width from sm; the shared button style itself is not changed", () => {
    expect(row![2]).toBe(" disabled={!hydrated} aria-disabled={blocked || !hydrated} className={`${PRIMARY} sm:shrink-0 disabled:opacity-50`}");
    // PRIMARY is also the reopen link's style: unchanged (no shrink, nowrap or size token was added to it)
    const primary = split(COACH_CONNECT.match(/const PRIMARY =\s*"([^"]*)"/)?.[1]);
    expect(primary.filter((k) => /^(sm:|shrink|whitespace-|truncate|text-ellipsis|overflow-)/.test(k))).toEqual([]);
    expect(COACH_CONNECT).toContain('<a ref={reopenRef} href="/lessons" aria-describedby="coach-connect-status" className={PRIMARY}>{STATUS_COPY.reopen}</a>');
    // both labels and the spinner are unchanged
    expect(row![3]).toContain('{isPending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}');
    expect(row![3]).toContain('{isPending ? "Connecting" : "Connect"}');
  });

  it("no label in the card is cut short, kept on one line by force or hidden to make it fit", () => {
    for (const k of ["whitespace-nowrap", "truncate", "text-ellipsis", "line-clamp-", "overflow-hidden"]) expect(COACH_CONNECT).not.toContain(k);
  });
});

describe("AG-WEB-READY-10-P21 — My Lessons' list and Coach Portal's tiles on the narrowest screens", () => {
  const LESSONS = read("app/(dashboard)/lessons/page.tsx");
  const COACH = read("app/(dashboard)/coach/page.tsx");

  it("a lesson card narrows its padding below 256px, and its text takes the whole line there with the chevron under it", () => {
    expect(LESSONS).toContain('<li key={plan.id} className="relative bg-golf-surface border border-white/5 rounded-4xl p-3 min-[256px]:p-5 sm:p-6 hover:border-golf-green/20 transition-colors group">');
    expect(LESSONS).toContain('<div className="flex flex-wrap min-[256px]:flex-nowrap items-start gap-3 sm:gap-4">');
    expect(LESSONS).toContain('<div className="min-w-0 flex-1 max-[255.98px]:basis-full">');
    expect(LESSONS).toContain('<ChevronRight size={16} className="shrink-0 mt-1 max-[255.98px]:mt-0 max-[255.98px]:ml-auto text-gray-400 group-hover:text-golf-green transition-colors" aria-hidden="true" />');
  });

  it("the coach's name may wrap and the status chip narrows its letter-spacing and padding below 256px; the link, copy and status are unchanged", () => {
    expect(LESSONS).toMatch(/<span className="min-w-0 break-words">\s*From \{\(plan\.coach_id && lessons\.names\.get\(plan\.coach_id\)\) \?\? LESSON_COPY\.yourCoach\}/);
    expect(LESSONS).toContain('<span className={`max-w-full [overflow-wrap:anywhere] text-[10px] font-black uppercase tracking-normal min-[256px]:tracking-widest px-1.5 min-[256px]:px-2 py-0.5 rounded-full border ${');
    expect(LESSONS).toMatch(/<Link\s+href=\{`\/lessons\/\$\{plan\.id\}`\}\s+className="font-black text-white break-words focus:outline-none after:absolute after:inset-0 after:rounded-4xl focus-visible:after:ring-2 focus-visible:after:ring-white"\s*>\s*\{plan\.title\}/);
  });

  it("Coach Portal: each tile's text stays beside its icon while it has 7rem there; the welcome line wraps a long name", () => {
    expect(COACH.match(/<div className="min-w-0 flex-1 basis-28">\s*<p className="font-black text-white uppercase tracking-tight">/g)).toHaveLength(2);
    expect(COACH).toContain('<p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400 mb-10 break-words">');
  });
});

describe("AG-WEB-READY-10-P21 — small text and icon controls on the role pages and in My Bag meet AA contrast", () => {
  // gray-500 on the cards measured about 3.45:1 and slate-600 on the bag about 2.35:1; gray-400 and slate-400 are above 4.5:1
  it.each([["app/(dashboard)/lessons/page.tsx", 1], ["app/(dashboard)/coach/page.tsx", 4], ["app/(dashboard)/admin/page.tsx", 2]] as const)("%s: subtitle, card labels, tile subtitles and the empty state's text are gray-400", (file, n) => {
    const src = read(file);
    expect(src.match(/text-gray-400 mb-(10|2)|text-\[10px\] text-gray-400 mt-0\.5/g)?.length ?? 0).toBeGreaterThanOrEqual(n);
    // no text in a fainter grey (only a decorative, aria-hidden icon may be)
    expect(src.match(/<(p|h[1-6]|span|li|div)\s[^>]*className="[^"]*text-gray-[5-9]00/g) ?? []).toEqual([]);
  });
  it("My Lessons' coach card and lesson area: the Lesson plans heading is gray-400, no text is fainter, and the lesson error panel narrows its padding below 256px", () => {
    expect(COACH_CONNECT).toMatch(/id="lesson-plans-heading"[^>]*className="text-\[10px\] font-bold uppercase tracking-\[0\.2em\] text-gray-400 mb-3 /);
    expect(COACH_CONNECT.match(/<(p|h[1-6]|span|li|div)\s[^>]*className="[^"]*text-gray-[5-9]00/g) ?? []).toEqual([]);
    expect(COACH_CONNECT).toContain('<div className="bg-golf-surface border border-white/5 rounded-5xl py-16 px-3 min-[256px]:px-6 text-center">');
  });
  it("My Bag: the Edit and Remove icons, stat labels, details, counts, the tracked count and the group chevrons are slate-400", () => {
    const bag = read("components/swing/VirtualBag.tsx");
    expect(bag.match(/p-1\.5 text-slate-400 hover:text-(indigo|red)-400/g)).toHaveLength(2);
    for (const t of ['text-[10px] text-slate-400 uppercase tracking-wide">{label}', 'text-[11px] text-slate-400">{club.shaft_flex} flex', 'text-[11px] text-slate-400">{club.loft_deg}', 'text-[11px] text-slate-400">{club.shaft_weight}g',
      'text-xs text-slate-400 italic shrink-0">No data', 'gap-1.5 text-xs text-slate-400">', '<span className="text-xs text-slate-400 ml-0.5">']) expect(bag).toContain(t);
    expect(bag.match(/<Chevron(Right|Down) className="w-3\.5 h-3\.5 shrink-0 text-slate-400" \/>/g)).toHaveLength(2);
  });
});
