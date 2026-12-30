import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import colors from "tailwindcss/colors";

/**
 * AG-WEB-READY-10-P22 — Plan & Billing mobile fit.
 *
 * The fit itself (each amount and its "/ month" inside its own card through 200% enlargement, on narrow phones, across the rail
 * and sidebar transitions and on desktop) is measured in a real browser. These checks pin what that measurement depends on and
 * what the fit change must leave alone:
 *  - every plan card renders its amount followed by exactly one "/ month", in reading order, inside the card that names it;
 *  - the membership decisions are unchanged: paused checkout, the current plan, Manage billing for eligible active, trialing,
 *    past-due and ended accounts, the ineligible account, the notices and the signed-out redirect;
 *  - no billing identifier reaches the markup, and nothing on the page can start checkout; Manage billing stays the one form;
 *  - the layout contract: the price row lets the intact unit move below its amount; narrow widths reduce padding and step the
 *    price and heading type; nothing on the page clips, hides, truncates, splits words, scales with the viewport or sizes by script;
 *  - the checkout-available branch (a test-only override of the hold; the shipped hold itself is A1) keeps the same card layout.
 *
 * AG-WEB-READY-10-P22-A1 — billing readability (F; D2 updated for the ended heading). The rendered contrast and the heading's fit
 * in the production and fallback faces are measured in a real browser; these checks pin what those measurements depend on:
 *  - the plan descriptor, the period, the update note, the Current Plan and paused labels and the footer use the theme grey that
 *    reaches 4.5:1 over the card, the card's faint pill and the page (the ratios are computed here from the theme's own values);
 *  - white names and prices, the green accents and the paused label's inactive treatment stay as they were;
 *  - below 200 CSS px the ended heading reads in sentence case, from 200 in the parent's capitals; its DOM text, size steps,
 *    weight, italic and padding are unchanged, and the live plan heading keeps its capitals at every width.
 *
 * AG-WEB-READY-10-P23 — plan status (B2, B4, D4, E1, F1 and F3 revised; G to J added). The page decides only from a profile row its
 * own read returned:
 *  - a missing row, an explicit query error or a thrown read shows fixed wording and one user-initiated full-page retry of the
 *    fixed /upgrade route, and nothing else: no Free copy, plan card, price, notice, checkout or portal form, and nothing from the
 *    failed read or the query; a restored read shows the real account view again in the same session;
 *  - Next.js control flow and session failures still reach the framework;
 *  - a canceled subscription never marks a plan current: the stale tier's card keeps its inert slot, labelled "Plan ended", and
 *    every valid row keeps its forms and destinations, with checkout held and with it (test-only) available;
 *  - the layout and the page each judge their own read (one may succeed while the other fails); the layout's neutral badge
 *    reaches 4.5:1 on its composited background.
 *
 * No network, no Stripe, no database. Every identifier is synthetic.
 */

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (as the other render tests arrange).
(globalThis as Record<string, unknown>).React = React;

type Profile = { subscription_status: string; subscription_tier: string; role: string; stripe_customer_id: string | null };

/** P23: how a profile read answers: its row (or no row when the profile is null), an explicit query error, PostgREST's no-row
 * error, a rejection, a throw while the query is built, a rejection carrying Next.js control flow, the row together with a query
 * error, or a value that is not a row */
type Answer = "row" | "error" | "no-row" | "throw" | "build-throw" | "signal" | "row-and-error" | "not-a-row";

const state = vi.hoisted(() => ({
  session: { user: { id: "user_TEST_P22_0001" } } as { user: { id: string; email?: string }; access_token?: string } | null,
  profile: null as Record<string, unknown> | null,
  /** every profile read the page makes: table, columns and filter */
  reads: [] as string[],
  /** null: the shipped hold; true: the checkout-available branch, for E only */
  checkout: null as boolean | null,
  /** P23: each read's answer by the columns it selects ("*": every read); unset: the row */
  answers: {} as Record<string, "row" | "error" | "no-row" | "throw" | "build-throw" | "signal" | "row-and-error" | "not-a-row">,
  /** P23: the value a "signal" answer rejects with */
  signal: null as unknown,
  /** P23: session verification or client construction fails with this value */
  sessionThrow: undefined as unknown,
  clientThrow: undefined as unknown,
  /** P23: the failure details a failed read carries; none may reach the markup */
  leak: { message: "p23-leak-message: relation users", code: "P23LEAK", details: "p23-leak-details", hint: "p23-leak-hint" },
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/billing/checkout-availability", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/billing/checkout-availability")>();
  return {
    ...actual,
    get CHECKOUT_AVAILABLE(): boolean {
      return state.checkout ?? actual.CHECKOUT_AVAILABLE;
    },
  };
});

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  // P23: the layout's navigation (rendered around the page in I) reads the route
  usePathname: () => "/upgrade",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined, back: () => undefined }),
}));

vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => {
    if (state.sessionThrow !== undefined) throw state.sessionThrow;
    return state.session;
  },
  createClient: async () => {
    if (state.clientThrow !== undefined) throw state.clientThrow;
    return {
      from: (table: string) => ({
        select: (columns: string) => ({
          eq: (column: string, value: string) => {
            const answer = state.answers[columns] ?? state.answers["*"] ?? "row";
            if (answer === "build-throw") {
              state.reads.push(`${table}|${columns}|${column}=${value}`);
              throw new TypeError(`p23-thrown while the query is built: ${state.leak.message}`);
            }
            return {
              single: async () => {
                state.reads.push(`${table}|${columns}|${column}=${value}`);
                if (answer === "throw") throw Object.assign(new Error(`p23-thrown ${state.leak.message}`), { code: state.leak.code });
                if (answer === "signal") throw state.signal;
                if (answer === "error") return { data: null, error: { ...state.leak } };
                if (answer === "row-and-error") return { data: state.profile ? { ...state.profile } : null, error: { ...state.leak } };
                if (answer === "not-a-row") return { data: "p23-not-a-row", error: null };
                if (answer === "no-row")
                  return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "The result contains 0 rows", hint: null } };
                return { data: state.profile ? { ...state.profile } : null, error: null };
              },
            };
          },
        }),
      }),
    };
  },
}));

import UpgradePage from "@/app/(dashboard)/upgrade/page";
import DashboardLayout from "@/app/(dashboard)/layout";
import { CHECKOUT_AVAILABLE } from "@/lib/billing/checkout-availability";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UPGRADE = "app/(dashboard)/upgrade/page.tsx";
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (rel: string) =>
  read(rel).replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ").replace(/\{\/\*[\s\S]*?\*\/\}/g, " ");

const USER_ID = "user_TEST_P22_0001";
const CUSTOMER = "cus_TEST_P22_SYNTHETIC";
const PAUSED_MESSAGE =
  "New memberships are temporarily paused while we update our plans. Your free account, swing analysis, and history are unaffected.";
const PLANS = [
  { id: "par", name: "Par", price: "$7.99", target: "Entry Membership", features: [] as string[] },
  { id: "birdie", name: "Birdie", price: "$14.99", target: "Putting Membership", features: ["AI putting stroke analysis", "Putting practice suggestions"] },
  { id: "eagle", name: "Eagle", price: "$24.99", target: "Full Membership", features: ["Everything in Birdie"] },
] as const;

