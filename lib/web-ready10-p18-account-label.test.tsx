import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (as the other render tests arrange).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P18 — the account label the dashboard layout renders: the first NONBLANK verified value, in the order
 * display name, full name, the verified session's email. The previous selection took the first non-null value, so a
 * blank display name ("" or whitespace) hid a valid full name: the phone header (P17) then dropped the blank label and
 * showed only the badge, and the desktop sidebar showed an empty line.
 *
 * The REAL layout (app/(dashboard)/layout.tsx) is rendered with react-dom/server, through its real children (the phone
 * and tablet navigation, the sidebar, the session boundary). Only its two server inputs are stand-ins: the verified
 * session (utils/supabase/server.ts getServerSession) and the user-scoped client whose one profile read is recorded, so
 * the test also shows that the label's sources and the read itself (the account's own row, by its verified id) are
 * unchanged. Synthetic identities only; nothing reaches a network.
 *
 * AG-WEB-READY-10-P23 — the badge beside that label says only what a returned row shows. A missing row, an explicit query
 * error or a thrown read leaves the plan unknown: the header and sidebar badges read "Unknown" in the neutral colours (never
 * "Free", a paid tier or "Ended"), the label falls back to the verified session's email and navigation stays the golfer's.
 * A canceled golfer's stale paid tier reads "Ended"; the neutral badge uses the readable theme grey. Next.js control flow
 * and session verification failures still reach the framework.
 */

const io = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email?: string }; access_token: string },
  profile: null as null | Record<string, unknown>,
  profileError: null as null | Record<string, unknown>,
  /** P23: the profile read rejects with this value (a thrown failure, or Next.js control flow) */
  profileThrow: undefined as unknown,
  /** P23: the read throws before it is sent (while the query is built) */
  buildThrow: undefined as unknown,
  /** P23: the whole answer the read resolves with, when set (a row together with an error, or a value that is not a row) */
  profileAnswer: undefined as unknown,
  /** P23: session verification itself fails (getServerSession rejects with this value) */
  sessionThrow: undefined as unknown,
  reads: [] as { table: string; columns: string; filters: [string, unknown][] }[],
  redirects: [] as string[],
}));

vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => {
    if (io.sessionThrow !== undefined) throw io.sessionThrow;
    return io.session;
  },
  createClient: async () => ({
    from: (table: string) => {
      const read = { table, columns: "", filters: [] as [string, unknown][] };
      io.reads.push(read);
      const chain = {
        select: (columns: string) => { read.columns = columns; return chain; },
        eq: (column: string, value: unknown) => {
          read.filters.push([column, value]);
          if (io.buildThrow !== undefined) throw io.buildThrow;
          return chain;
        },
        single: async () => {
          if (io.profileThrow !== undefined) throw io.profileThrow;
          if (io.profileAnswer !== undefined) return io.profileAnswer;
          return { data: io.profileError ? null : io.profile, error: io.profileError };
        },
      };
      return chain;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    io.redirects.push(to);
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined, back: () => undefined }),
}));

import DashboardLayout from "@/app/(dashboard)/layout";

const USER_ID = "00000000-0000-4000-8000-0000000000a1";
const EMAIL = "p18-golfer@example.invalid";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = `${b64({ alg: "none" })}.${b64({ sub: USER_ID, session_id: "p18-session", exp: 4_000_000_000 })}.synthetic`;
const LONG_NAME = "Maximiliana Featherstonehaugh-Worthington of the Old Course";

/** Visible text of rendered markup, with the entities react-dom/server writes decoded (whitespace kept as rendered). */
const text = (html: string) =>
  html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const section = (html: string, tag: "header" | "aside") => {
  const start = html.indexOf(`<${tag}`);
  expect(start, `no <${tag}> rendered`).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf(`</${tag}>`, start) + tag.length + 3);
};
/** The phone/tablet header's account line: the label element's text after its screen-reader prefix, or null if none. */
function headerLabel(html: string): string | null {
  const header = section(html, "header");
  const m = header.match(/<p[^>]*><span class="sr-only">Signed in as <\/span>([\s\S]*?)<\/p>/);
  return m ? text(m[1]) : null;
}
/** The desktop sidebar's account line (the first paragraph of its account row). */
function sidebarLabel(html: string): string {
  const aside = section(html, "aside");
  const m = aside.match(/<div class="mt-4 flex items-center justify-between gap-2"><p[^>]*>([\s\S]*?)<\/p>/);
  expect(m, "the sidebar's account row is not rendered").not.toBeNull();
  return text(m![1]);
}

