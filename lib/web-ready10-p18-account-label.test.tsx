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
 */

const io = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email?: string }; access_token: string },
  profile: null as null | Record<string, unknown>,
  profileError: null as null | { message: string },
  reads: [] as { table: string; columns: string; filters: [string, unknown][] }[],
  redirects: [] as string[],
}));

vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => io.session,
  createClient: async () => ({
    from: (table: string) => {
      const read = { table, columns: "", filters: [] as [string, unknown][] };
      io.reads.push(read);
      const chain = {
        select: (columns: string) => { read.columns = columns; return chain; },
        eq: (column: string, value: unknown) => { read.filters.push([column, value]); return chain; },
        single: async () => ({ data: io.profileError ? null : io.profile, error: io.profileError }),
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

  it("a profile read that fails still shows the verified email with golfer/Free (unchanged fallback)", async () => {
    io.profileError = { message: "synthetic read failure" };
    const html = await renderLayout(null);
    expect(headerLabel(html)).toBe(EMAIL);
    expect(sidebarLabel(html)).toBe(EMAIL);
    expect(section(html, "header")).toContain(">Free</span>");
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