const unescape = (s: string) => s.replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
/** the visible text of rendered markup, in document order, one entry per text run */
const texts = (html: string) =>
  html
    .split(/<[^>]+>/)
    .map((s) => unescape(s).trim())
    .filter(Boolean);
const tokens = (cls: string) => cls.split(/\s+/).filter(Boolean);
/** class tokens that would clip, hide, truncate, split words or scale (any variant prefix) */
const forbidden = (ts: string[]) =>
  ts.filter((t) =>
    /^(overflow-|truncate$|text-ellipsis$|text-clip$|line-clamp-|break-|hyphens-|hidden$|invisible$|sr-only$|scale-|transform|zoom)/.test(t.slice(t.lastIndexOf(":") + 1)),
  );

/** the complete <div>…</div> that starts at `start` (div elements are counted; other tags pass through) */
function divAt(html: string, start: number): string {
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  throw new Error("unbalanced markup");
}

/** each plan's card: the card element (the grid child) that holds the plan's heading */
function cardsOf(html: string): (string | null)[] {
  const grid = html.indexOf('<div class="grid ');
  if (grid < 0) return PLANS.map(() => null);
  const gridHtml = divAt(html, grid);
  return PLANS.map((plan) => {
    const h = gridHtml.search(new RegExp(`<h3 [^>]*>${plan.name}</h3>`));
    if (h < 0) return null;
    // the grid's direct child that contains the heading
    let start = gridHtml.indexOf("<div", "<div".length);
    while (start >= 0) {
      const card = divAt(gridHtml, start);
      if (start <= h && h < start + card.length) return card;
      start = gridHtml.indexOf("<div", start + card.length);
    }
    return null;
  });
}

/** the price row of a card: the element holding the amount followed directly by its period */
const PRICE_ROW = /<div class="([^"]*)"[^>]*><span class="([^"]*)"[^>]*>([^<]*)<\/span><span class="([^"]*)"[^>]*>([^<]*)<\/span><\/div>/g;

async function render(profile: Partial<Profile> | null, searchParams: Record<string, string | string[]> = {}): Promise<string> {
  state.profile = profile === null ? null : { subscription_status: "none", subscription_tier: "none", role: "golfer", stripe_customer_id: null, ...profile };
  const element = await UpgradePage({ searchParams });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  state.session = { user: { id: USER_ID } };
  state.profile = null;
  state.reads = [];
  state.checkout = null;
  state.answers = {};
  state.signal = null;
  state.sessionThrow = undefined;
  state.clientThrow = undefined;
});

// ─── A. Every price is whole and belongs to its own card ──────────────────────

describe("P22 — A. plan prices", () => {
  it("A1. checkout stays held in the shipped code", async () => {
    const shipped = await vi.importActual<typeof import("@/lib/billing/checkout-availability")>("@/lib/billing/checkout-availability");
    expect(shipped.CHECKOUT_AVAILABLE).toBe(false);
    expect(CHECKOUT_AVAILABLE).toBe(false);
  });

  for (const [label, profile] of [
    ["a free golfer", {}],
    ["an ended subscription", { subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER }],
    ["an active subscription without a customer (ineligible)", { subscription_status: "active", subscription_tier: "eagle" }],
  ] as [string, Partial<Profile>][]) {
    it(`A2. ${label}: three cards, each with its own unbroken amount and exactly one "/ month" after it`, async () => {
      const html = await render(profile);
      expect(html.match(/\/ month/g)).toHaveLength(3);
      const cards = cardsOf(html);
      cards.forEach((card, i) => {
        const plan = PLANS[i]!;
        expect(card, plan.name).not.toBeNull();
        const rows = Array.from(card!.matchAll(PRICE_ROW));
        expect(rows, plan.name).toHaveLength(1);
        const [, , , amount, , period] = rows[0]!;
        expect(amount).toBe(plan.price);
        expect(period).toBe("/ month");
        expect(card!.match(/\/ month/g), plan.name).toHaveLength(1);
        // no other plan's price is in this card
        for (const other of PLANS) if (other.id !== plan.id) expect(card!.includes(`>${other.price}<`), `${plan.name} holds ${other.price}`).toBe(false);
      });
    });
  }

  it("A3. the visible copy, tier order and reading order are the page's, word for word", async () => {
    const html = await render({});
    const expected = ["Choose Your Plan", "Unlock Your Game", PAUSED_MESSAGE];
    for (const plan of PLANS)
      expected.push(plan.name, plan.target, plan.price, "/ month", ...plan.features, "Plan details are being updated.", "Temporarily unavailable");
    expected.push("Secured by Stripe");
    expect(texts(html)).toEqual(expected);
  });

  it("A4. the paused state: no checkout control, three unavailable plans, one accessible paused status", async () => {
    const html = await render({});
    expect(html).not.toContain("/api/stripe/checkout");
    expect(html).not.toMatch(/name="plan"/);
    expect(html).not.toMatch(/Get (Par|Birdie|Eagle)/);
    expect(html).not.toContain("<form");
    expect(html.match(/aria-disabled="true"[^>]*>Temporarily unavailable</g)).toHaveLength(3);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`role="status"[^>]*>${PAUSED_MESSAGE.replace(/[.,]/g, "\\$&")}</div>`));
  });
});

// ─── B. Membership states are unchanged ───────────────────────────────────────