/** `email`: the verified session's address; null for a session that carries none. */
async function renderLayout(profile: Record<string, unknown> | null, email: string | null = EMAIL): Promise<string> {
  io.session = { user: { id: USER_ID, ...(email === null ? {} : { email }) }, access_token: TOKEN };
  io.profile = profile;
  const tree = await DashboardLayout({ children: React.createElement("p", null, "page content") });
  return renderToStaticMarkup(tree as React.ReactElement);
}
const golfer = (names: { display_name?: unknown; full_name?: unknown }) => ({
  display_name: null, full_name: null, subscription_status: null, subscription_tier: "none", role: "golfer", ...names,
});

beforeEach(() => {
  io.session = null;
  io.profile = null;
  io.profileError = null;
  io.profileThrow = undefined;
  io.buildThrow = undefined;
  io.profileAnswer = undefined;
  io.sessionThrow = undefined;
  io.reads = [];
  io.redirects = [];
});

describe("P18: the account label is the first nonblank verified value — display name, full name, then email", () => {
  it.each([
    ["a normal display name", { display_name: "Avery Fairway", full_name: "Avery Fullname" }, "Avery Fairway"],
    ["an empty display name, with a full name", { display_name: "", full_name: "Avery Fairway" }, "Avery Fairway"],
    ["a whitespace-only display name, with a full name", { display_name: "   ", full_name: "Avery Fairway" }, "Avery Fairway"],
    ["a display name of tabs, line breaks and no-break spaces, with a full name", { display_name: "\t\n 　 ", full_name: "Avery Fairway" }, "Avery Fairway"],
    ["a display name of invisible format characters only, with a full name", { display_name: "​‍﻿", full_name: "Avery Fairway" }, "Avery Fairway"],
    ["no display name and a whitespace-only full name: the email", { display_name: null, full_name: "  " }, EMAIL],
    ["both names blank: the email", { display_name: " ", full_name: "" }, EMAIL],
    ["both names null: the email (unchanged)", { display_name: null, full_name: null }, EMAIL],
    ["a long display name, whole in the markup (the header truncates it visually)", { display_name: LONG_NAME, full_name: "Avery Fairway" }, LONG_NAME],
    ["a display name with surrounding spaces: the name itself", { display_name: "  Avery Fairway  ", full_name: null }, "Avery Fairway"],
  ])("%s", async (_label, names, expected) => {
    const html = await renderLayout(golfer(names));
    // the closed phone/tablet header (P17's account line) and the desktop sidebar show the same chosen label
    expect(headerLabel(html)?.trim()).toBe(expected);
    expect(sidebarLabel(html).trim()).toBe(expected);
    expect(section(html, "header")).toContain(">Free</span>");
  });

  it("a whitespace-only display name with a full name: the header is not reduced to the badge, and no blank label line is rendered", async () => {
    const html = await renderLayout(golfer({ display_name: "    ", full_name: "Avery Fairway" }));
    const header = section(html, "header");
    expect(text(header)).toContain("Signed in as Avery Fairway");
    expect(headerLabel(html)).toBe("Avery Fairway");
    expect(sidebarLabel(html)).toBe("Avery Fairway");
  });

  it("no nonblank value at all (blank names, a session with no email): no label is shown, the badge still is", async () => {
    const html = await renderLayout(golfer({ display_name: " ", full_name: "\t" }), null);
    expect(headerLabel(html)).toBeNull();
    expect(text(section(html, "header"))).not.toContain("Signed in as");
    expect(section(html, "header")).toContain(">Free</span>");
    expect(sidebarLabel(html).trim()).toBe("");
  });

  it("the sources are unchanged: the account's own profile row by its verified id, and the verified session's email; nothing else names the account", async () => {
    const html = await renderLayout({ ...golfer({ display_name: "", full_name: " " }), email: "someone-else@example.invalid" });
    expect(io.reads).toEqual([{ table: "users", columns: "full_name, display_name, subscription_status, subscription_tier, role", filters: [["id", USER_ID]] }]);
    expect(headerLabel(html)).toBe(EMAIL);
    expect(html).not.toContain("someone-else@example.invalid");
  });

  it("a profile read that fails still shows the verified email with the golfer's navigation, and a neutral \"Unknown\" badge, never Free (P23)", async () => {
    io.profileError = { message: "synthetic read failure" };
    const html = await renderLayout(null);
    expect(headerLabel(html)).toBe(EMAIL);
    expect(sidebarLabel(html)).toBe(EMAIL);
    expect(section(html, "header")).toContain(">Unknown</span>");
    expect(html).not.toContain(">Free</span>");
    expect(section(html, "aside")).toContain('href="/dashboard"');
  });

  it("a coach on Coach Pro keeps the role badge beside the chosen name", async () => {
    const html = await renderLayout({ display_name: " ", full_name: "Casey Coach", subscription_status: "active", subscription_tier: "coach_pro", role: "coach" });
    expect(headerLabel(html)).toBe("Casey Coach");
    expect(section(html, "header")).toContain(">Coach Pro</span>");
  });

  it("no verified session: the layout renders nothing and sends the visitor to sign in (unchanged access rule)", async () => {
    io.session = null;
    await expect(DashboardLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT /login");
    expect(io.redirects).toEqual(["/login"]);
    expect(io.reads).toEqual([]);
  });
});

// ─── AG-WEB-READY-10-P23: the badge says only what a returned row shows ───────

/** The account badge in the phone/tablet header and in the desktop sidebar: its class tokens and its text. */
function badges(html: string): { tag: string; classes: string[]; label: string }[] {
  return (["header", "aside"] as const).map((tag) => {
    const m = section(html, tag).match(
      /<span class="(text-\[(?:8|9)px\] font-black uppercase tracking-widest px-2 py-0\.5 rounded-full border shrink-0 [^"]*)">([^<]*)<\/span>/,
    );
    expect(m, `no account badge in <${tag}>`).not.toBeNull();
    return { tag, classes: m![1]!.split(/\s+/), label: text(m![2]!) };
  });
}
/** P23: the neutral badge (free, ended, past-due and unknown plans) in the readable theme grey */
const NEUTRAL = ["bg-white/5", "border-white/10", "text-gray-400"];
const COLOURS = {
  admin: ["bg-red-500/10", "border-red-500/30", "text-red-400"],
  coach: ["bg-blue-500/10", "border-blue-500/30", "text-blue-400"],
  active: ["bg-golf-green/10", "border-golf-green/30", "text-golf-green"],
};
/** synthetic failure details: none may reach the markup */
const LEAK = { message: "p23-leak-message: relation users", code: "P23LEAK", details: "p23-leak-details", hint: "p23-leak-hint" };
const leaked = (html: string) =>
  [LEAK.message, LEAK.code, LEAK.details, LEAK.hint, "p23-thrown", "PGRST116", "subscription_", "display_name", "full_name"].filter((s) => html.includes(s));
