import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * AG-WEB-READY-10-P20 — mobile navigation at 200% zoom and narrow screens.
 *
 * The phone/tablet navigation is rendered for real (react-dom/server, drawer closed, as every page opens) for each role and
 * route; the layout's <main> is read from source. These checks pin the contract the browser evidence measures: the role's
 * four destinations plus More in their order, one current page, a 44px target in both tab layouts (a 3 + 2 grid below
 * 256px, one row from 256px), the two-row account header below 220px, the logo-only brand link below 320px, visible focus,
 * the drawer's focus handling, the short-screen mode (only the top bar leaves its fixed place) and <main>'s offsets built
 * from the same sizes as the bars. Actual fit, clipping, overlap, hit testing and focus movement are measured in a real
 * browser by the work order's evidence run; the 256px breakpoint itself comes from measured label widths (the widest role
 * label fits one row from about 252px in the fallback face with the letter-spacing used below 320px).
 */

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (as the other render tests arrange).
(globalThis as Record<string, unknown>).React = React;

const nav = vi.hoisted(() => ({ path: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

import MobileDashboardNavigation from "@/components/navigation/MobileDashboardNavigation";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(path.join(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");
const MOBILE_NAV = read("components/navigation/MobileDashboardNavigation.tsx");
const LAYOUT = read("app/(dashboard)/layout.tsx");

// Independently transcribed (not read back from dashboard-navigation.tsx): each role's four bottom destinations, in order,
// with the full name each tab is announced by and the short label it shows.
const TABS: Record<string, [string, string, string][]> = {
  golfer: [["/dashboard", "Progress Hub", "Progress"], ["/analyze", "Analyze Swing", "Analyze"], ["/bag", "My Bag", "Bag"], ["/goals", "My Goals", "Goals"]],
  coach: [["/coach", "Coach Hub", "Hub"], ["/coach/golfers", "My Golfers", "Golfers"], ["/coach/reviews", "Swing Reviews", "Reviews"], ["/coach/lesson-plans", "Lesson Plans", "Plans"]],
  admin: [["/admin", "Command Center", "Command"], ["/admin/users", "All Users", "Users"], ["/admin/coaches", "Coaches", "Coaches"], ["/admin/swings", "All Swings", "Swings"]],
};
const BADGES: Record<string, [string, string]> = {
  golfer: ["Free", "bg-white/5 border-white/10 text-gray-500"],
  coach: ["Coach Pro", "bg-blue-500/10 border-blue-500/30 text-blue-400"],
  admin: ["Admin", "bg-red-500/10 border-red-500/30 text-red-400"],
};
// AG-WEB-READY-10-P20-A1: the phone and rail expectations are separate. The phone More control's name starts with its visible
// word; the icon-only rail and header menu controls keep their own names.
const PHONE_MORE = "More, open full navigation menu";
const RAIL_MENU = "Open full navigation menu";
const MENU = "Open navigation menu";

function render(role: string, route: string, displayName = "Avery Fairway"): string {
  nav.path = route;
  const [roleLabel, roleBadgeClassName] = BADGES[role]!;
  return renderToStaticMarkup(
    React.createElement(MobileDashboardNavigation, {
      role, displayName, roleLabel, roleBadgeClassName, showUpgradeCallout: role === "golfer",
      userId: "11111111-2222-4333-8444-555555555555", endSessionLineage: null,
    }),
  );
}

type Control = { tag: string; attrs: Record<string, string>; classes: string[]; inner: string };
const attrsOf = (s: string) => Object.fromEntries(Array.from(s.matchAll(/\s([a-zA-Z-]+)="([^"]*)"/g), (m) => [m[1]!, m[2]!]));
/** the <nav> elements with the given name, in document order, with their direct link and button controls */
function navs(html: string, name: string): { classes: string[]; controls: Control[] }[] {
  return Array.from(html.matchAll(new RegExp(`<nav aria-label="${name}" class="([^"]*)"[^>]*>([\\s\\S]*?)</nav>`, "g")), (m) => ({
    classes: m[1]!.split(/\s+/).filter(Boolean),
    controls: Array.from(m[2]!.matchAll(/<(a|button)(\s[^>]*)>([\s\S]*?)<\/\1>/g), (c) => {
      const attrs = attrsOf(c[2]!);
      return { tag: c[1]!, attrs, classes: (attrs.class ?? "").split(/\s+/).filter(Boolean), inner: c[3]! };
    }),
  }));
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
const classesOf = (html: string, open: RegExp) => {
  const m = open.exec(html);
  expect(m, `${open} is in the markup`).not.toBeNull();
  return (attrsOf(m![0]).class ?? "").split(/\s+/).filter(Boolean);
};
/** a class list's values for one utility at one variant ("" = no variant), e.g. values(cls, /^h-\[/, "min-[220px]:") */
function values(classes: string[], utility: RegExp, variant = ""): string[] {
  return classes.filter((c) => c.startsWith(variant) && utility.test(c.slice(variant.length)) && !c.slice(variant.length).includes(":")).map((c) => c.slice(variant.length));
}
const MAIN = (() => {
  const tag = LAYOUT.match(/<main[\s\S]*?>/);
  expect(tag).not.toBeNull();
  return (tag![0].match(/className="([^"]*)"/)?.[1] ?? "").split(/\s+/).filter(Boolean);
})();
const SHORT = "max-md:[@media(max-height:459px)]:";
const FOCUS = ["focus-visible:outline", "focus-visible:outline-2", "focus-visible:-outline-offset-2", "focus-visible:outline-golf-green"];

describe("AG-WEB-READY-10-P20 — the phone tab bar and the tablet rail", () => {
  it.each(Object.keys(TABS))("%s: the four role destinations then More, in order, each announced by its full name", (role) => {
    const [phone, rail] = navs(render(role, TABS[role]![0]![0]), "Primary");
    expect(phone!.classes).toContain("md:hidden");
    expect(rail!.classes).toEqual(expect.arrayContaining(["hidden", "md:flex", "lg:hidden"]));
    for (const [bar, more] of [[phone!, PHONE_MORE], [rail!, RAIL_MENU]] as const) {
      expect(bar.controls.map((c) => [c.tag, c.attrs.href ?? null, c.attrs["aria-label"]])).toEqual([
        ...TABS[role]!.map(([href, full]) => ["a", href, full]),
        ["button", null, more],
      ]);
      expect(bar.controls[4]!.attrs["aria-controls"]).toBe("mobile-nav-drawer");
    }
    // the phone bar shows the short label (and "More"); nothing is added beside them
    expect(phone!.controls.map((c) => textOf(c.inner))).toEqual([...TABS[role]!.map(([, , short]) => short), "More"]);
  });

  it.each([
    ["golfer", "/dashboard", "/dashboard"], ["golfer", "/bag", "/bag"], ["golfer", "/lessons", null],
    ["coach", "/coach/reviews", "/coach/reviews"], ["admin", "/admin/coaches", "/admin/coaches"], ["admin", "/upgrade", null],
  ] as const)("%s on %s: exactly the matching tab is the current page, in the phone bar and the rail", (role, route, current) => {
    for (const bar of navs(render(role, route), "Primary")) {
      const marked = bar.controls.filter((c) => c.attrs["aria-current"] !== undefined);
      expect(marked.map((c) => [c.attrs.href, c.attrs["aria-current"]])).toEqual(current ? [[current, "page"]] : []);
    }
  });

  it.each(Object.keys(TABS))("%s: below 256px the five controls form a 3 + 2 grid; from 256px one row; 44px targets in both", (role) => {
    const [phone] = navs(render(role, TABS[role]![0]![0]), "Primary");
    expect(phone!.classes).toEqual(expect.arrayContaining(["grid", "grid-cols-6", "min-[256px]:flex"]));
    const spans = phone!.controls.map((c) => Number(c.classes.find((k) => /^col-span-\d$/.test(k))?.slice(9)));
    expect(spans).toEqual([2, 2, 2, 3, 3]); // 2+2+2 = 6 columns on the first row, 3+3 on the second; exactly four tabs and More
    for (const c of phone!.controls) {
      // at least 44px wide in every layout; 44px tall in the two-row grid, 64px in one row
      expect(c.classes).toEqual(expect.arrayContaining(["min-w-[44px]", "min-h-11", "min-[256px]:min-h-16"]));
      expect(c.classes).toEqual(expect.arrayContaining(["tracking-wide", "min-[320px]:tracking-widest"]));
      expect(c.classes).not.toContain("tracking-widest");
    }
    // the label keeps the whole cell (no side padding below 320px); truncate only stops a label that did not fit from
    // spilling into its neighbour, and the browser evidence requires every label to be shown whole (no ellipsis)
    for (const c of phone!.controls.slice(0, 4)) expect(c.inner).toMatch(/<span class="truncate max-w-full px-0 min-\[320px\]:px-1">/);
  });

  // AG-WEB-READY-10-P21: the current page now has a mark of its own in ordinary colours too (a bar on the phone tab and the rail
  // item, the drawer link's underline; pinned in web-ready10-p21-mobile-quality.test.tsx and below); the forced-colors marks
  // here are unchanged and still apply only in that mode
  it("in forced-colors mode the current page keeps a mark of its own (tab top bar, rail box, drawer underline), applied only in that mode", () => {
    const [phone, rail] = navs(render("golfer", "/bag"), "Primary");
    for (const c of phone!.controls.slice(0, 4)) expect(c.classes, c.attrs.href).toContain("forced-colors:aria-[current=page]:border-t-2");
    for (const c of rail!.controls.slice(0, 4)) expect(c.classes, c.attrs.href).toContain("forced-colors:aria-[current=page]:border-2");
    // the marks apply only to the element marked aria-current="page" and only in forced-colors mode
    expect(MOBILE_NAV.match(/aria-\[current=page\]:[\w-]+/g)?.sort()).toEqual(["aria-[current=page]:border-2", "aria-[current=page]:border-t-2", "aria-[current=page]:underline"]);
    expect(MOBILE_NAV.match(/(?<!forced-colors:)aria-\[current=page\]:/g)).toBeNull();
    // every drawer destination and Plan & Billing carry the drawer mark
    expect(MOBILE_NAV.match(/\$\{FOCUS_RING\} \$\{CURRENT_DRAWER_FORCED\} \$\{/g)?.length).toBe(2);
    expect(MOBILE_NAV).toContain('const CURRENT_DRAWER_FORCED = "forced-colors:aria-[current=page]:underline";');
    // AG-WEB-READY-10-P21: the ordinary-colour marks are applied by the current item's own branch, never by a variant
    for (const cue of ["CURRENT_TAB_CUE", "CURRENT_RAIL_CUE", "CURRENT_DRAWER_CUE"]) expect(MOBILE_NAV).toContain(`const ${cue} = "`);
    expect(MOBILE_NAV.match(/active \? `text-golf-green [^`]*\$\{CURRENT_(TAB|RAIL|DRAWER)_CUE\}`/g)?.length).toBe(3);
  });

  it("every phone tab, More, the rail's controls and the header menu show a visible focus ring drawn inside the control", () => {
    const html = render("golfer", "/dashboard");
    for (const bar of navs(html, "Primary")) for (const c of bar.controls) expect(c.classes, c.attrs["aria-label"]).toEqual(expect.arrayContaining(FOCUS));
    expect(classesOf(html, new RegExp(`<button[^>]*aria-label="${MENU}"[^>]*>`))).toEqual(expect.arrayContaining(FOCUS));
    // the brand link keeps the browser's own focus ring (its class string is pinned elsewhere): nothing removes it
    expect(classesOf(html, /<a [^>]*href="\/"[^>]*>/).some((c) => /outline-none/.test(c))).toBe(false);
  });
});

describe("AG-WEB-READY-10-P20 — the closed header at narrow widths", () => {
  it("below 220px the account label and badge take a second row under the brand and menu; from 220px one row", () => {
    const html = render("coach", "/coach", "Bartholomew Montgomery-Fairweather");
    const header = classesOf(html, /<header[^>]*>/);
    expect(header).toEqual(expect.arrayContaining(["flex", "flex-wrap", "min-[220px]:flex-nowrap", "content-center", "items-center", "justify-between"]));
    const group = classesOf(html, /<div class="contents [^"]*">/);
    expect(group).toEqual(expect.arrayContaining(["contents", "min-[220px]:flex", "flex-1", "min-w-[8.25rem]"]));
    expect(group).not.toContain("flex"); // its box exists only from 220px (contents below)
    const column = classesOf(html, /<div class="order-last [^"]*">/);
    expect(column).toEqual(expect.arrayContaining(["order-last", "basis-full", "min-[220px]:order-none", "min-[220px]:basis-auto", "items-start", "min-[220px]:items-end", "min-w-0"]));
    // the label and the Coach Pro badge are both inside that column, the menu control is not
    const col = html.slice(html.indexOf('<div class="order-last'), html.indexOf("</div>", html.indexOf('<div class="order-last')));
    expect(col).toContain("Bartholomew Montgomery-Fairweather");
    expect(col).toContain(">Coach Pro</span>");
    expect(col).not.toContain(MENU);
  });

  it("below 320px the logo alone is the brand link (named by the logo's alt text); from 320px the full wordmark", () => {
    const html = render("golfer", "/dashboard");
    const brand = /<a [^>]*href="\/"[^>]*>[\s\S]*?<\/a>/.exec(html)?.[0] ?? "";
    expect(brand).not.toBe("");
    // w-8 (2rem) plus a 0.75rem right margin keeps the logo-only link 44px wide, its left edge in line with the label below
    const logo = classesOf(brand, /<div class="w-8 h-8[^"]*">/);
    expect(logo).toEqual(expect.arrayContaining(["w-8", "h-8", "mr-3", "min-[320px]:mr-0", "shrink-0"]));
    expect(logo.some((c) => /^(mx|ml|-ml)-/.test(c))).toBe(false);
    expect(brand).toContain('alt="SwingProAI"');
    const wordmark = classesOf(brand, /<span class="hidden [^"]*">/);
    expect(wordmark).toEqual(expect.arrayContaining(["hidden", "min-[320px]:block", "truncate", "pr-1"]));
  });

  it("the top bar's height carries the top safe-area inset in addition to its own height (never inside it)", () => {
    const header = classesOf(render("golfer", "/dashboard"), /<header[^>]*>/);
    expect(header).toEqual(expect.arrayContaining(["pt-[env(safe-area-inset-top)]", "h-[calc(6rem+env(safe-area-inset-top))]", "min-[220px]:h-[calc(3.5rem+env(safe-area-inset-top))]"]));
    expect(header).not.toContain("h-14");
    expect(MOBILE_NAV).not.toMatch(/style=\{\{\s*paddingTop: "env\(safe-area-inset-top\)"\s*\}\}\s*>\s*<Link href="\/"/);
  });
});

describe("AG-WEB-READY-10-P20 — <main>'s offsets are the bars' sizes", () => {
  it("the header height and <main>'s --shell-header change at the same width (6rem below 220px, 3.5rem from 220px)", () => {
    const header = classesOf(render("golfer", "/dashboard"), /<header[^>]*>/);
    expect(values(header, /^h-\[calc\(/)).toEqual(["h-[calc(6rem+env(safe-area-inset-top))]"]);
    expect(values(header, /^h-\[calc\(/, "min-[220px]:")).toEqual(["h-[calc(3.5rem+env(safe-area-inset-top))]"]);
    expect(MAIN).toEqual(expect.arrayContaining(["[--shell-header:6rem]", "min-[220px]:[--shell-header:3.5rem]"]));
  });

  it("the tab bar's height (its tabs plus the bottom inset; no border adds to it) and --shell-nav change at the same width", () => {
    const [phone] = navs(render("golfer", "/dashboard"), "Primary");
    expect(phone!.classes.filter((c) => /^(forced-colors:)?(border|border-[trblxy])(-|$)/.test(c) && !c.startsWith("border-white"))).toEqual([]);
    expect(phone!.classes.some((c) => /^(min-)?h-/.test(c))).toBe(false); // height comes from the tabs alone
    expect(phone!.classes).toContain("pb-[env(safe-area-inset-bottom)]");
    // the top line: an inset shadow, and in forced-colors mode (no shadows) an outline; neither takes space
    expect(phone!.classes).toEqual(expect.arrayContaining(["shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]", "forced-colors:outline", "forced-colors:outline-1"]));
    // two rows of min-h-11 (2 x 2.75rem) below 256px; one row of min-h-16 (4rem) from 256px: the grid, the tab heights and
    // --shell-nav all switch at the same 256px
    const tab = navs(render("golfer", "/dashboard"), "Primary")[0]!.controls[0]!.classes;
    expect([phone!.classes.find((c) => c.endsWith(":flex")), tab.find((c) => c.endsWith(":min-h-16"))]).toEqual(["min-[256px]:flex", "min-[256px]:min-h-16"]);
    expect(MAIN).toEqual(expect.arrayContaining(["[--shell-nav:5.5rem]", "min-[256px]:[--shell-nav:4rem]"]));
  });

  it("<main> clears the bars by exactly those sizes plus the safe-area insets; tablet and desktop rules are kept", () => {
    expect(MAIN).toEqual(expect.arrayContaining([
      "pt-[calc(var(--shell-header)+env(safe-area-inset-top))]",
      "pb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]",
      "md:ml-16", "md:pb-[env(safe-area-inset-bottom)]", "lg:ml-64", "lg:pt-0", "lg:pb-0", "flex-1", "min-w-0",
    ]));
    // no other padding rule competes with these, and none depends on the screen height
    expect(MAIN.filter((c) => /^(pt|pb|py|p)-/.test(c))).toEqual(["pt-[calc(var(--shell-header)+env(safe-area-inset-top))]", "pb-[calc(var(--shell-nav)+env(safe-area-inset-bottom))]"]);
    expect(MAIN.some((c) => c.includes("max-height"))).toBe(false);
  });

  it("on short phone screens (under 460px tall) only the top bar leaves its fixed place, scrolling away from the page top", () => {
    const html = render("golfer", "/dashboard");
    expect(classesOf(html, /^<div class="[^"]*">/)).toEqual(["lg:hidden"]);
    expect(classesOf(html, /<header[^>]*>/)).toEqual(expect.arrayContaining(["fixed", `${SHORT}absolute`, "top-0", "inset-x-0"]));
    // the tab bar is fixed at the bottom at every phone size (the menu stays one tap away as More)
    const [phone] = navs(html, "Primary");
    expect(phone!.classes).toEqual(expect.arrayContaining(["fixed", "bottom-0", "inset-x-0"]));
    expect(phone!.classes.some((c) => c.includes("max-height"))).toBe(false);
    // the header's is the only height rule in the navigation (phone only: max-md)
    expect(MOBILE_NAV.match(/\[@media\(max-height:\d+px\)\]/g)).toEqual(["[@media(max-height:459px)]"]);
    expect(MOBILE_NAV).toContain(`${SHORT}absolute`);
  });

  it("the tablet rail starts below the top bar including its inset", () => {
    const [, rail] = navs(render("golfer", "/dashboard"), "Primary");
    expect(rail!.classes).toContain("top-[calc(3.5rem+env(safe-area-inset-top))]");
    expect(rail!.classes).not.toContain("top-14");
  });
});

describe("AG-WEB-READY-10-P20 — the drawer's focus handling and its contents", () => {
  const code = MOBILE_NAV.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("each opener records itself; the drawer focuses its close control when it opens", () => {
    expect(code.match(/onClick=\{openDrawer\}/g)?.length).toBe(3); // header menu, More, rail menu
    expect(code).toContain("openerRef.current = event.currentTarget;");
    expect(code).toMatch(/if \(!isDrawerOpen\) return;\s*const menus = \[headerMenuRef\.current, railMenuRef\.current\];\s*closeButtonRef\.current\?\.focus\(\);/);
    expect(code).toMatch(/ref=\{closeButtonRef\}[\s\S]*aria-label="Close navigation menu"/);
  });

  it("closing returns focus to the opener, else a shown menu control, else (at desktop width) the sidebar; never a hidden or detached node", () => {
    expect(code).toMatch(/return \(\) => \{\s*const opener = openerRef\.current;\s*openerRef\.current = null;/);
    expect(code).toMatch(/const shown = \(el: HTMLElement \| null\): el is HTMLElement => !!el && isShown\(el\);/);
    expect(code).toMatch(/const target = \[opener, \.\.\.menus\]\.find\(shown\) \?\? Array\.from\(document\.querySelectorAll<HTMLElement>\("aside a\[href\], aside button"\)\)\.find\(shown\);\s*target\?\.focus\(\);/);
    expect(code).toMatch(/el\.isConnected && el\.getClientRects\(\)\.length > 0/);
    expect(code).toContain('if (e.key === "Escape") {');
    expect(code).toMatch(/useEffect\(\(\) => \{\s*setIsDrawerOpen\(false\);\s*\}, \[pathname\]\);/);
    // A1: the backdrop and the close control close the drawer where it is (the page then returns to its position)
    expect(code).toMatch(/role="presentation"\s*onClick=\{closeDrawerInPlace\}/);
    expect(code).toMatch(/ref=\{closeButtonRef\}\s*type="button"\s*onClick=\{closeDrawerInPlace\}/);
  });

  it("widening to 1024px closes the drawer, with the original listener methods where change events are missing", () => {
    expect(code).toContain('window.matchMedia("(min-width: 1024px)")');
    expect(code).toMatch(/if \(typeof desktop\.addEventListener === "function"\) \{\s*desktop\.addEventListener\("change", onChange\);\s*return \(\) => desktop\.removeEventListener\("change", onChange\);\s*\}\s*desktop\.addListener\(onChange\);\s*return \(\) => desktop\.removeListener\(onChange\);/);
  });

  it("Tab and Shift+Tab stay among the drawer's shown controls, wrapping from the last to the first and back", () => {
    expect(code).toContain('if (e.key !== "Tab") return;');
    expect(code).toMatch(/Array\.from\(drawer\.querySelectorAll<HTMLElement>\(DRAWER_FOCUSABLE\)\)\.filter\(isShown\)/);
    expect(code).toMatch(/if \(e\.shiftKey \? !inside \|\| active === first : !inside \|\| active === last\) \{\s*e\.preventDefault\(\);\s*\(e\.shiftKey \? last : first\)\.focus\(\);/);
  });

  it("the drawer keeps its account label, every destination with its current page, Plan & Billing and End Session unchanged in meaning", () => {
    expect(MOBILE_NAV).toMatch(/id="mobile-nav-drawer"[\s\S]*\{displayName\}/);
    expect(MOBILE_NAV).toMatch(/\{allItems\.map\(\(item\) => \{[\s\S]*?aria-current=\{active \? "page" : undefined\}[\s\S]*?\{item\.label\}/);
    expect(MOBILE_NAV).toMatch(/href=\{PLAN_AND_BILLING\.href\}\s*aria-current=\{pathname === PLAN_AND_BILLING\.href \? "page" : undefined\}/);
    expect(MOBILE_NAV).toMatch(/<EndSessionForm\s*expectedUserId=\{userId\}\s*expectedSession=\{endSessionLineage\}/);
    expect(MOBILE_NAV).toContain("{SIGN_OUT.label}");
    // the drawer scrolls on its own and narrows its spacing below 220px so labels fit whole at 200% zoom
    expect(MOBILE_NAV).toMatch(/id="mobile-nav-drawer"[\s\S]*?className="[^"]*overflow-y-auto[^"]*"/);
    expect(MOBILE_NAV).toContain('<nav aria-label="Full" className="flex-1 p-2 min-[220px]:p-4 space-y-1">');
  });

  it("no account, role or route source is added: the navigation still renders only the layout's values and the shared model", () => {
    expect(MOBILE_NAV).not.toMatch(/supabase|createClient|fetch\(|useSession|getUser|localStorage|sessionStorage|document\.cookie/);
    expect(MOBILE_NAV).toMatch(/const bottomTabItems = getBottomTabItems\(role\);\s*const allItems = getEffectiveNavItems\(role\);/);
    expect(MOBILE_NAV.match(/href=\{/g)?.length).toBe(5); // tabs, rail, drawer items, upgrade callout, Plan & Billing (the brand link's "/" is a literal)
  });
});

// ============================================================================
// AG-WEB-READY-10-P20-A1 — the phone More control's name; the page stays where it is behind the open drawer
// ============================================================================
describe("AG-WEB-READY-10-P20-A1 — the phone More control is named by its visible word first", () => {
  it.each([["golfer", "/dashboard"], ["golfer", "/lessons"], ["coach", "/coach"], ["admin", "/admin/users"]] as const)(
    "%s on %s: the phone More name starts with its visible \"More\"; the icon-only rail and header menu controls keep theirs",
    (role, route) => {
      const html = render(role, route);
      const [phone, rail] = navs(html, "Primary");
      const phoneButtons = phone!.controls.filter((c) => c.tag === "button");
      expect(phoneButtons).toHaveLength(1);
      const more = phoneButtons[0]!;
      expect(textOf(more.inner)).toBe("More");
      expect(more.attrs["aria-label"]).toBe(PHONE_MORE);
      expect(more.attrs["aria-label"]!.toLowerCase().startsWith(textOf(more.inner).toLowerCase())).toBe(true);
      // icon-only: no visible text, so the name says what the control does
      const railButtons = rail!.controls.filter((c) => c.tag === "button");
      expect(railButtons.map((c) => [c.attrs["aria-label"], textOf(c.inner)])).toEqual([[RAIL_MENU, ""]]);
      const header = new RegExp(`<button[^>]*aria-label="${MENU}"[^>]*>([\\s\\S]*?)</button>`).exec(html);
      expect(header).not.toBeNull();
      expect(textOf(header![1]!)).toBe("");
      expect(new Set([PHONE_MORE, RAIL_MENU, MENU]).size).toBe(3);
      // each opener is a button that reports the drawer it controls and that it is closed
      const headerAttrs = attrsOf(new RegExp(`<button[^>]*aria-label="${MENU}"[^>]*>`).exec(html)![0]);
      for (const attrs of [more.attrs, railButtons[0]!.attrs, headerAttrs]) {
        expect(attrs).toMatchObject({ type: "button", "aria-expanded": "false", "aria-controls": "mobile-nav-drawer" });
      }
    },
  );
});

describe("AG-WEB-READY-10-P20-A1 — the page stays where it is behind the open drawer and comes back after a close in place", () => {
  // No DOM library is installed, so the navigation's own effects run here under a minimal stand-in for React's hooks (state,
  // refs and effects kept between renders; in each commit, as React orders it, the changed layout effects' clean-ups then their
  // set-ups, then the changed passive effects' clean-ups then their set-ups, each in declaration order, and again after a state
  // change made by an effect) against a small stand-in for the page: the root and body elements' inline declarations (longhands
  // with their priority) and style attributes, the window's scroll position, its listeners and the desktop media query. Actual
  // scrolling by wheel, touch and keyboard is measured in a real browser by the work order's evidence run; these checks pin what
  // the lock holds and when the old position may be restored.
  type Kind = "layout" | "passive";
  type Run = () => void | (() => void);
  type Effect = { kind: Kind; deps?: readonly unknown[]; cleanup?: void | (() => void); pending?: Run };
  type Hooks = { useState: (init: unknown) => unknown; useRef: (init: unknown) => unknown; useEffect: (kind: Kind, run: Run, deps?: readonly unknown[]) => void };
  type Props = Parameters<typeof MobileDashboardNavigation>[0];
  const runner: { hooks: Hooks | null } = { hooks: null };
  let Nav: typeof MobileDashboardNavigation;

  beforeAll(async () => {
    vi.resetModules();
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return {
        ...actual,
        default: actual,
        useState: (init: unknown) => runner.hooks!.useState(init),
        useRef: (init: unknown) => runner.hooks!.useRef(init),
        useEffect: (run: Run, deps?: readonly unknown[]) => runner.hooks!.useEffect("passive", run, deps),
        useLayoutEffect: (run: Run, deps?: readonly unknown[]) => runner.hooks!.useEffect("layout", run, deps),
      };
    });
    // loaded as in a browser (a window exists), so the navigation takes its browser hooks
    vi.stubGlobal("window", {});
    Nav = (await import("@/components/navigation/MobileDashboardNavigation")).default;
    vi.unstubAllGlobals();
    vi.doUnmock("react");
  });
  afterEach(() => {
    runner.hooks = null;
    vi.unstubAllGlobals();
    nav.path = "/dashboard";
  });

  function mount(props: Partial<Props> = {}) {
    const slots: unknown[] = [];
    const effects: Effect[] = [];
    let slot = 0;
    let fx = 0;
    let dirty = false;
    runner.hooks = {
      useState(init) {
        const k = slot++;
        if (!(k in slots)) slots[k] = init;
        return [slots[k], (v: unknown) => {
          const next = typeof v === "function" ? (v as (p: unknown) => unknown)(slots[k]) : v;
          if (!Object.is(next, slots[k])) { slots[k] = next; dirty = true; }
        }];
      },
      useRef(init) {
        const k = slot++;
        if (!(k in slots)) slots[k] = { current: init };
        return slots[k];
      },
      useEffect(kind, run, deps) {
        const k = fx++;
        const prev = effects[k];
        const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, j) => !Object.is(d, prev.deps![j]));
        effects[k] = { kind, deps, cleanup: prev?.cleanup, pending: changed ? run : undefined };
      },
    };
    let current: Props = {
      role: "golfer", displayName: "Avery Fairway", roleLabel: "Free", roleBadgeClassName: BADGES.golfer![1],
      showUpgradeCallout: true, userId: "11111111-2222-4333-8444-555555555555", endSessionLineage: null, ...props,
    };
    let tree: unknown = null;
    const cleanUp = (e: Effect) => { if (typeof e.cleanup === "function") { const c = e.cleanup; e.cleanup = undefined; c(); } };
    const commit = () => {
      for (let pass = 0; pass < 10; pass++) {
        dirty = false; slot = 0; fx = 0;
        tree = Nav(current);
        for (const kind of ["layout", "passive"] as const) {
          const due = effects.filter((e) => e.kind === kind && e.pending);
          for (const e of due) cleanUp(e);
          for (const e of due) { const run = e.pending!; e.pending = undefined; e.cleanup = run(); }
        }
        if (!dirty) return;
      }
      throw new Error("the navigation did not settle");
    };
    commit();
    return {
      get tree() { return tree; },
      /** the hooks the navigation registered, by kind */
      kinds: () => effects.map((e) => e.kind),
      /** a new render with these props; `first` runs before it, so what it changes lands in the same commit */
      rerender(next: Partial<Props> = {}, first?: () => void) { first?.(); current = { ...current, ...next }; commit(); },
      act(fn: () => void) { fn(); if (dirty) commit(); },
      unmount() { for (const kind of ["layout", "passive"] as const) for (const e of effects) if (e.kind === kind) cleanUp(e); },
    };
  }

  /** the props of the first element in a rendered tree that matches */
  function find(node: unknown, match: (p: Record<string, unknown>) => boolean): Record<string, unknown> | null {
    if (Array.isArray(node)) {
      for (const n of node) { const f = find(n, match); if (f) return f; }
      return null;
    }
    if (!node || typeof node !== "object" || !("props" in node)) return null;
    const p = (node as { props: Record<string, unknown> }).props;
    return match(p) ? p : find(p.children, match);
  }
  const press = (props: Record<string, unknown> | null, event: unknown = {}) => (props!.onClick as (e: unknown) => void)(event);

  const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  /** the shorthands the navigation sets, by their longhands (a declaration block keeps longhands; a shorthand sets them all) */
  const LONGHANDS: Record<string, readonly string[]> = { overflow: ["overflow-x", "overflow-y"], "overscroll-behavior": ["overscroll-behavior-x", "overscroll-behavior-y"] };
  /**
   * an element's inline declarations as a browser keeps them: longhands in order, each with its priority; setting a shorthand
   * sets its longhands (an existing one in place, without its old priority); a shorthand reads back only when its longhands
   * agree; setting a property adds the style attribute, and a browser keeps it, empty, when its last declaration is removed
   */
  function element(css: string | null, clientWidth: number) {
    const decls = new Map<string, { value: string; important: boolean }>();
    let present = css !== null;
    const put = (name: string, value: string, priority = "") => {
      present = true;
      for (const l of LONGHANDS[name] ?? [name]) {
        if (value === "") decls.delete(l);
        else decls.set(l, { value, important: priority === "important" });
      }
    };
    for (const part of (css ?? "").split(";")) {
      const m = part.match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*(!important)?\s*$/);
      if (m) put(m[1]!, m[2]!, m[3] ? "important" : "");
    }
    const value = (name: string) => {
      const ds = (LONGHANDS[name] ?? [name]).map((l) => decls.get(l));
      const first = ds[0];
      return first && ds.every((d) => d && d.value === first.value && d.important === first.important) ? first.value : "";
    };
    const priority = (name: string) => ((LONGHANDS[name] ?? [name]).every((l) => decls.get(l)?.important) ? "important" : "");
    const api: Record<string, unknown> = {
      getPropertyValue: value,
      getPropertyPriority: priority,
      setProperty: (name: string, v: string, p = "") => put(name, String(v), p),
      removeProperty: (name: string) => { const old = value(name); for (const l of LONGHANDS[name] ?? [name]) decls.delete(l); return old; },
    };
    const style = new Proxy(api, {
      get: (t, k) => (typeof k !== "string" ? undefined : k in t ? t[k] : value(kebab(k))),
      set: (_t, k, v) => { if (typeof k !== "string") return false; put(kebab(k), String(v)); return true; },
    });
    const serialize = () => {
      const out: string[] = [];
      const done = new Set<string>();
      for (const [l, d] of Array.from(decls.entries())) {
        if (done.has(l)) continue;
        const short = Object.keys(LONGHANDS).find((s) => LONGHANDS[s]!.includes(l) && value(s) !== "");
        for (const x of short ? LONGHANDS[short]! : [l]) done.add(x);
        out.push(`${short ?? l}: ${d.value}${d.important ? " !important" : ""};`);
      }
      return out.join(" ");
    };
    return {
      style: style as unknown as CSSStyleDeclaration,
      clientWidth,
      getAttribute: (n: string) => (n === "style" && present ? serialize() : null),
      removeAttribute: (n: string) => {
        if (n !== "style") return;
        present = false;
        decls.clear();
      },
    };
  }
  /** the page under the navigation: its root and body, the window's position and listeners, and the opening control */
  function page(o: { root?: string | null; body?: string | null; y?: number; scrollbar?: number } = {}) {
    const log: string[] = [];
    const root = element(o.root ?? null, 390 - (o.scrollbar ?? 0));
    const body = element(o.body ?? null, 390 - (o.scrollbar ?? 0));
    const listeners = new Map<string, Set<unknown>>();
    const add = (k: string, fn: unknown) => { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k)!.add(fn); };
    const remove = (k: string, fn: unknown) => listeners.get(k)?.delete(fn);
    const mql = {
      matches: false,
      addEventListener: (t: string, fn: unknown) => add(`mql:${t}`, fn),
      removeEventListener: (t: string, fn: unknown) => remove(`mql:${t}`, fn),
      addListener: (fn: unknown) => add("mql:change", fn),
      removeListener: (fn: unknown) => remove("mql:change", fn),
    };
    const win = {
      scrollX: 0,
      scrollY: o.y ?? 0,
      innerWidth: 390,
      matchMedia: () => mql,
      addEventListener: (t: string, fn: unknown) => add(`window:${t}`, fn),
      removeEventListener: (t: string, fn: unknown) => remove(`window:${t}`, fn),
      scrollTo: (a: number | ScrollToOptions, b?: number) => {
        const [x, y, how] = typeof a === "object" ? [a.left ?? win.scrollX, a.top ?? win.scrollY, a.behavior] : [a, b ?? 0, undefined];
        log.push(`scrollTo ${x},${y}${how ? ` ${how}` : ""}`);
        win.scrollX = x;
        win.scrollY = y;
      },
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { documentElement: root, body, activeElement: null, querySelectorAll: () => [] });
    vi.stubGlobal("getComputedStyle", () => ({ visibility: "visible" }));
    const opener = { isConnected: true, getClientRects: () => [{}], focus: () => log.push("focus opener") };
    const live = () => Array.from(listeners.entries()).filter(([, s]) => s.size > 0).map(([k, s]) => `${k} x${s.size}`).sort();
    const fire = (k: string, event: unknown) => { for (const fn of Array.from(listeners.get(k) ?? new Set<unknown>())) (fn as (e: unknown) => void)(event); };
    return { root, body, win, mql, log, opener, live, fire };
  }
  // the phone More control, located by what it is (the control for the drawer that shows "More"), not by the name under test
  const MORE_BUTTON = (p: Record<string, unknown>) => p["aria-controls"] === "mobile-nav-drawer" && find(p.children, (q) => q.children === "More") !== null;
  const open = (m: ReturnType<typeof mount>, pg: ReturnType<typeof page>) => m.act(() => press(find(m.tree, MORE_BUTTON), { currentTarget: pg.opener }));
  const drawerShown = (m: ReturnType<typeof mount>) => find(m.tree, (p) => p.id === "mobile-nav-drawer") !== null;

  it("while open both the root (the page's scroller) and body are held, with one key and one media listener", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    expect(drawerShown(m)).toBe(true);
    expect([pg.root.style.overflow, pg.body.style.overflow]).toEqual(["hidden", "hidden"]);
    expect(pg.root.style.overscrollBehaviorY).toBe("none"); // a drag down over the backdrop at the top does not pull to refresh
    expect(pg.root.style.scrollbarGutter).toBe(""); // no classic scrollbar takes width here, so no gutter is reserved
    expect(pg.live()).toEqual(["mql:change x1", "window:keydown x1"]);
    expect(pg.log).toEqual([]);
  });

  const WAYS: [string, (m: ReturnType<typeof mount>, pg: ReturnType<typeof page>) => void][] = [
    ["the close control", (m) => m.act(() => press(find(m.tree, (p) => p["aria-label"] === "Close navigation menu")))],
    ["the backdrop", (m) => m.act(() => press(find(m.tree, (p) => p.role === "presentation")))],
    ["Escape", (m, pg) => m.act(() => pg.fire("window:keydown", { key: "Escape" }))],
  ];
  it.each(WAYS)("closing by %s returns focus, then the page to where the drawer was opened, and leaves no style attribute behind", (_way, close) => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.scrollY = 0; // the page was moved while the drawer covered it
    close(m, pg);
    expect(drawerShown(m)).toBe(false);
    expect(pg.log).toEqual(["focus opener", "scrollTo 0,900 instant"]); // at once: never animated past other records
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  // AG-WEB-READY-10-P21: a drawer link to the page already shown closes the drawer through the same close in place as the
  // three ways above; every other activation is left to the link and the drawer is left as it was: a change of pathname closes
  // it as before, and on a query or fragment change of the same path it stays open, as it did before P21 (recorded, not changed)
  const ORIGIN = "http://127.0.0.1:3000";
  function findAll(node: unknown, match: (p: Record<string, unknown>) => boolean, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
    if (Array.isArray(node)) { for (const n of node) findAll(n, match, out); return out; }
    if (!node || typeof node !== "object" || !("props" in node)) return out;
    const p = (node as { props: Record<string, unknown> }).props;
    if (match(p)) out.push(p);
    return findAll(p.children, match, out);
  }
  const drawerLinks = (m: ReturnType<typeof mount>) => findAll(find(m.tree, (p) => p.id === "mobile-nav-drawer")?.children, (p) => typeof p.href === "string" && typeof p.onClick === "function");
  /** the click event an activation produces (Enter on a link and a tap both arrive as an unmodified primary-button click) */
  function activation(href: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; button: number }> = {}) {
    const e = {
      defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o,
      currentTarget: { href: `${ORIGIN}${href}`, target: "", hasAttribute: () => false },
      preventDefault() { e.defaultPrevented = true; },
    };
    return e;
  }
  const SAME_PAGE: [string, string, (p: Record<string, unknown>) => boolean][] = [
    ["Progress Hub on Progress Hub", "/dashboard", (p) => p.href === "/dashboard"],
    ["Plan & Billing on Plan & Billing", "/upgrade", (p) => p.href === "/upgrade" && "aria-current" in p],
    ["the Upgrade link on Plan & Billing", "/upgrade", (p) => p.href === "/upgrade" && !("aria-current" in p)],
  ];
  it.each(SAME_PAGE)("P21: %s closes the drawer in place: focus to the opener, then the page to where it was, nothing left behind", (_label, route, which) => {
    nav.path = route;
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.scrollY = 0;
    (pg.win as Record<string, unknown>).location = { href: `${ORIGIN}${route}` };
    const links = drawerLinks(m).filter(which);
    expect(links).toHaveLength(1);
    const e = activation(route);
    m.act(() => press(links[0]!, e));
    expect(e.defaultPrevented).toBe(true); // no navigation
    expect(drawerShown(m)).toBe(false);
    expect(pg.log).toEqual(["focus opener", "scrollTo 0,900 instant"]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it.each([
    ["another page", "/dashboard", "/bag", {}], ["the same page after a query change", "/upgrade?plan=pro", "/upgrade", {}],
    ["the same page after a fragment change", "/dashboard#history", "/dashboard", {}], ["a Ctrl-click (a new tab)", "/dashboard", "/dashboard", { ctrlKey: true }],
    ["a Shift-click (a new window)", "/dashboard", "/dashboard", { shiftKey: true }], ["a middle-button click", "/dashboard", "/dashboard", { button: 1 }],
  ] as const)("P21: %s is left to the link: no default prevented, and the drawer and its hold are left as they were", (_label, shown, href, o) => {
    nav.path = shown.replace(/[?#].*$/, "");
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    (pg.win as Record<string, unknown>).location = { href: `${ORIGIN}${shown}` };
    const link = drawerLinks(m).find((p) => p.href === href);
    expect(link).toBeDefined();
    const e = activation(href, o);
    m.act(() => press(link!, e));
    expect(e.defaultPrevented).toBe(false);
    expect(drawerShown(m)).toBe(true);
    expect(pg.root.style.overflow).toBe("hidden");
    expect(pg.log).toEqual([]);
  });

  it("P21: in ordinary colours the drawer underlines only its current page's link (Plan & Billing included)", () => {
    for (const route of ["/dashboard", "/upgrade"]) {
      nav.path = route;
      const pg = page();
      const m = mount();
      open(m, pg);
      const links = drawerLinks(m);
      const underlined = links.filter((p) => String(p.className).split(/\s+/).includes("underline"));
      expect(underlined.map((p) => [p.href, p["aria-current"]])).toEqual([[route, "page"]]);
      expect(String(underlined[0]!.className).split(/\s+/)).toEqual(expect.arrayContaining(["decoration-2", "underline-offset-4", "forced-colors:aria-[current=page]:underline"]));
      m.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("the inline styles that were there before are put back exactly; a classic scrollbar keeps its gutter while held; an unmoved page is not scrolled", () => {
    const pg = page({ root: "scroll-behavior: smooth;", body: "overflow: auto; padding-right: 3px;", y: 400, scrollbar: 4 });
    const before = [pg.root.getAttribute("style"), pg.body.getAttribute("style")];
    const m = mount();
    open(m, pg);
    expect([pg.root.style.overflow, pg.root.style.scrollbarGutter, pg.body.style.overflow, pg.body.style.paddingRight]).toEqual(["hidden", "stable", "hidden", "3px"]);
    m.act(() => pg.fire("window:keydown", { key: "Escape" }));
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual(before);
    expect(before).toEqual(["scroll-behavior: smooth;", "overflow: auto; padding-right: 3px;"]);
    expect(pg.log).toEqual(["focus opener"]);
  });

  it("a value set on one axis, and an !important one, are put back as they were (longhand and priority), not dropped or downgraded", () => {
    const pg = page({ root: "overflow-x: auto !important; overscroll-behavior-y: contain;", body: "overflow-y: scroll; color: red;", y: 400 });
    const before = [pg.root.getAttribute("style"), pg.body.getAttribute("style")];
    const m = mount();
    open(m, pg);
    // held: both axes hidden on each element, the root's pull-to-refresh off
    expect([pg.root.style.overflow, pg.root.style.overscrollBehaviorY, pg.body.style.overflow]).toEqual(["hidden", "none", "hidden"]);
    m.act(() => pg.fire("window:keydown", { key: "Escape" }));
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual(before);
    expect(before).toEqual(["overflow-x: auto !important; overscroll-behavior-y: contain;", "overflow-y: scroll; color: red;"]);
    expect([pg.root.style.getPropertyPriority("overflow-x"), pg.root.style.getPropertyValue("overflow-y")]).toEqual(["important", ""]);
    expect(pg.log).toEqual(["focus opener"]);
  });

  it("the shown route and account are recorded in the commit that shows them (a layout effect in the browser), before any release reads them", () => {
    page();
    const m = mount();
    expect(m.kinds().filter((k) => k === "layout")).toHaveLength(1);
    expect(MOBILE_NAV).toContain('const useCommitPhaseEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;');
    expect(MOBILE_NAV).toMatch(/useCommitPhaseEffect\(\(\) => \{\s*shownRef\.current = \{ pathname, userId \};\s*\}, \[pathname, userId\]\);/);
  });

  it("a close in place that lands in the same commit as a route change does not bring the old position to the new page", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.scrollY = 0; // the new route starts at its own position
    m.act(() => { pg.fire("window:keydown", { key: "Escape" }); nav.path = "/bag"; });
    expect(drawerShown(m)).toBe(false);
    expect(pg.log.filter((l) => l.startsWith("scrollTo"))).toEqual([]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it("a close in place that lands in the same commit as a different account does not give it the previous account's position", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.scrollY = 0;
    m.rerender({ userId: "99999999-8888-4777-8666-555555555555" }, () => pg.fire("window:keydown", { key: "Escape" }));
    expect(drawerShown(m)).toBe(false);
    expect(pg.log.filter((l) => l.startsWith("scrollTo"))).toEqual([]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it("widening to the desktop layout closes the drawer and releases the hold; the old position (another layout's) is not applied", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.innerWidth = 1024;
    pg.win.scrollY = 380; // where the browser keeps the page in the wider layout
    m.act(() => { pg.mql.matches = true; pg.fire("mql:change", {}); });
    expect(drawerShown(m)).toBe(false);
    expect(pg.log).toEqual(["focus opener"]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it("a close in place after the width changed (a tablet turned, a window resized) keeps the browser's position", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.innerWidth = 767;
    pg.win.scrollY = 640;
    m.act(() => pg.fire("window:keydown", { key: "Escape" }));
    expect(drawerShown(m)).toBe(false);
    expect(pg.log).toEqual(["focus opener"]);
    expect(pg.win.scrollY).toBe(640);
  });

  it("a route change closes the drawer without bringing the old position to the new page", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.win.scrollY = 0; // the new route starts at its own position
    nav.path = "/bag";
    m.rerender();
    expect(drawerShown(m)).toBe(false);
    expect(pg.log.filter((l) => l.startsWith("scrollTo"))).toEqual([]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it("a different account shown under the open drawer never receives the previous account's position", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    m.rerender({ userId: "99999999-8888-4777-8666-555555555555" });
    pg.win.scrollY = 0;
    m.act(() => pg.fire("window:keydown", { key: "Escape" }));
    expect(drawerShown(m)).toBe(false);
    expect(pg.log.filter((l) => l.startsWith("scrollTo"))).toEqual([]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
  });

  it("the account view ending while open (the navigation leaves the page) releases the hold without moving the page", () => {
    const pg = page({ y: 900 });
    const m = mount();
    open(m, pg);
    pg.opener.isConnected = false; // the opener leaves with the navigation
    pg.win.scrollY = 120;
    m.unmount();
    expect(pg.log).toEqual([]);
    expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    expect(pg.live()).toEqual([]);
  });

  it("repeated opens and closes leave one hold at a time and nothing behind", () => {
    const pg = page({ y: 300 });
    const m = mount();
    for (const [, close] of [...WAYS, ...WAYS]) {
      open(m, pg);
      expect(pg.live()).toEqual(["mql:change x1", "window:keydown x1"]);
      expect(pg.root.getAttribute("style")).toBe("overflow: hidden; overscroll-behavior-y: none;");
      close(m, pg);
      expect(pg.live()).toEqual([]);
      expect([pg.root.getAttribute("style"), pg.body.getAttribute("style")]).toEqual([null, null]);
    }
    expect(pg.log.filter((l) => l.startsWith("scrollTo"))).toEqual([]);
    expect(pg.win.scrollY).toBe(300);
  });

  it("the drawer contains its own scroll at either end", () => {
    expect(MOBILE_NAV).toMatch(/id="mobile-nav-drawer"[\s\S]*?className="[^"]*\boverflow-y-auto overscroll-contain\b[^"]*"/);
  });
});