describe("P22 — B. membership states", () => {
  /** the one Manage billing form: a POST to the portal route holding a submit button */
  const MANAGE = /<form method="POST" action="\/api\/stripe\/portal"[^>]*><button type="submit"[^>]*>/g;

  const LIVE: [string, Partial<Profile>, string, string][] = [
    ["active", { subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER }, "Birdie", "Active"],
    ["trialing", { subscription_status: "trialing", subscription_tier: "eagle", stripe_customer_id: CUSTOMER }, "Eagle", "Free trial"],
    ["past due", { subscription_status: "past_due", subscription_tier: "par", stripe_customer_id: CUSTOMER }, "Par", "Payment past due. Update your payment method in Manage billing."],
    ["active on a tier the page does not sell", { subscription_status: "active", subscription_tier: "coach_pro", stripe_customer_id: CUSTOMER }, "Your plan", "Active"],
  ];
  for (const [label, profile, title, detail] of LIVE) {
    it(`B1. ${label}: the management panel with its plan and status, Manage billing, and no plan cards`, async () => {
      const html = await render(profile);
      const t = texts(html);
      const at = t.indexOf("Plan & Billing");
      expect(at).toBeGreaterThan(-1);
      expect(t.slice(at, at + 4)).toEqual(["Plan & Billing", title, detail, "Manage billing"]);
      expect(html.match(MANAGE)).toHaveLength(1);
      expect(html.match(/<form/g)).toHaveLength(1);
      expect(html).not.toContain("/ month");
      expect(html).not.toMatch(/<h3 /);
      expect(html).not.toContain("Your subscription has ended");
    });
  }

  it("B2. ended: the panel says the subscription has ended, Manage billing stays, and the cards return with the old plan's inert slot reading \"Plan ended\", never current (P23)", async () => {
    const html = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const t = texts(html);
    const at = t.indexOf("Plan & Billing");
    expect(t.slice(at, at + 3)).toEqual(["Plan & Billing", "Your subscription has ended", "Manage billing"]);
    expect(html.match(MANAGE)).toHaveLength(1);
    const [par, birdie, eagle] = cardsOf(html);
    expect(birdie).toContain(">Plan ended<");
    expect(html).not.toContain("Current Plan");
    expect(birdie).not.toContain("aria-disabled");
    for (const card of [par, eagle]) expect(card).toMatch(/aria-disabled="true"[^>]*>Temporarily unavailable</);
  });

  it("B3. ineligible (active without a customer, or a blank customer): no panel, no form, the cards with the plan marked current", async () => {
    for (const customer of [null, "   "]) {
      const html = await render({ subscription_status: "active", subscription_tier: "eagle", stripe_customer_id: customer });
      expect(html).not.toContain("Plan &amp; Billing");
      expect(html).not.toContain("<form");
      const [par, birdie, eagle] = cardsOf(html);
      expect(eagle).toContain(">Current Plan<");
      for (const card of [par, birdie]) expect(card).toContain(">Temporarily unavailable<");
    }
  });

  it("B4. a free golfer: no panel, three unavailable plans (P23: a missing profile is no longer shown as free; see G)", async () => {
    const html = await render({});
    expect(html).not.toContain("Plan &amp; Billing");
    expect(html.match(/>Temporarily unavailable</g)).toHaveLength(3);
    expect(html).not.toContain("Current Plan");
    expect(html).toContain(PAUSED_MESSAGE);
  });

  it("B5. an administrator sees no live-checkout badge while checkout is held", async () => {
    const html = await render({ role: "admin" });
    expect(html).not.toContain("Checkout links are live Stripe sessions");
  });

  it("B6. the page reads one profile row by the session's user, with the same columns", async () => {
    await render({});
    expect(state.reads).toEqual([`users|subscription_status, subscription_tier, role, stripe_customer_id|id=${USER_ID}`]);
  });

  it("B7. a signed-out visitor is sent to sign in before any profile read", async () => {
    state.session = null;
    await expect(render({})).rejects.toThrow("redirect:/login");
    expect(state.reads).toEqual([]);
  });

  it("B8. no billing or account identifier reaches the markup", async () => {
    for (const profile of [
      { subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER },
      { subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER },
    ]) {
      const html = await render(profile);
      for (const s of [CUSTOMER, "cus_", USER_ID, "stripe_customer_id", "subscription_status"]) expect(html, s).not.toContain(s);
    }
  });
});

// ─── C. Notices ───────────────────────────────────────────────────────────────

describe("P22 — C. notices", () => {
  const notices = (html: string) => Array.from(html.matchAll(/role="status"[^>]*>([^<]*)<\/div>/g), (m) => unescape(m[1]!));

  it("C1. a billing notice and a checkout notice render as a second status after the paused one; billing wins when both are given", async () => {
    expect(notices(await render({}, { billing: "unavailable" }))).toEqual([PAUSED_MESSAGE, "Billing management is unavailable right now. Please try again shortly."]);
    expect(notices(await render({}, { checkout: "paused" }))).toEqual([PAUSED_MESSAGE, "Checkout did not start: new memberships are paused. You have not been charged."]);
    expect(notices(await render({}, { billing: "auth-unavailable", checkout: "paused" }))).toEqual([PAUSED_MESSAGE, "We couldn't confirm your session. Please try again shortly."]);
  });

  it("C2. unknown keys and repeated parameters render no notice", async () => {
    const cases: Record<string, string | string[]>[] = [{ checkout: "<script>x</script>" }, { billing: "nope" }, { checkout: ["paused", "paused"] }, { billing: ["unavailable"] }];
    for (const params of cases) {
      const html = await render({}, params);
      expect(notices(html)).toEqual([PAUSED_MESSAGE]);
      expect(html).not.toContain("<script>x</script>");
    }
  });
});

// ─── D. The fit contract the browser measurements depend on ──────────────────