/** a row the failed reads must never be decided from: a named coach on a paid tier */
const PAID = { display_name: "Avery Fairway", full_name: "Avery Fullname", subscription_status: "active", subscription_tier: "coach_pro", role: "coach" };
const row = (status: unknown, tier: unknown, extra: Record<string, unknown> = {}) => ({
  ...golfer({ display_name: "Avery Fairway" }), subscription_status: status, subscription_tier: tier, ...extra,
});
/** the layout rendered for another verified account */
async function renderAs(id: string, email: string, profile: Record<string, unknown> | null): Promise<string> {
  const token = `${b64({ alg: "none" })}.${b64({ sub: id, session_id: `p23-${id.slice(-4)}`, exp: 4_000_000_000 })}.synthetic`;
  io.session = { user: { id, email }, access_token: token };
  io.profile = profile;
  const tree = await DashboardLayout({ children: React.createElement("p", null, "page content") });
  return renderToStaticMarkup(tree as React.ReactElement);
}

describe("P23: a profile read that fails shows a neutral \"Unknown\" badge and infers nothing", () => {
  const FAILURES: [string, () => void, Record<string, unknown> | null][] = [
    ["an explicit query error", () => { io.profileError = { ...LEAK }; }, PAID],
    ["no row, as PostgREST reports it", () => {
      io.profileError = { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "The result contains 0 rows", hint: null };
    }, PAID],
    ["no row and no error", () => undefined, null],
    ["a read that rejects", () => { io.profileThrow = Object.assign(new Error("p23-thrown read failure"), { code: LEAK.code }); }, PAID],
    ["a read that throws while it is built", () => { io.buildThrow = new TypeError("p23-thrown while the query is built"); }, PAID],
    ["a row returned together with a query error (the row is never used)", () => { io.profileAnswer = { data: { ...PAID }, error: { ...LEAK } }; }, PAID],
    ["a value that is not a row", () => { io.profileAnswer = { data: "p23-thrown-not-a-row", error: null }; }, PAID],
  ];

  it.each(FAILURES)("%s: \"Unknown\" in the neutral colours in the header and the sidebar, the verified email, the golfer's navigation, nothing from the failure", async (_label, arrange, profile) => {
    arrange();
    const html = await renderLayout(profile);
    for (const b of badges(html)) {
      expect(b.label, b.tag).toBe("Unknown");
      expect(b.classes, b.tag).toEqual(expect.arrayContaining(NEUTRAL));
      for (const c of Object.values(COLOURS).flat()) expect(b.classes, `${b.tag} ${c}`).not.toContain(c);
    }
    // no plan, tier, ending or role is claimed anywhere in the shell
    expect(text(html)).not.toMatch(/\b(Free|Par|Birdie|Eagle|Coach|Coach Pro|Ended|Admin)\b/);
    // the verified session's email is the label; the row's names are never shown
    expect(headerLabel(html)).toBe(EMAIL);
    expect(sidebarLabel(html)).toBe(EMAIL);
    expect(html).not.toContain("Avery");
    // the golfer's navigation (the parent's for a missing row), Plan & Billing and End Session; no coach or admin area
    const aside = section(html, "aside");
    for (const href of ["/dashboard", "/analyze", "/bag", "/goals", "/lessons", "/upgrade"]) expect(aside, href).toContain(`href="${href}"`);
    expect(html).not.toMatch(/href="\/(coach|admin)/);
    expect(text(aside)).toContain("End Session");
    expect(leaked(html)).toEqual([]);
    // the same one read of the account's own row
    expect(io.reads).toEqual([{ table: "users", columns: "full_name, display_name, subscription_status, subscription_tier, role", filters: [["id", USER_ID]] }]);
  });

  it.each([
    ["a Next.js redirect", "NEXT_REDIRECT;replace;/login;307;"],
    ["a Next.js not-found", "NEXT_NOT_FOUND"],
    ["Next.js dynamic-rendering control flow", "DYNAMIC_SERVER_USAGE"],
  ])("%s raised during the read reaches the framework unchanged, never a failed read", async (_label, digest) => {
    const signal = Object.assign(new Error("p23 framework signal"), { digest });
    io.profileThrow = signal;
    await expect(renderLayout(PAID)).rejects.toBe(signal);
    io.profileThrow = undefined;
    io.buildThrow = signal;
    await expect(renderLayout(PAID)).rejects.toBe(signal);
  });

  it("a session verification failure is not caught: the layout rejects before any profile read", async () => {
    const failure = new Error("p23 verification unavailable");
    io.sessionThrow = failure;
    await expect(DashboardLayout({ children: null })).rejects.toBe(failure);
    expect(io.reads).toEqual([]);
  });

  it("account switching: a failed read for the next account shows none of the previous account's name or plan; its restored read shows its own", async () => {
    const OTHER_ID = "00000000-0000-4000-8000-0000000000b2";
    const OTHER_EMAIL = "p23-second-golfer@example.invalid";
    const first = await renderLayout(row("active", "birdie"));
    expect(headerLabel(first)).toBe("Avery Fairway");
    expect(badges(first).map((b) => b.label)).toEqual(["Birdie", "Birdie"]);
    io.profileError = { ...LEAK };
    const failed = await renderAs(OTHER_ID, OTHER_EMAIL, row("active", "birdie"));
    expect(headerLabel(failed)).toBe(OTHER_EMAIL);
    expect(badges(failed).map((b) => b.label)).toEqual(["Unknown", "Unknown"]);
    for (const s of ["Avery", "Birdie", EMAIL, USER_ID]) expect(failed, s).not.toContain(s);
    io.profileError = null;
    const restored = await renderAs(OTHER_ID, OTHER_EMAIL, golfer({ display_name: "Jordan Second" }));
    expect(headerLabel(restored)).toBe("Jordan Second");
    expect(badges(restored).map((b) => b.label)).toEqual(["Free", "Free"]);
    expect(io.reads.map((r) => r.filters)).toEqual([[["id", USER_ID]], [["id", OTHER_ID]], [["id", OTHER_ID]]]);
  });
});

describe("P23: the badge for a returned row", () => {
  it.each([
    ["no status and tier none", null, "none"],
    ["status none and tier none", "none", "none"],
    ["no status and no tier (empty optional values)", null, null],
    ["canceled with tier none (what the billing webhook writes when a subscription ends)", "canceled", "none"],
  ])("a verified free account (%s): \"Free\" in the readable neutral colours", async (_label, status, tier) => {
    const html = await renderLayout(row(status, tier));
    for (const b of badges(html)) {
      expect(b.label, b.tag).toBe("Free");
      expect(b.classes, b.tag).toEqual(expect.arrayContaining(NEUTRAL));
    }
    expect(headerLabel(html)).toBe("Avery Fairway");
  });

  it.each(["par", "birdie", "eagle"])("canceled with the stale golfer tier %s: \"Ended\" in the neutral colours, never the old plan", async (tier) => {
    const html = await renderLayout(row("canceled", tier));
    for (const b of badges(html)) {
      expect(b.label, b.tag).toBe("Ended");
      expect(b.classes, b.tag).toEqual(expect.arrayContaining(NEUTRAL));
      expect(b.classes, b.tag).not.toContain("text-golf-green");
    }
    expect(text(html)).not.toMatch(/\b(Par|Birdie|Eagle|Free)\b/);
  });

  it("a canceled golfer row that still stores a coach tier: \"Ended\" in the neutral colours, never the old coach plan", async () => {
    const html = await renderLayout(row("canceled", "coach_starter"));
    for (const b of badges(html)) {
      expect(b.label, b.tag).toBe("Ended");
      expect(b.classes, b.tag).toEqual(expect.arrayContaining(NEUTRAL));
      expect(b.classes, b.tag).not.toContain("text-blue-400");
    }
  });

  it.each([
    ["active Birdie", row("active", "birdie"), "Birdie", COLOURS.active],
    ["trialing Eagle", row("trialing", "eagle"), "Eagle", COLOURS.active],
    ["past-due Par (the plan is kept while payment is retried)", row("past_due", "par"), "Par", NEUTRAL],
    ["a coach on Coach Pro", row("active", "coach_pro", { role: "coach" }), "Coach Pro", COLOURS.coach],
    ["a canceled coach (the coach badge is as before)", row("canceled", "coach_starter", { role: "coach" }), "Coach", COLOURS.coach],
    ["an administrator", row("canceled", "eagle", { role: "admin" }), "Admin", COLOURS.admin],
  ])("as before: %s", async (_label, profile, label, colours) => {
    const html = await renderLayout(profile);
    for (const b of badges(html)) {
      expect(b.label, b.tag).toBe(label);
      expect(b.classes, b.tag).toEqual(expect.arrayContaining(colours));
    }
  });
});
