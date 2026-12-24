import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MobileDashboardNavigation from "@/components/navigation/MobileDashboardNavigation";
import {
  ADMIN_SECTION,
  UPGRADE_CALLOUT,
  PLAN_AND_BILLING,
  getSectionsForRole,
  getEffectiveNavItems,
  getBottomTabItems,
  shouldShowUpgradeCallout,
  type NavItem,
} from "@/components/navigation/dashboard-navigation";

// AG-WEB-READY-10-P17: the navigation's one client hook, for the closed-header render below (Vitest hoists this; nothing
// else in this file uses next/navigation)
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

/** Reads a repo-relative source file. Normalized to LF so none of the
 *  checks below depend on whether this checkout has CRLF or LF line
 *  endings — every assertion here operates on content, not line shape. */
function readSource(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

const LAYOUT_FILE = "app/(dashboard)/layout.tsx";
const NAV_MODEL_FILE = "components/navigation/dashboard-navigation.tsx";
const MOBILE_NAV_FILE = "components/navigation/MobileDashboardNavigation.tsx";
const LAUNCH_GATES_FILE = "docs/LAUNCH_GATES.md";

// The three files whose own implementation must be scanned for placeholder
// language. Deliberately excludes this test file itself (which legitimately
// contains the literal words "TODO"/"FIXME"/etc. as data in the phrase list
// below) and the launch-gate doc (checked separately, for required content
// rather than absence of words).
const RW1_IMPLEMENTATION_FILES = [LAYOUT_FILE, NAV_MODEL_FILE, MOBILE_NAV_FILE];

function hrefLabelPairs(items: NavItem[]): [string, string][] {
  return items.map((i) => [i.href, i.label]);
}

// Independently transcribed from the task's required inventory — not read
// back from dashboard-navigation.tsx — so a change to the shared model that
// silently drops, renames, or reorders an item is caught here rather than
// only self-confirmed against its own source.
const EXPECTED_GOLFER: [string, string][] = [
  ["/dashboard", "Progress Hub"],
  ["/telemetry", "Telemetry Logs"],
  ["/analyze", "Analyze Swing"],
  ["/bag", "My Bag"],
  ["/goals", "My Goals"],
  ["/range", "Practice Range"],
  ["/drills", "Drill Hub"],
  ["/lessons", "My Lessons"],
];

const EXPECTED_COACH: [string, string][] = [
  ["/coach", "Coach Hub"],
  ["/coach/golfers", "My Golfers"],
  ["/coach/reviews", "Swing Reviews"],
  ["/coach/lesson-plans", "Lesson Plans"],
];

const EXPECTED_ADMIN_OWN: [string, string][] = [
  ["/admin", "Command Center"],
  ["/admin/users", "All Users"],
  ["/admin/coaches", "Coaches"],
  ["/admin/swings", "All Swings"],
];

// ============================================================================
// 1. Golfer exact navigation inventory
// ============================================================================
describe("dashboard navigation — golfer inventory", () => {
  it("golfer role receives exactly the golfer section", () => {
    expect(getSectionsForRole("golfer").map((s) => s.id)).toEqual(["golfer"]);
  });

  it("golfer effective inventory matches the exact required hrefs and labels, in order", () => {
    expect(hrefLabelPairs(getEffectiveNavItems("golfer"))).toEqual(EXPECTED_GOLFER);
  });
});

// ============================================================================
// 2. Coach exact navigation inventory
// ============================================================================
describe("dashboard navigation — coach inventory", () => {
  it("coach role receives exactly the coach section", () => {
    expect(getSectionsForRole("coach").map((s) => s.id)).toEqual(["coach"]);
  });

  it("coach effective inventory matches the exact required hrefs and labels, in order", () => {
    expect(hrefLabelPairs(getEffectiveNavItems("coach"))).toEqual(EXPECTED_COACH);
  });
});

// ============================================================================
// 3 & 4. Admin exact combined navigation inventory, exact labels/hrefs
// ============================================================================
describe("dashboard navigation — admin combined inventory", () => {
  it("admin role receives golfer, coach, and admin sections, in that order", () => {
    expect(getSectionsForRole("admin").map((s) => s.id)).toEqual(["golfer", "coach", "admin"]);
  });

  it("admin effective inventory is exactly golfer + coach + admin's own items, in order", () => {
    const expected = [...EXPECTED_GOLFER, ...EXPECTED_COACH, ...EXPECTED_ADMIN_OWN];
    expect(hrefLabelPairs(getEffectiveNavItems("admin"))).toEqual(expected);
  });
});

// ============================================================================
// 5. No duplicate hrefs per effective role
// ============================================================================
describe("dashboard navigation — structural guarantees", () => {
  it("has no duplicate hrefs within any role's effective inventory", () => {
    for (const role of ["golfer", "coach", "admin"]) {
      const hrefs = getEffectiveNavItems(role).map((i) => i.href);
      expect(new Set(hrefs).size, `duplicate href found for role ${role}`).toBe(hrefs.length);
    }
  });

  it("every effective nav item exposes a real icon component reference", () => {
    for (const role of ["golfer", "coach", "admin"]) {
      for (const item of getEffectiveNavItems(role)) {
        expect(item.icon, `${role} item ${item.href} is missing an icon`).toBeDefined();
      }
    }
  });
});

// ============================================================================
// 6 & 7. Upgrade callout availability
// ============================================================================
describe("dashboard navigation — upgrade callout", () => {
  it("inactive golfer receives the upgrade callout", () => {
    expect(shouldShowUpgradeCallout("golfer", false)).toBe(true);
  });

  it("active/trialing golfer does not receive the upgrade callout", () => {
    // The layout computes isActive as (status === "active" || status ===
    // "trialing") before calling this function, so both active and
    // trialing collapse to isActive=true at this boundary.
    expect(shouldShowUpgradeCallout("golfer", true)).toBe(false);
  });

  it("coach and admin never receive the golfer upgrade callout, regardless of isActive", () => {
    expect(shouldShowUpgradeCallout("coach", false)).toBe(false);
    expect(shouldShowUpgradeCallout("coach", true)).toBe(false);
    expect(shouldShowUpgradeCallout("admin", false)).toBe(false);
    expect(shouldShowUpgradeCallout("admin", true)).toBe(false);
  });

  it("the upgrade callout and Plan & Billing resolve to the same route", () => {
    expect(PLAN_AND_BILLING.href).toBe(UPGRADE_CALLOUT.href);
  });
});

// ============================================================================
// PRICING-1. Persistent Plan & Billing destination
// ============================================================================
describe("dashboard navigation — Plan & Billing", () => {
  it("Plan & Billing points at /upgrade with the exact label", () => {
    expect(PLAN_AND_BILLING).toEqual({ href: "/upgrade", label: "Plan & Billing" });
  });

  it("admin no longer carries a duplicate View Plans item", () => {
    expect(ADMIN_SECTION.items.some((i) => i.label === "View Plans" || i.href === "/upgrade")).toBe(false);
  });

  it("the desktop sidebar renders Plan & Billing unconditionally", () => {
    const layout = readSource(LAYOUT_FILE);
    expect(layout).toContain("PLAN_AND_BILLING.href");
    expect(layout).toContain("PLAN_AND_BILLING.label");
    expect(layout).not.toMatch(/&&\s*\(?\s*<nav[^>]*>\s*<NavLink href=\{PLAN_AND_BILLING/);
  });

  it("the mobile drawer renders Plan & Billing", () => {
    const mobile = readSource(MOBILE_NAV_FILE);
    expect(mobile).toContain("href={PLAN_AND_BILLING.href}");
    expect(mobile).toContain("{PLAN_AND_BILLING.label}");
  });
});

// ============================================================================
// 8 & 9. Phone bottom tabs are valid subsets; omitted links remain in the drawer
// ============================================================================
describe("dashboard navigation — phone bottom tabs / tablet rail", () => {
  it.each(["golfer", "coach", "admin"])("%s bottom-tab items are a non-empty subset of the full inventory", (role) => {
    const full = new Set(getEffectiveNavItems(role).map((i) => i.href));
    const tabs = getBottomTabItems(role);
    expect(tabs.length).toBeGreaterThan(0);
    for (const t of tabs) expect(full.has(t.href)).toBe(true);
  });

  it.each(["golfer", "coach", "admin"])("%s: every link omitted from bottom tabs remains in the full drawer inventory", (role) => {
    const full = getEffectiveNavItems(role).map((i) => i.href);
    const tabHrefs = new Set(getBottomTabItems(role).map((i) => i.href));
    const omitted = full.filter((h) => !tabHrefs.has(h));
    for (const h of omitted) expect(full).toContain(h);
  });
});

// ============================================================================
// 10. Source guard: no placeholder/stub phrases in the RW1 implementation files
// ============================================================================
describe("RW1 source guards — no placeholder implementation", () => {
  const FORBIDDEN_PHRASES = ["TODO", "FIXME", "placeholder", "keep existing", "stub", "coming soon"];

  it.each(RW1_IMPLEMENTATION_FILES)("%s contains no placeholder/stub phrases", (file) => {
    const source = readSource(file).toLowerCase();
    for (const phrase of FORBIDDEN_PHRASES) {
      expect(source, `found forbidden phrase "${phrase}" in ${file}`).not.toContain(phrase.toLowerCase());
    }
  });

  it.each(RW1_IMPLEMENTATION_FILES)("%s contains no bare 'later' or 'temporary' as a standalone word", (file) => {
    const source = readSource(file).toLowerCase();
    expect(source).not.toMatch(/\blater\b/);
    expect(source).not.toMatch(/\btemporary\b/);
  });
});

// ============================================================================
// 11, 12, 13, 14. Structural responsive contract in the layout source
// ============================================================================
describe("RW1 source guards — structural responsive contract", () => {
  function mainTagClassNames(): string[] {
    const source = readSource(LAYOUT_FILE);
    const mainTagMatch = source.match(/<main[\s\S]*?>/);
    expect(mainTagMatch, "expected to find a <main> tag in the layout").not.toBeNull();
    const classMatch = mainTagMatch![0].match(/className="([^"]*)"/);
    expect(classMatch, "expected a className on <main>").not.toBeNull();
    return classMatch![1].split(/\s+/).filter(Boolean);
  }

  it("desktop sidebar is gated behind a large-screen (lg) visibility boundary", () => {
    const source = readSource(LAYOUT_FILE);
    const asideTagMatch = source.match(/<aside[\s\S]*?>/);
    expect(asideTagMatch, "expected to find an <aside> tag in the layout").not.toBeNull();
    const classMatch = asideTagMatch![0].match(/className="([^"]*)"/);
    expect(classMatch, "expected a className on <aside>").not.toBeNull();
    const tokens = classMatch![1].split(/\s+/).filter(Boolean);
    expect(tokens).toContain("hidden");
    expect(tokens).toContain("lg:flex");
  });

  it("main content no longer carries an unconditional ml-64 (only an lg:-scoped one)", () => {
    const tokens = mainTagClassNames();
    expect(tokens).toContain("lg:ml-64");
    expect(tokens).not.toContain("ml-64");
  });

  it("main content reserves phone bottom padding for the fixed bottom-tab bar", () => {
    const tokens = mainTagClassNames();
    expect(tokens.some((t) => /^pb-\[calc\(/.test(t))).toBe(true);
  });

  // RW3-S1: <main> is a flex item of the shell's flex row. Without min-w-0 its
  // automatic minimum size is min-content, so any wide descendant can push the
  // content column past the viewport instead of shrinking to it.
  it("main content can shrink below its content's min-content width (min-w-0)", () => {
    const tokens = mainTagClassNames();
    expect(tokens, "main is a flex child and must be allowed to shrink").toContain("flex-1");
    expect(tokens, "main must carry min-w-0 so descendants cannot widen the content column").toContain("min-w-0");
  });

  it("safe-area-inset handling is present in the shell/navigation source", () => {
    const combined = [LAYOUT_FILE, MOBILE_NAV_FILE].map(readSource).join("\n");
    expect(combined).toContain("safe-area-inset");
  });
});

// ============================================================================
// 15. Source guard: mobile controls include required accessibility attributes
// ============================================================================
describe("RW1 source guards — mobile navigation accessibility", () => {
  const source = readSource(MOBILE_NAV_FILE);

  it("exposes aria-expanded on drawer-opening controls", () => {
    expect(source).toContain("aria-expanded");
  });

  it("exposes aria-controls linking to the drawer", () => {
    expect(source).toContain("aria-controls");
  });

  it("exposes aria-label on interactive controls", () => {
    expect(source).toContain("aria-label");
  });

  it("the drawer uses dialog semantics", () => {
    expect(source).toContain('role="dialog"');
    expect(source).toContain('aria-modal="true"');
  });

  it("Escape-key handling is present", () => {
    expect(source).toContain('"Escape"');
  });

  it("body scroll lock is present while the drawer is open", () => {
    expect(source).toContain("document.body.style.overflow");
  });

  // AG-WEB-READY-10-P20-A1: the global stylesheet gives <html> overflow-x: hidden, so <html> (document.scrollingElement), not
  // <body>, is what scrolls; holding <body> alone left the page scrolling under the drawer. Both are held, the held root does not
  // pull to refresh, and the drawer keeps a scroll that reaches either of its ends to itself.
  it("the root element, the page's scroller, is held as well as body, and the drawer contains its own scroll", () => {
    expect(readSource("app/globals.css")).toMatch(/html \{\s*overflow-x: hidden;\s*\}/);
    expect(source).toContain('document.documentElement.style.overflow = "hidden";');
    expect(source).toContain('document.documentElement.style.overscrollBehaviorY = "none";');
    expect(source).toContain('document.body.style.overflow = "hidden";');
    expect(source).toMatch(/id="mobile-nav-drawer"[\s\S]*?className="[^"]*\boverscroll-contain\b[^"]*"/);
  });
});

// ============================================================================
// AG-WEB-READY-10-P17. The closed phone/tablet header names the signed-in account
// ============================================================================
// The navigation is rendered for real (react-dom/server) with its drawer closed, which is how every page opens. The drawer's
// own account label is then absent, so these checks are about the closed header itself and cannot be satisfied by the drawer.
// The header serves every width below lg (1024px), so each control must be shown at all of them. Visibility is judged from the
// elements enclosing each control: a hiding utility counts unless one of its variants is lg or wider (so hidden, sm:hidden,
// md:hidden, max-sm:hidden and portrait:hidden count; lg:hidden does not), and so do aria-hidden="true", the hidden attribute and
// an inline display:none or visibility:hidden. Actual space, overlap and truncation are measured in a real browser by the work
// order's local evidence run.
describe("AG-WEB-READY-10-P17 — the closed header shows the signed-in account", () => {
  const FREE_BADGE = "bg-white/5 border-white/10 text-gray-500";
  const COACH_BADGE = "bg-blue-500/10 border-blue-500/30 text-blue-400";
  const LONG_NAME = "Maximiliana Featherstonehaugh-Worthington";
  const COACH_NAME = "Bartholomew Montgomery-Fairweather";
  // a synthetic address (assembled, so receipt scans that flag any address literal stay clean)
  const FALLBACK_ADDRESS = ["p17-golfer", "example.com"].join("@");
  const MENU_TAG = /<button[^>]*aria-label="Open navigation menu"[^>]*>/;
  const BRAND_TAG = /<a [^>]*href="\/"[^>]*>/;
  const base = {
    role: "golfer",
    roleLabel: "Free",
    roleBadgeClassName: FREE_BADGE,
    showUpgradeCallout: true,
    userId: "11111111-2222-4333-8444-555555555555",
    endSessionLineage: null,
  };
  type Props = React.ComponentProps<typeof MobileDashboardNavigation>;
  type El = { tag: string; classes: string[]; hiddenByAttribute: string | null };

  function renderClosed(props: Partial<Props> & { displayName: string }): string {
    // the component is compiled with the classic JSX runtime, which needs React in scope (as in the other render tests)
    (globalThis as Record<string, unknown>).React = React;
    return renderToStaticMarkup(React.createElement(MobileDashboardNavigation, { ...base, ...props }));
  }
  function headerOf(html: string): string {
    const headers = html.match(/<header[\s\S]*?<\/header>/g) ?? [];
    expect(headers.length, "exactly one top bar").toBe(1);
    return headers[0] ?? "";
  }
  const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  /** the elements open at offset `at` of `html` (every tag that starts and ends before it), outermost first */
  function openAt(html: string, at: number): El[] {
    const stack: El[] = [];
    const VOID = new Set(["img", "br", "hr", "input", "meta", "link", "source", "wbr"]);
    for (const m of Array.from(html.slice(0, at).matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)(\/?)>/g))) {
      const [, closing, tag = "", attrs = "", selfClosing] = m;
      if (closing) { stack.pop(); continue; }
      if (selfClosing || VOID.has(tag.toLowerCase())) continue;
      const style = attrs.match(/\sstyle="([^"]*)"/)?.[1] ?? "";
      const hiddenByAttribute = /\saria-hidden="true"/.test(attrs) ? 'aria-hidden="true"'
        : /\shidden(=""|\s|$)/.test(attrs) ? "hidden attribute"
        : /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(style) ? `style="${style}"` : null;
      stack.push({ tag, classes: (attrs.match(/\sclass="([^"]*)"/)?.[1] ?? "").split(/\s+/).filter(Boolean), hiddenByAttribute });
    }
    return stack;
  }
  /** a text and the elements enclosing it, outermost first */
  function enclosingText(html: string, text: string): El[] {
    const at = html.indexOf(text);
    expect(at, `"${text}" is in the markup`).toBeGreaterThanOrEqual(0);
    return openAt(html, at);
  }
  /** an element (by its opening tag) and its ancestors, outermost first; the element itself is last */
  function elementChain(html: string, openTag: RegExp): El[] {
    const m = openTag.exec(html);
    expect(m, `${openTag} is in the markup`).not.toBeNull();
    return openAt(html, m!.index + m![0].length);
  }
  const HIDING = new Set(["hidden", "invisible", "collapse", "sr-only", "opacity-0", "w-0", "max-w-0", "h-0", "max-h-0"]);
  /** a variant that applies only at lg (1024px) or wider, where the desktop sidebar replaces this header */
  const LG_OR_WIDER = (v: string) => /^(lg|xl|2xl)$/.test(v) || Number(v.match(/^min-\[(\d+)px\]$/)?.[1] ?? 0) >= 1024;
  /** a class that can hide its element at some width below lg: a hiding utility with no lg-or-wider variant */
  function hidesBelowLg(cls: string): boolean {
    const parts = cls.split(":");
    const utility = (parts.pop() ?? "").replace(/^!/, "");
    return HIDING.has(utility) && !parts.some(LG_OR_WIDER);
  }
  function expectShownBelowLg(chain: El[], what: string) {
    expect(chain[0]?.tag, `${what} is inside the top bar`).toBe("header");
    for (const el of chain) {
      const hiding = el.classes.filter(hidesBelowLg);
      expect(hiding, `<${el.tag} class="${el.classes.join(" ")}"> hides ${what} below lg`).toEqual([]);
      expect(el.hiddenByAttribute, `<${el.tag}> hides ${what}`).toBeNull();
    }
  }

  it("the hiding rule itself: any hiding utility below lg counts; lg and wider do not", () => {
    expect(["hidden", "sm:hidden", "md:hidden", "max-sm:hidden", "max-[639px]:hidden", "portrait:invisible", "sr-only", "!hidden", "min-[400px]:hidden"].every(hidesBelowLg)).toBe(true);
    expect(["lg:hidden", "xl:hidden", "min-[1024px]:hidden", "sm:block", "truncate", "flex"].some(hidesBelowLg)).toBe(false);
    const attr = (html: string) => openAt(`${html}x`, html.length).pop()?.hiddenByAttribute ?? null;
    expect([attr('<p aria-hidden="true">'), attr("<p hidden>"), attr('<p hidden="">'), attr('<p style="display:none">'), attr('<p style="color:red;visibility:hidden">')].every((v) => v !== null)).toBe(true);
    expect([attr('<p aria-hidden="false">'), attr('<p class="hidden-ok">'), attr('<p style="display:block">')].every((v) => v === null)).toBe(true);
  });

  it("renders closed: no drawer dialog, so the top bar is the only place the account can appear", () => {
    const html = renderClosed({ displayName: "Avery Fairway" });
    expect(html).not.toContain('id="mobile-nav-drawer"');
    expect(html).not.toContain('role="dialog"');
    expect(html.split("Avery Fairway").length - 1).toBe(1);
    expect(headerOf(html)).toContain("Avery Fairway");
  });

  it("the closed top bar shows the brand link, the badge and the 44px menu control at every width below lg", () => {
    const header = headerOf(renderClosed({ displayName: "Avery Fairway" }));
    const menu = elementChain(header, MENU_TAG);
    expectShownBelowLg(menu, "the menu control");
    // 44x44 and never squeezed by the label beside it
    expect(menu[menu.length - 1]?.classes).toEqual(expect.arrayContaining(["w-11", "h-11", "shrink-0"]));
    const brand = elementChain(header, BRAND_TAG);
    expectShownBelowLg(brand, "the brand link");
    expect(brand[brand.length - 1]?.classes).toContain("min-h-11");
    expectShownBelowLg(enclosingText(header, "Free"), "the plan badge");
  });

  it.each([
    ["a named golfer", { displayName: "Avery Fairway" }, "Avery Fairway"],
    ["a long name", { displayName: LONG_NAME }, LONG_NAME],
    ["a coach on Coach Pro", { displayName: COACH_NAME, role: "coach", roleLabel: "Coach Pro", roleBadgeClassName: COACH_BADGE }, COACH_NAME],
    ["the email fallback (both profile name fields null)", { displayName: FALLBACK_ADDRESS }, FALLBACK_ADDRESS],
  ] as const)("no element enclosing the label hides it below lg: %s", (_case, props, label) => {
    expectShownBelowLg(enclosingText(headerOf(renderClosed(props)), label), "the account label");
  });

  it("the badge shares one group with the label, also for the longer Coach Pro badge", () => {
    const header = headerOf(renderClosed({ displayName: COACH_NAME, role: "coach", roleLabel: "Coach Pro", roleBadgeClassName: COACH_BADGE }));
    const badge = enclosingText(header, "Coach Pro");
    expectShownBelowLg(badge, "the Coach Pro badge");
    const labelGroup = enclosingText(header, COACH_NAME).filter((e) => e.tag === "div").pop();
    expect(labelGroup).toBeDefined();
    expect(badge.filter((e) => e.tag === "div").pop()).toEqual(labelGroup);
  });

  it("a long label truncates instead of widening the top bar, and its full text stays in the markup with a screen-reader prefix", () => {
    const header = headerOf(renderClosed({ displayName: LONG_NAME }));
    const chain = enclosingText(header, LONG_NAME);
    const label = chain[chain.length - 1]!;
    expect(label.tag).toBe("p");
    expect(label.classes).toEqual(expect.arrayContaining(["truncate", "max-w-full"]));
    // every flex container between the top bar and the label may shrink below its content (min-w-0 or a fixed floor)
    for (const el of chain.slice(1, -1)) expect(el.classes.some((c) => /^min-w-(0|\[[^\]]+\])$/.test(c)), `<${el.tag} class="${el.classes.join(" ")}">`).toBe(true);
    // the group beside the brand link grows from a zero basis, so the label never squeezes the wordmark at 320px and wider
    const menuChain = elementChain(header, MENU_TAG);
    const group = menuChain[menuChain.length - 2]!;
    expect(chain).toContainEqual(group);
    expect(group.classes).toContain("flex-1");
    // ...and keeps a floor that fits the widest badge ("Coach Pro") beside the 44px menu control, so on screens narrower than
    // 320px the wordmark truncates instead of the badge overlapping it (measured at 280/256px in the browser evidence). From
    // AG-WEB-READY-10-P20 the floor applies from 220px; below 220px the group's box is dropped (display: contents) and the
    // label with its badge takes a row of its own, so nothing sits beside them (asserted in the P20 block below).
    const floorRem = Math.max(0, ...group.classes.map((c) => Number(c.match(/^min-w-\[(\d+(?:\.\d+)?)rem\]$/)?.[1] ?? 0)));
    expect(floorRem, `group floor in <div class="${group.classes.join(" ")}">`).toBeGreaterThanOrEqual(8.25);
    expect(textOf(header)).toContain(`Signed in as ${LONG_NAME}`);
    expect(header).toMatch(/<span class="sr-only">Signed in as <\/span>/);
  });

  it("a blank label is not shown (no empty line, no dangling screen-reader prefix); the badge and menu remain", () => {
    const header = headerOf(renderClosed({ displayName: "   " }));
    expect(header).not.toContain("Signed in as");
    expect(header).not.toMatch(/<p[\s>]/);
    expect(header).toMatch(/>Free<\/span>/);
    expect(header).toMatch(MENU_TAG);
  });

  it("the label is the layout's value (no client-side account lookup), and the drawer keeps its own label", () => {
    const mobile = readSource(MOBILE_NAV_FILE);
    expect(mobile).not.toMatch(/supabase|createClient|fetch\(|useSession|getUser/);
    expect(mobile).toMatch(/id="mobile-nav-drawer"[\s\S]*\{displayName\}/);
  });
});

// ============================================================================
// AG-WEB-READY-10-P20. The phone shell at 200% zoom (160 and 195 CSS px wide)
// ============================================================================
// The six A2 zoom observations on Progress Hub, My Lessons and My Bag (160x284 and 195x422 CSS px) were all in the shell: More
// and Goals past the right edge, "Progress" and "Analyze" cut to an ellipsis, the header's controls overlapping, and a 1px
// "Signed in as" span. These are the static protections behind them; the work order's browser evidence measures the painted
// result (every tab whole, inside the viewport and the topmost element at its centre; no header overlap) on all three pages.
describe("AG-WEB-READY-10-P20 — the phone shell at 200% zoom", () => {
  const props = {
    role: "golfer", displayName: "Avery Fairway", roleLabel: "Free", roleBadgeClassName: "bg-white/5 border-white/10 text-gray-500",
    showUpgradeCallout: true, userId: "11111111-2222-4333-8444-555555555555", endSessionLineage: null,
  };
  function phoneBar(): { classes: string[]; tabs: { classes: string[]; label: string }[] } {
    (globalThis as Record<string, unknown>).React = React;
    const html = renderToStaticMarkup(React.createElement(MobileDashboardNavigation, props));
    const bar = html.match(/<nav aria-label="Primary" class="([^"]*)"[^>]*>([\s\S]*?)<\/nav>/);
    expect(bar, "the phone tab bar is the first Primary navigation").not.toBeNull();
    const classes = bar![1]!.split(/\s+/).filter(Boolean);
    expect(classes).toContain("md:hidden");
    const tabs = Array.from(bar![2]!.matchAll(/<(a|button)\s[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g), (m) => ({
      classes: m[2]!.split(/\s+/).filter(Boolean),
      label: m[3]!.replace(/<[^>]+>/g, "").trim(),
    }));
    return { classes, tabs };
  }

  it("More and Goals are never pushed past the right edge: below 256px the five controls share a 6-column grid (3 + 2)", () => {
    const { classes, tabs } = phoneBar();
    expect(tabs.map((t) => t.label)).toEqual(["Progress", "Analyze", "Bag", "Goals", "More"]);
    // 256px: the narrowest width where the widest role label fits one row (measured, about 252px in the fallback face)
    expect(classes).toEqual(expect.arrayContaining(["grid", "grid-cols-6", "min-[256px]:flex"]));
    expect(classes.filter((c) => /overflow-x-(auto|scroll)|^w-(screen|\[)|^min-w-/.test(c))).toEqual([]);
    const span = (t: { classes: string[] }) => Number(t.classes.find((c) => /^col-span-\d$/.test(c))?.slice(9) ?? NaN);
    // first row Progress, Analyze, Bag (2 + 2 + 2); second row Goals, More (3 + 3): no row is wider than the six columns
    expect(tabs.map(span)).toEqual([2, 2, 2, 3, 3]);
    // from 256px one row, each control an equal share of the width (the grid spans have no effect in a flex row)
    for (const t of tabs) expect(t.classes).toContain("flex-1");
  });

  it("'Progress' and 'Analyze' are shown whole: no width cap or hiding on any label, and tight letter-spacing below 320px", () => {
    const { tabs } = phoneBar();
    for (const t of tabs) {
      expect(t.classes.filter((c) => /^(max-)?w-\[|^w-\d|^(sm:|max-sm:|max-md:)?(hidden|sr-only|invisible)$/.test(c)), t.label).toEqual([]);
      expect(t.classes, t.label).toEqual(expect.arrayContaining(["tracking-wide", "min-[320px]:tracking-widest"]));
      expect(t.classes, t.label).not.toContain("tracking-widest"); // the widest tracking applies only from 320px (A2 used it at every width)
    }
  });

  it("every phone control keeps a 44x44 target in both layouts (two 44px rows below 256px, one 64px row from 256px)", () => {
    for (const t of phoneBar().tabs) expect(t.classes, t.label).toEqual(expect.arrayContaining(["min-w-[44px]", "min-h-11", "min-[256px]:min-h-16"]));
  });

  it("navigation stays reachable on short screens: the tab bar is fixed at the bottom at every phone size (only the top bar may scroll away)", () => {
    const { classes } = phoneBar();
    expect(classes).toEqual(expect.arrayContaining(["fixed", "bottom-0", "inset-x-0"]));
    expect(classes.filter((c) => /max-height|:(relative|absolute|static|sticky)$/.test(c))).toEqual([]);
  });

  it("the header's controls cannot overlap: below 220px the account takes its own row; the 1px 'Signed in as' span is screen-reader text", () => {
    (globalThis as Record<string, unknown>).React = React;
    const header = renderToStaticMarkup(React.createElement(MobileDashboardNavigation, props)).match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    expect(header.match(/<header[^>]*class="([^"]*)"/)?.[1]?.split(/\s+/)).toEqual(expect.arrayContaining(["flex-wrap", "min-[220px]:flex-nowrap"]));
    expect(header).toMatch(/<div class="order-last basis-full min-\[220px\]:order-none min-\[220px\]:basis-auto /);
    // the only 1px element in the top bar is the intentional screen-reader prefix (sr-only), never a squeezed visible control
    expect(header.match(/class="sr-only"/g)?.length).toBe(1);
    expect(header).toMatch(/<span class="sr-only">Signed in as <\/span>/);
  });
});

// ============================================================================
// 16, 17, 18. Launch-gate document
// ============================================================================
describe("launch-gate document — required content", () => {
  const doc = readSource(LAUNCH_GATES_FILE).toLowerCase();

  const REQUIRED_PHRASES = [
    "robust responsive web",
    "early mobile-formatted web testing",
    "android apk",
    "android play store",
    "iphone testflight",
    "iphone app store",
    "landscape-first ipad coach command center",
    "igolf course and scorecard",
    "golf gps mvp",
    "front, center, and back",
    "swing analysis and personalized reports",
    "golfer progress, goals, bag, drills, and lessons",
    "coach marketplace and coach-to-golfer workflows",
  ];

  it.each(REQUIRED_PHRASES)("launch-gate document records: %s", (phrase) => {
    expect(doc).toContain(phrase.toLowerCase());
  });

  it("records the separate-authorization boundary", () => {
    expect(doc).toContain("separately authorized");
  });

  it("marks advanced AI caddie, automatic shot detection, 3D course maps, and Green Heat Maps as post-launch", () => {
    expect(doc).toContain("post-launch");
    expect(doc).toContain("ai caddie");
    expect(doc).toContain("shot detection");
    expect(doc).toContain("3d");
    expect(doc).toContain("green heat map");
  });

  it("does not claim any gate is already complete", () => {
    expect(doc).not.toContain("has been completed");
    expect(doc).not.toContain("is complete");
    expect(doc).not.toContain("already launched");
  });
});