describe("P22 — D. layout contract", () => {
  it("D1. the price row lets the intact unit move below its amount; at tablet and small desktop widths it always sits below", async () => {
    const html = await render({});
    const rows = Array.from(html.matchAll(PRICE_ROW));
    expect(rows).toHaveLength(3);
    for (const [, row, amountCls, , periodCls] of rows) {
      // the row wraps (the unit moves below its amount when space runs out) and stacks from md until xl
      expect(tokens(row!)).toEqual(expect.arrayContaining(["flex", "flex-wrap", "md:flex-col", "xl:flex-row"]));
      // neither the amount nor the unit ever breaks inside itself; the amount steps down below 200 CSS px
      expect(tokens(amountCls!)).toEqual(expect.arrayContaining(["whitespace-nowrap", "font-mono", "text-2xl", "min-[200px]:text-4xl"]));
      expect(tokens(periodCls!)).toEqual(expect.arrayContaining(["whitespace-nowrap", "text-sm"]));
      for (const cls of [row!, amountCls!, periodCls!]) expect(forbidden(tokens(cls)), cls).toEqual([]);
    }
  });

  it("D2. narrow widths reduce the page and card padding; ordinary phone and desktop widths keep the parent's spacing", async () => {
    const html = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const open = (re: RegExp) => tokens(html.match(re)?.[1] ?? "");
    const wrap = open(/^<div class="([^"]*)"><div class="max-w-6xl mx-auto">/);
    expect(wrap).toEqual(expect.arrayContaining(["px-3", "min-[256px]:px-6", "py-10"]));
    expect(wrap).not.toContain("px-6");
    const card = open(/<div class="(relative bg-golf-surface [^"]*)">/);
    for (const t of ["p-3", "min-[200px]:p-4", "min-[320px]:p-8", "rounded-3xl", "min-[320px]:rounded-5xl", "flex", "flex-col"]) expect(card, t).toContain(t);
    const panel = open(/<div class="(max-w-xl mx-auto mb-12 [^"]*)">/);
    for (const t of ["p-3", "min-[200px]:p-4", "min-[320px]:p-8", "rounded-3xl", "min-[320px]:rounded-5xl"]) expect(panel, t).toContain(t);
    // the parent's fixed p-8 and rounded-5xl apply only from 320 CSS px
    for (const box of [card, panel]) for (const t of ["p-8", "rounded-5xl"]) expect(box, t).not.toContain(t);
    const h2s = Array.from(html.matchAll(/<h2 class="([^"]*)"/g), (m) => tokens(m[1]!));
    const h3s = Array.from(html.matchAll(/<h3 class="([^"]*)"/g), (m) => tokens(m[1]!));
    expect(h2s).toHaveLength(1);
    expect(h3s).toHaveLength(3);
    // P22-A1: the ended heading reads in sentence case below 200 CSS px and in capitals from 200
    for (const h2 of h2s) expect(h2).toEqual(expect.arrayContaining(["text-base", "min-[220px]:text-xl", "min-[280px]:text-2xl", "pr-[0.12em]", "italic", "normal-case", "min-[200px]:uppercase"]));
    for (const h3 of h3s) expect(h3).toEqual(expect.arrayContaining(["text-xl", "min-[200px]:text-2xl", "italic", "uppercase"]));
    for (const h of [...h2s, ...h3s]) expect(h.filter((t) => /^(min-\[\d+px\]:)?text-(base|xl|2xl)$/.test(t)).length, h.join(" ")).toBe(h2s.includes(h) ? 3 : 2);
    // the title steps down below 200 CSS px and keeps the parent's sizes above; the italic overhang is padded on its right
    const h1 = open(/<h1 class="([^"]*)"/);
    expect(h1).toEqual(expect.arrayContaining(["text-2xl", "min-[200px]:text-4xl", "md:text-6xl", "pr-[0.12em]", "italic", "uppercase"]));
    expect(h1.filter((t) => /^((min-\[\d+px\]|md):)?text-\d?xl$/.test(t))).toHaveLength(3);
    // the plan grid's columns are unchanged
    expect(tokens(html.match(/<div class="(grid [^"]*)">/)?.[1] ?? "").sort()).toEqual(["gap-6", "grid", "grid-cols-1", "md:grid-cols-3"]);
    // the live-subscription heading steps the same way as the ended one (P22-A1: and keeps its capitals at every width)
    const live = await render({ subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const liveH2 = Array.from(live.matchAll(/<h2 class="([^"]*)">Birdie<\/h2>/g), (m) => tokens(m[1]!));
    expect(liveH2).toEqual([h2s[0]!.filter((t) => t !== "normal-case").map((t) => (t === "min-[200px]:uppercase" ? "uppercase" : t))]);
  });

  it("D3. nothing on the page clips, hides, truncates, splits words, scales with the viewport or sizes by script", () => {
    const src = code(UPGRADE);
    // every class the page sets: no clipping, hiding, truncation, word splitting, scaling or viewport-unit sizes
    const classValues = Array.from(src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g), (m) => m[1] ?? m[2] ?? "");
    expect(classValues.length).toBeGreaterThan(20);
    for (const v of classValues) {
      expect(forbidden(tokens(v)), v).toEqual([]);
      expect(v, "viewport units").not.toMatch(/\d(\.\d+)?[dsl]?v(w|h|min|max)\b/);
    }
    // no inline style and no sizing by script: the page stays a server component
    for (const banned of [/\bstyle=\{/, /^\s*["']use client["']/m, /\buse(Layout)?Effect\b/, /\bResizeObserver\b/, /\bmatchMedia\b/, /\bvisualViewport\b/, /\bclamp\(/])
      expect(src, String(banned)).not.toMatch(banned);
  });

  it("D4. the interactive and disabled controls keep their 44px minimum height and names", async () => {
    const ended = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const button = ended.match(/<button type="submit" class="([^"]*)">[\s\S]*?<\/button>/);
    expect(button).not.toBeNull();
    expect(tokens(button![1]!)).toEqual(expect.arrayContaining(["w-full", "min-h-[44px]"]));
    expect(texts(button![0]!)).toEqual(["Manage billing"]);
    const free = await render({});
    expect(free.match(/<div aria-disabled="true" class="[^"]*min-h-\[44px\][^"]*">Temporarily unavailable<\/div>/g)).toHaveLength(3);
    // the paused and current-plan labels keep an inset from their borders
    const pills = Array.from(free.matchAll(/<div aria-disabled="true" class="([^"]*)">Temporarily unavailable<\/div>/g), (m) => tokens(m[1]!));
    expect(pills).toHaveLength(3);
    for (const p of pills) expect(p).toContain("px-3");
    // P23: the current-plan slot (an ineligible active account's own plan) and the ended plan's slot keep the same inset
    const ineligible = await render({ subscription_status: "active", subscription_tier: "eagle" });
    for (const [html, label] of [[ineligible, "Current Plan"], [ended, "Plan ended"]] as const) {
      const slot = html.match(new RegExp(`<div class="([^"]*)">${label}</div>`));
      expect(tokens(slot?.[1] ?? ""), label).toEqual(expect.arrayContaining(["w-full", "px-3", "text-center"]));
    }
  });
});

// ─── E. The checkout-available branch (a test-only override; the shipped hold is A1) ──

describe("P22 — E. checkout available", () => {
  it("E1. each card keeps its one whole price and offers its own plan; the current plan stays marked; the admin badge shows", async () => {
    state.checkout = true;
    const html = await render({ role: "admin" });
    expect(html).toContain("Admin View — Checkout links are live Stripe sessions");
    expect(html).not.toContain(PAUSED_MESSAGE);
    const cards = cardsOf(html);
    cards.forEach((card, i) => {
      const plan = PLANS[i]!;
      expect(card, plan.name).not.toBeNull();
      const rows = Array.from(card!.matchAll(PRICE_ROW));
      expect(rows, plan.name).toHaveLength(1);
      expect(rows[0]![3]).toBe(plan.price);
      expect(rows[0]![5]).toBe("/ month");
      expect(card!.match(/<form /g), plan.name).toHaveLength(1);
      expect(card).toContain(`<form method="POST" action="/api/stripe/checkout" class="w-full"><input type="hidden" name="plan" value="${plan.id}"/>`);
      expect(card).toMatch(new RegExp(`<button type="submit" class="min-h-\\[44px\\] [^"]*">Get ${plan.name}</button>`));
    });
    const ended = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const [par, birdie, eagle] = cardsOf(ended);
    // P23: the ended plan's card keeps its inert slot, now reading "Plan ended"; it is never turned into a purchase control
    expect(birdie).toContain(">Plan ended<");
    expect(ended).not.toContain("Current Plan");
    expect(birdie).not.toContain("<form");
    expect(par).toContain(">Get Par<");
    expect(eagle).toContain(">Get Eagle<");
    expect(ended.match(/action="\/api\/stripe\/portal"/g)).toHaveLength(1);
    // the current plan stays marked for an account whose plan is live (an active subscription without a customer)
    const ineligible = await render({ subscription_status: "active", subscription_tier: "eagle" });
    const [ipar, ibirdie, ieagle] = cardsOf(ineligible);
    expect(ieagle).toContain(">Current Plan<");
    expect(ieagle).not.toContain("<form");
    expect(ipar).toContain(">Get Par<");
    expect(ibirdie).toContain(">Get Birdie<");
    expect(ineligible).not.toContain("/api/stripe/portal");
  });
});

// ─── F. P22-A1 — readable labels, and the ended heading at the narrowest widths ──

/** WCAG 2 relative luminance and contrast ratio of sRGB colours; `over` composites a translucent colour on an opaque one */
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c: number[]) =>
  c
    .map((v) => v / 255)
    .map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
    .reduce((sum, s, i) => sum + [0.2126, 0.7152, 0.0722][i]! * s, 0);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const over = (top: number[], alpha: number, under: number[]) => top.map((v, i) => alpha * v + (1 - alpha) * under[i]!);
/** a colour of the app's theme, read from its Tailwind configuration */
const theme = (name: string) => read("tailwind.config.ts").match(new RegExp(`"${name}":\\s*"(#[0-9A-Fa-f]{6})"`))?.[1] ?? "";

const READABLE = "text-gray-400";
const DIMMER = /^text-gray-(500|600|700|800|900|950)$/;

describe("P22-A1 — F. readability", () => {
  it("F1. the descriptor, period, update note, Current Plan, Plan ended and paused labels and the footer use the readable grey", async () => {
    const ended = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const free = await render({});
    // P23: "Current Plan" is shown for a live plan (an active subscription without a customer); an ended plan reads "Plan ended"
    const ineligible = await render({ subscription_status: "active", subscription_tier: "eagle" });
    for (const html of [free, ended, ineligible]) {
      cardsOf(html).forEach((card, i) => {
        const plan = PLANS[i]!;
        expect(card, plan.name).not.toBeNull();
        const descriptor = card!.match(new RegExp(`<p class="([^"]*)">${plan.target}</p>`));
        expect(tokens(descriptor?.[1] ?? ""), `${plan.name} descriptor`).toContain(READABLE);
        const rows = Array.from(card!.matchAll(PRICE_ROW));
        expect(rows, plan.name).toHaveLength(1);
        expect(tokens(rows[0]![4]!), `${plan.name} period`).toContain(READABLE);
        const note = card!.match(/<li class="([^"]*)">Plan details are being updated\.<\/li>/);
        expect(tokens(note?.[1] ?? ""), `${plan.name} update note`).toContain(READABLE);
        const control = card!.match(/<div (?:aria-disabled="true" )?class="([^"]*)">(Current Plan|Plan ended|Temporarily unavailable)<\/div>/);
        expect(control, `${plan.name} control`).not.toBeNull();
        expect(tokens(control![1]!), `${plan.name} ${control![2]}`).toContain(READABLE);
      });
      const footer = html.match(/<p class="([^"]*)">Secured by Stripe<\/p>/);
      expect(tokens(footer?.[1] ?? ""), "footer").toContain(READABLE);
    }
    // P23: the ended account's old plan reads "Plan ended" (never current); a live plan is marked current; the free golfer's
    // plans are all paused
    const controls = (html: string) => cardsOf(html).map((c) => c?.match(/>(Current Plan|Plan ended|Temporarily unavailable)</)?.[1]);
    expect(controls(ended)).toEqual(["Temporarily unavailable", "Plan ended", "Temporarily unavailable"]);
    expect(controls(ineligible)).toEqual(["Temporarily unavailable", "Temporarily unavailable", "Current Plan"]);
    expect(controls(free)).toEqual(["Temporarily unavailable", "Temporarily unavailable", "Temporarily unavailable"]);
    // no dimmer grey is left anywhere on the page
    const all = Array.from(code(UPGRADE).matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g), (m) => tokens(m[1] ?? m[2] ?? "")).flat();
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((t) => DIMMER.test(t.slice(t.lastIndexOf(":") + 1)))).toEqual([]);
  });

  it("F2. that grey reaches 4.5:1 over the card, the card's faint pill and the page, computed from the theme's own values", () => {
    const card = theme("golf-surface"), page = theme("golf-dark");
    expect(card).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(page).toMatch(/^#[0-9A-Fa-f]{6}$/);
    const backgrounds = { card: rgb(card), pill: over([255, 255, 255], 0.05, rgb(card)), page: rgb(page) };
    for (const [name, bg] of Object.entries(backgrounds)) expect(contrast(rgb(colors.gray[400]), bg), name).toBeGreaterThanOrEqual(4.5);
    // the greys the labels used before fall short on the same backgrounds
    expect(contrast(rgb(colors.gray[500]), backgrounds.card)).toBeLessThan(4.5);
    expect(contrast(rgb(colors.gray[500]), backgrounds.pill)).toBeLessThan(4.5);
    expect(contrast(rgb(colors.gray[600]), backgrounds.card)).toBeLessThan(4.5);
    expect(contrast(rgb(colors.gray[700]), backgrounds.page)).toBeLessThan(4.5);
  });

  it("F3. white names and prices, the green accents and the inactive treatment of the paused label are kept", async () => {
    const free = await render({});
    const ended = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    for (const html of [free, ended]) {
      cardsOf(html).forEach((card, i) => {
        const plan = PLANS[i]!;
        expect(tokens(card!.match(/<h3 class="([^"]*)">/)?.[1] ?? ""), plan.name).toContain("text-white");
        const row = Array.from(card!.matchAll(PRICE_ROW))[0]!;
        expect(row[3]).toBe(plan.price);
        expect(tokens(row[2]!), plan.price).toEqual(expect.arrayContaining(["text-white", "font-black", "font-mono"]));
        for (const icon of Array.from(card!.matchAll(/<svg [^>]*class="([^"]*)"/g), (m) => tokens(m[1]!))) expect(icon, plan.name).toContain("text-golf-green");
      });
      const paused = Array.from(html.matchAll(/<div aria-disabled="true" class="([^"]*)">Temporarily unavailable<\/div>/g), (m) => tokens(m[1]!));
      expect(paused.length).toBeGreaterThan(0);
      for (const p of paused) {
        expect(p).toEqual(expect.arrayContaining(["cursor-not-allowed", "bg-white/5", "border", "border-white/10", READABLE]));
        expect(p.filter((t) => /^text-(white|golf-green)$/.test(t))).toEqual([]);
      }
      expect(tokens(html.match(/<div class="(inline-flex [^"]*)"><svg [^>]*>[\s\S]*?<\/svg>Choose Your Plan<\/div>/)?.[1] ?? "")).toContain("text-golf-green");
      expect(tokens(html.match(/<div role="status" class="([^"]*)">New memberships are temporarily paused/)?.[1] ?? "")).toContain("text-golf-green");
    }
    // P23: the live plan's "Current Plan" slot and the ended plan's "Plan ended" slot share the same inert treatment
    const ineligible = await render({ subscription_status: "active", subscription_tier: "eagle" });
    const current = ineligible.match(/<div class="([^"]*)">Current Plan<\/div>/);
    expect(tokens(current?.[1] ?? "")).toEqual(expect.arrayContaining(["bg-white/5", "border-white/10", READABLE]));
    const endedSlot = ended.match(/<div class="([^"]*)">Plan ended<\/div>/);
    expect(endedSlot?.[1]).toBe(current?.[1]);
    expect(tokens(ended.match(/<p class="([^"]*)">Plan &amp; Billing<\/p>/)?.[1] ?? "")).toContain("text-golf-green");
    expect(tokens(ended.match(/<button type="submit" class="([^"]*)">/)?.[1] ?? "")).toEqual(expect.arrayContaining(["bg-golf-green", "text-golf-dark"]));
  });

  it("F4. the ended heading reads in sentence case below 200 CSS px and in capitals from 200; the live heading is unchanged", async () => {
    const ended = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const h = Array.from(ended.matchAll(/<h2 class="([^"]*)">([^<]*)<\/h2>/g));
    expect(h).toHaveLength(1);
    // the DOM text is the parent's; only its displayed case changes, by width
    expect(h[0]![2]).toBe("Your subscription has ended");
    expect(tokens(h[0]![1]!)).toEqual([
      "text-base", "min-[220px]:text-xl", "min-[280px]:text-2xl", "font-black", "italic", "tracking-tighter",
      "normal-case", "min-[200px]:uppercase", "text-white", "mt-3", "pr-[0.12em]",
    ]);
    for (const status of ["active", "trialing", "past_due"]) {
      const live = await render({ subscription_status: status, subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
      expect(live.match(/<h2 class="([^"]*)">Birdie<\/h2>/)?.[1], status).toBe(
        "text-base min-[220px]:text-xl min-[280px]:text-2xl font-black italic tracking-tighter uppercase text-white mt-3 pr-[0.12em]",
      );
    }
    // the case step belongs to the ended heading alone, at a width where the page already steps its padding and title
    const src = code(UPGRADE);
    expect(src.match(/\bnormal-case\b/g)).toHaveLength(1);
    expect(src.match(/min-\[200px\]:uppercase/g)).toHaveLength(1);
    expect(src).toMatch(/\bmin-\[200px\]:p-4\b/);
    expect(src).toMatch(/\bmin-\[200px\]:text-4xl\b/);
  });
});

// ─── G. P23 — a profile read that fails ───────────────────────────────────────

const FAILED = "We couldn't load your plan.";
const PAGE_COLUMNS = "subscription_status, subscription_tier, role, stripe_customer_id";
const LAYOUT_COLUMNS = "full_name, display_name, subscription_status, subscription_tier, role";
/** a row a failed read must never be decided from: an administrator with a live paid plan and a customer */
const PAID: Partial<Profile> = { subscription_status: "active", subscription_tier: "eagle", role: "admin", stripe_customer_id: CUSTOMER };
/** what the failure view never shows: plan, price, membership, notice, billing or checkout copy and controls */
const NOT_IN_FAILURE = [
  "Free", "free", "Par", "Birdie", "Eagle", "$", "/ month", "Current Plan", "Plan ended", "Temporarily unavailable", "Manage billing",
  "subscription", "Choose Your Plan", "Unlock Your Game", "Secured by Stripe", "Admin View", "/api/stripe", "checkout", "portal",
  'role="status"', "<form", "<button", "<input", "<script", "<meta", "http-equiv",
];
/** nothing from the failed read, the query or the account's identifiers */
const LEAKS = () => [
  state.leak.message, state.leak.code, state.leak.details, state.leak.hint, "p23-thrown", "p23-not-a-row", "PGRST116", "users", "stripe_customer_id",
  "subscription_status", "subscription_tier", USER_ID, CUSTOMER, "cus_",
];

/** the failure view: exactly its fixed text, one alert, one retry link to the fixed route, and nothing else */
function expectPlanUnavailable(html: string) {
  expect(texts(html)).toEqual(["Plan & Billing", FAILED, "Try again"]);
  expect(html.match(/role="alert"[^>]*>We couldn&#x27;t load your plan\.</g)).toHaveLength(1);
  const links = Array.from(html.matchAll(/<a\b[^>]*>/g), (m) => m[0]);
  expect(links).toHaveLength(1);
  const link = links[0]!.match(/^<a href="([^"]*)" class="([^"]*)">$/);
  expect(link?.[1]).toBe("/upgrade");
  expect(tokens(link?.[2] ?? "")).toEqual(expect.arrayContaining(["inline-flex", "items-center", "min-h-[44px]"]));
  expect(html).toMatch(/<a href="\/upgrade" class="[^"]*">Try again<\/a>/);
  for (const s of NOT_IN_FAILURE) expect(html, s).not.toContain(s);
  expect(LEAKS().filter((s) => html.includes(s))).toEqual([]);
  // the title uses the page's own heading steps, which fit from 160 CSS px; nothing clips, hides or truncates
  const h1 = tokens(html.match(/<h1 class="([^"]*)"/)?.[1] ?? "");
  expect(h1).toEqual(expect.arrayContaining(["text-2xl", "min-[200px]:text-4xl", "md:text-6xl", "pr-[0.12em]"]));
  for (const cls of Array.from(html.matchAll(/class="([^"]*)"/g), (m) => m[1]!)) expect(forbidden(tokens(cls)), cls).toEqual([]);
}

describe("P23 — G. a profile read that fails", () => {
  const CASES: [string, Answer, Partial<Profile> | null][] = [
    ["a missing row (no data and no error)", "row", null],
    ["no row, as PostgREST reports it", "no-row", PAID],
    ["an explicit query error", "error", PAID],
    ["a rejected read", "throw", PAID],
    ["a read that throws while it is built", "build-throw", PAID],
    ["a row returned together with a query error (the row is never used)", "row-and-error", PAID],
    ["a value that is not a row", "not-a-row", PAID],
  ];
  for (const [label, answer, profile] of CASES) {
    it(`G1. ${label}: the fixed wording, one retry of /upgrade, and no plan, price, notice, form or detail of the failure`, async () => {
      state.answers = { "*": answer };
      expectPlanUnavailable(await render(profile));
      expect(state.reads).toEqual([`users|${PAGE_COLUMNS}|id=${USER_ID}`]);
    });
  }

  it("G2. query parameters are neither reflected nor turned into notices: the failure view is the same for every URL", async () => {
    state.answers = { "*": "error" };
    const plain = await render(PAID);
    const cases: Record<string, string | string[]>[] = [
      { billing: "unavailable" }, { checkout: "processing" }, { checkout: "existing-subscription" },
      { billing: "auth-unavailable", checkout: "paused" }, { checkout: "<script>x</script>" }, { billing: ["unavailable", "x"] },
    ];
    for (const params of cases) expect(await render(PAID, params), JSON.stringify(params)).toBe(plain);
  });

  it("G3. the retry is a plain link (a full page load of the fixed route, made only when pressed); nothing retries by itself", async () => {
    state.answers = { "*": "throw" };
    const html = await render(PAID);
    expect(html).not.toMatch(/<script|<meta|http-equiv|refresh|onload|autofocus/i);
    const src = code(UPGRADE);
    expect(src).not.toMatch(/from "next\/link"|useRouter|router\.|location\.|setTimeout|setInterval|revalidate|<meta/);
    expect(src.match(/<a href="\/upgrade"/g)).toHaveLength(1);
    expect(src).not.toMatch(/^\s*["']use client["']/m);
  });

  it("G4. a restored read shows the real account view again in the same session, with no sign-in", async () => {
    const accounts: Partial<Profile>[] = [
      {},
      { subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER },
      { subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER },
    ];
    for (const profile of accounts) {
      state.reads = [];
      state.answers = {};
      // the account view before any read failed
      const before = await render(profile);
      state.answers = { "*": "error" };
      expectPlanUnavailable(await render(profile));
      state.answers = {};
      const restored = await render(profile);
      // the restored view is that same view, byte for byte
      expect(restored).toBe(before);
      expect(restored).not.toContain(FAILED.replace("'", "&#x27;"));
      expect(state.reads).toEqual(Array(3).fill(`users|${PAGE_COLUMNS}|id=${USER_ID}`));
    }
    expect(texts(await render(accounts[1]!))).toContain("Your subscription has ended");
    expect(texts(await render(accounts[2]!)).slice(0, 8)).toEqual(expect.arrayContaining(["Birdie", "Active", "Manage billing"]));
  });

  it("G5. Next.js control flow raised during the read, and session or client failures, reach the framework unchanged", async () => {
    for (const digest of ["NEXT_REDIRECT;replace;/login;307;", "NEXT_NOT_FOUND", "DYNAMIC_SERVER_USAGE"]) {
      const signal = Object.assign(new Error("p23 framework signal"), { digest });
      state.signal = signal;
      state.answers = { "*": "signal" };
      await expect(render(PAID), digest).rejects.toBe(signal);
    }
    state.answers = {};
    state.reads = [];
    const verification = new Error("p23 verification unavailable");
    state.sessionThrow = verification;
    await expect(render(PAID)).rejects.toBe(verification);
    state.sessionThrow = undefined;
    const client = new Error("p23 client unavailable");
    state.clientThrow = client;
    await expect(render(PAID)).rejects.toBe(client);
    expect(state.reads).toEqual([]);
  });

  it("G6. with checkout available (test-only), the failure view is the same: no checkout form and no live-checkout badge", async () => {
    state.answers = { "*": "error" };
    const held = await render(PAID);
    state.checkout = true;
    const available = await render(PAID);
    expect(available).toBe(held);
    expectPlanUnavailable(available);
  });

  it("G8. on short screens (the shell's own 459 px height step) the spacing tightens so the message starts on the first screen; the retry's transparent border is what forced colours paint as its outline", async () => {
    state.answers = { "*": "error" };
    const html = await render(PAID);
    const classOf = (re: RegExp) => tokens(html.match(re)?.[1] ?? "");
    expect(classOf(/^<div class="([^"]*)"/)).toEqual(expect.arrayContaining(["py-10", "[@media(max-height:459px)]:py-4"]));
    expect(classOf(/<p role="alert" class="([^"]*)"/)).toEqual(expect.arrayContaining(["mt-8", "[@media(max-height:459px)]:mt-4"]));
    expect(classOf(/<a href="\/upgrade" class="([^"]*)"/)).toEqual(
      expect.arrayContaining(["mt-6", "[@media(max-height:459px)]:mt-4", "border", "border-transparent", "min-h-[44px]"]),
    );
    // the heading keeps the page's own size steps; only spacing follows the height step the shell uses for its short-screen header
    expect(classOf(/<h1 class="([^"]*)"/)).toEqual(expect.arrayContaining(["text-2xl", "min-[200px]:text-4xl", "md:text-6xl"]));
    expect(read("components/navigation/MobileDashboardNavigation.tsx")).toContain("[@media(max-height:459px)]");
  });

  it("G7. account switching: the next account's failed read shows nothing of the previous account; its restored read shows its own", async () => {
    const OTHER = "user_TEST_P23_0002";
    const ended = { subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER };
    expect(await render(ended)).toContain("Your subscription has ended");
    state.session = { user: { id: OTHER } };
    state.answers = { "*": "error" };
    const failed = await render(ended);
    expectPlanUnavailable(failed);
    expect(failed).not.toContain(OTHER);
    state.answers = {};
    const own = await render({});
    expect(own.match(/>Temporarily unavailable</g)).toHaveLength(3);
    expect(own).not.toContain("Your subscription has ended");
    expect(state.reads).toEqual([`users|${PAGE_COLUMNS}|id=${USER_ID}`, `users|${PAGE_COLUMNS}|id=${OTHER}`, `users|${PAGE_COLUMNS}|id=${OTHER}`]);
  });
});

// ─── H. P23 — an ended plan is never current ──────────────────────────────────

describe("P23 — H. an ended plan is never current", () => {
  const MANAGE = /<form method="POST" action="\/api\/stripe\/portal"[^>]*><button type="submit"[^>]*>/g;
  for (const customer of [CUSTOMER, null]) {
    const who = customer ? "with an eligible customer" : "without a customer";
    it(`H1. canceled with tier none, ${who}: no plan is marked current or ended; three unavailable plans; Manage billing only for a former subscriber`, async () => {
      const html = await render({ subscription_status: "canceled", subscription_tier: "none", stripe_customer_id: customer });
      expect(html).not.toContain("Current Plan");
      expect(html).not.toContain("Plan ended");
      expect(html.match(/>Temporarily unavailable</g)).toHaveLength(3);
      expect(html.match(MANAGE)?.length ?? 0).toBe(customer ? 1 : 0);
      expect(html.includes("Your subscription has ended")).toBe(customer !== null);
    });
    for (const tier of ["par", "birdie", "eagle"] as const) {
      it(`H2. canceled with the stale tier ${tier}, ${who}: that card's inert slot reads "Plan ended"; nothing is current, live or purchasable`, async () => {
        const html = await render({ subscription_status: "canceled", subscription_tier: tier, stripe_customer_id: customer });
        cardsOf(html).forEach((card, i) => {
          const plan = PLANS[i]!;
          expect(card, plan.name).not.toBeNull();
          if (plan.id === tier) {
            expect(card, plan.name).toMatch(/<div class="[^"]*">Plan ended<\/div>/);
            expect(card, plan.name).not.toMatch(/aria-disabled|<form|<button/);
          } else expect(card, plan.name).toMatch(/aria-disabled="true"[^>]*>Temporarily unavailable</);
        });
        expect(html).not.toContain("Current Plan");
        expect(html.match(/>Plan ended</g)).toHaveLength(1);
        const t = texts(html);
        for (const s of ["Active", "Free trial", "Your plan", "Payment past due. Update your payment method in Manage billing."]) expect(t, s).not.toContain(s);
        expect(html).not.toMatch(/<h2 [^>]*>(Par|Birdie|Eagle)<\/h2>/);
        expect(html.match(MANAGE)?.length ?? 0).toBe(customer ? 1 : 0);
        expect(html.includes("Your subscription has ended")).toBe(customer !== null);
        for (const s of [CUSTOMER, "cus_", USER_ID]) expect(html, s).not.toContain(s);
      });
    }
  }

  it("H3. a pending cancellation (the subscription stays active until its period ends) is still the live plan; only canceled has ended", async () => {
    const pending = await render({ subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    const t = texts(pending);
    const at = t.indexOf("Plan & Billing");
    expect(t.slice(at, at + 4)).toEqual(["Plan & Billing", "Birdie", "Active", "Manage billing"]);
    expect(pending).not.toMatch(/ended/i);
    const canceled = await render({ subscription_status: "canceled", subscription_tier: "birdie", stripe_customer_id: CUSTOMER });
    expect(canceled).toContain("Your subscription has ended");
    expect(texts(canceled)).not.toContain("Active");
  });

  /** every form on the page: its destination, and for checkout the plan it sends */
  const forms = (html: string) =>
    Array.from(html.matchAll(/<form method="POST" action="([^"]*)"[^>]*>(?:<input type="hidden" name="plan" value="([^"]*)"\/>)?/g), (m) =>
      m[2] ? `${m[1]}#${m[2]}` : m[1]!,
    );
  const PORTAL = "/api/stripe/portal";
  const BUY = { par: "/api/stripe/checkout#par", birdie: "/api/stripe/checkout#birdie", eagle: "/api/stripe/checkout#eagle" };
  const ALL = [BUY.par, BUY.birdie, BUY.eagle];
  // [account, row, forms while checkout is held, forms with checkout available (test-only)] — the parent's forms for every valid row
  const ROWS: [string, Partial<Profile>, string[], string[]][] = [
    ["a free golfer", {}, [], ALL],
    ["an administrator", { role: "admin" }, [], ALL],
    ["active with a customer", { subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL]],
    ["trialing with a customer", { subscription_status: "trialing", subscription_tier: "eagle", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL]],
    ["past due with a customer", { subscription_status: "past_due", subscription_tier: "par", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL]],
    ["active on a tier the page does not sell", { subscription_status: "active", subscription_tier: "coach_pro", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL]],
    ["active without a customer", { subscription_status: "active", subscription_tier: "eagle" }, [], [BUY.par, BUY.birdie]],
    ["active with a blank customer", { subscription_status: "active", subscription_tier: "eagle", stripe_customer_id: "   " }, [], [BUY.par, BUY.birdie]],
    ["past due without a customer", { subscription_status: "past_due", subscription_tier: "birdie" }, [], [BUY.par, BUY.eagle]],
    ["canceled, tier none, with a customer", { subscription_status: "canceled", subscription_tier: "none", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL, ...ALL]],
    ["canceled, tier none, without a customer", { subscription_status: "canceled", subscription_tier: "none" }, [], ALL],
    ["canceled, stale par, with a customer", { subscription_status: "canceled", subscription_tier: "par", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL, BUY.birdie, BUY.eagle]],
    ["canceled, stale birdie, without a customer", { subscription_status: "canceled", subscription_tier: "birdie" }, [], [BUY.par, BUY.eagle]],
    ["canceled, stale eagle, with a customer", { subscription_status: "canceled", subscription_tier: "eagle", stripe_customer_id: CUSTOMER }, [PORTAL], [PORTAL, BUY.par, BUY.birdie]],
    ["no status with a stored tier", { subscription_status: "none", subscription_tier: "birdie" }, [], [BUY.par, BUY.eagle]],
  ];
  for (const [label, row, held, available] of ROWS) {
    it(`H4. ${label}: the same forms and destinations, with checkout held and with it available`, async () => {
      expect(forms(await render(row))).toEqual(held);
      state.checkout = true;
      expect(forms(await render(row))).toEqual(available);
    });
  }
});

// ─── I. P23 — the layout and the page each judge their own read ───────────────

const EMAIL = "p23-golfer@example.invalid";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = `${b64({ alg: "none" })}.${b64({ sub: USER_ID, session_id: "p23-session", exp: 4_000_000_000 })}.synthetic`;

/** one request: the dashboard layout around the page, each making its own profile read */
async function renderShell(profile: Partial<Profile> & { display_name?: string | null }, answers: Record<string, Answer>) {
  state.session = { user: { id: USER_ID, email: EMAIL }, access_token: TOKEN };
  state.profile = { subscription_status: "none", subscription_tier: "none", role: "golfer", stripe_customer_id: null, display_name: "Avery Fairway", full_name: null, ...profile };
  state.answers = answers;
  const page = await UpgradePage({ searchParams: {} });
  const shell = await DashboardLayout({ children: page });
  const html = renderToStaticMarkup(shell as React.ReactElement);
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  const badge = (tag: "header" | "aside") => {
    const start = html.indexOf(`<${tag}`);
    const part = html.slice(start, html.indexOf(`</${tag}>`, start));
    const m = part.match(/<span class="(text-\[(?:8|9)px\] font-black uppercase tracking-widest px-2 py-0\.5 rounded-full border shrink-0 [^"]*)">([^<]*)<\/span>/);
    return { classes: tokens(m?.[1] ?? ""), label: m ? unescape(m[2]!) : null };
  };
  return { html, main, badges: [badge("header"), badge("aside")] };
}

describe("P23 — I. the layout and the page each judge their own read", () => {
  const ACTIVE: Partial<Profile> = { subscription_status: "active", subscription_tier: "birdie", stripe_customer_id: CUSTOMER };
  const bothReads = [`users|${LAYOUT_COLUMNS}|id=${USER_ID}`, `users|${PAGE_COLUMNS}|id=${USER_ID}`].sort();

  it("I1. the layout's read succeeds and the page's fails: the real badge and name above, the failure view in the page", async () => {
    const { html, main, badges } = await renderShell(ACTIVE, { [PAGE_COLUMNS]: "error" });
    expect(badges.map((b) => b.label)).toEqual(["Birdie", "Birdie"]);
    expect(html).toContain("Avery Fairway");
    expectPlanUnavailable(main);
    expect([...state.reads].sort()).toEqual(bothReads);
  });

  it("I2. the page's read succeeds and the layout's fails: \"Unknown\" and the verified email above, the real account view in the page", async () => {
    const { html, main, badges } = await renderShell(ACTIVE, { [LAYOUT_COLUMNS]: "throw" });
    expect(badges.map((b) => b.label)).toEqual(["Unknown", "Unknown"]);
    expect(html).not.toContain("Avery Fairway");
    expect(html).toContain(EMAIL);
    const t = texts(main);
    const at = t.indexOf("Plan & Billing");
    expect(t.slice(at, at + 4)).toEqual(["Plan & Billing", "Birdie", "Active", "Manage billing"]);
    expect([...state.reads].sort()).toEqual(bothReads);
  });

  it("I3. both reads fail: \"Unknown\" above and the failure view in the page", async () => {
    const { html, main, badges } = await renderShell(ACTIVE, { "*": "no-row" });
    expect(badges.map((b) => b.label)).toEqual(["Unknown", "Unknown"]);
    expect(html).toContain(EMAIL);
    expectPlanUnavailable(main);
  });

  it("I4. both succeed for a verified free golfer: \"Free\" above and the free plan view in the page", async () => {
    const { main, badges } = await renderShell({}, {});
    expect(badges.map((b) => b.label)).toEqual(["Free", "Free"]);
    expect(main.match(/>Temporarily unavailable</g)).toHaveLength(3);
    expect(main).toContain(PAUSED_MESSAGE);
  });

  it("I5. the neutral badge reaches 4.5:1 on its composited background (its faint fill over the header and sidebar colour); the parent's grey did not", async () => {
    const { badges } = await renderShell({}, {});
    for (const b of badges) expect(b.classes).toEqual(expect.arrayContaining(["bg-white/5", "border-white/10", READABLE]));
    const bar = theme("golf-header");
    expect(bar).toMatch(/^#[0-9A-Fa-f]{6}$/);
    const under = over([255, 255, 255], 0.05, rgb(bar));
    expect(contrast(rgb(colors.gray[400]), under)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(colors.gray[500]), under)).toBeLessThan(4.5);
    // the badge sits on the phone/tablet header bar and on the desktop sidebar, both that colour
    expect(read("components/navigation/MobileDashboardNavigation.tsx")).toMatch(/<header className="[^"]*\bbg-golf-header\b/);
    expect(read("app/(dashboard)/layout.tsx")).toMatch(/<aside className="[^"]*\bbg-golf-header\b/);
  });

  it("I6. with checkout available (test-only), a layout read that fails offers no upgrade (the plan may already be paid); a verified free golfer still sees the offer", async () => {
    const UPGRADE = /href="\/upgrade"[^>]*>(?:(?!<\/a>)[\s\S])*Upgrade Plan/;
    state.checkout = true;
    for (const answer of ["error", "no-row", "throw", "row-and-error", "not-a-row"] as const) {
      const { html, badges } = await renderShell({}, { [LAYOUT_COLUMNS]: answer });
      expect(badges.map((b) => b.label), answer).toEqual(["Unknown", "Unknown"]);
      expect(html, answer).not.toMatch(UPGRADE);
      expect(html, answer).not.toContain("Upgrade Plan");
    }
    const free = await renderShell({}, {});
    expect(free.badges.map((b) => b.label)).toEqual(["Free", "Free"]);
    expect(free.html).toMatch(UPGRADE);
    // and with checkout held (as shipped) there is no offer for anyone
    state.checkout = null;
    expect((await renderShell({}, {})).html).not.toContain("Upgrade Plan");
  });
});

// ─── J. P23 — a returned row with empty optional values ───────────────────────

describe("P23 — J. a returned row with empty optional values", () => {
  it("J1. a row whose status, tier, role and customer are empty is the verified free golfer it is (as before)", async () => {
    const empty = { subscription_status: null, subscription_tier: null, role: null, stripe_customer_id: null } as unknown as Partial<Profile>;
    expect(await render(empty)).toBe(await render({}));
  });
});
