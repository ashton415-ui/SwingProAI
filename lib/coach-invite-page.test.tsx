import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (the same arrangement as the other render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P14 — My Golfers with a working "Invite Golfer", rendered for real against a fake caller-scoped client (no
 * network, no database; the P13 page-test arrangement). Opening the page only reads: the control is offered to a coach on an
 * empty, populated or unreadable roster, closed, with no code anywhere in the page; the profile read stays `role` only, even if
 * the database would answer more; the Server Action is never called by rendering; an admin keeps the roster without the
 * control. Pressing the control is verified in the browser journey, not here.
 */

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ session: null as unknown, client: null as unknown, revealCalls: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => state.session,
  createClient: async () => state.client,
  resolveVerifiedAuth: async () => { throw new Error("rendering must not verify a request"); },
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` }); },
  useRouter: () => ({ refresh: () => { throw new Error("rendering must not refresh"); } }),
}));
vi.mock("@/app/(dashboard)/coach/golfers/actions", () => ({
  revealInviteCode: async () => { state.revealCalls += 1; throw new Error("rendering must not reveal a code"); },
}));

import CoachGolfersPage from "@/app/(dashboard)/coach/golfers/page";
import { ROSTER_COPY } from "@/lib/coach-roster";
import { INVITE_UI } from "@/lib/coach-invite-copy";

const COACH = "cccccccc-0000-4000-8000-000000000001";
const G1 = "11111111-0000-4000-8000-000000000001";
const CODE = "K7M2QX";
type Answer = { data?: unknown; error?: unknown; count?: unknown } | "reject";
let calls: { table: string; ops: unknown[][] }[] = [];

function fakeClient(answer: (table: string, ops: unknown[][]) => Answer | undefined) {
  return {
    rpc: () => { throw new Error("rendering must not call an RPC"); },
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "in", "limit", "single", "maybeSingle", "gt"]) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`rendering must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const a = answer(table, call.ops) ?? { data: [], error: null };
        const counted = call.ops.some((o) => o[0] === "select" && (o[2] as { count?: string } | undefined)?.count === "exact");
        const withCount = a !== "reject" && counted && Array.isArray(a.data) && a.count === undefined ? { ...a, count: a.data.length } : a;
        return (withCount === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(withCount)).then(resolve, reject);
      };
      return q;
    },
  };
}
const isProfileRead = (ops: unknown[][]) => ops.some((o) => o[0] === "single");
// the profile answer deliberately carries the code too, as an over-broad answer would: the page must still never show it
const world = (over: Partial<Record<"role" | "invites" | "legacy" | "names", Answer>> = {}) =>
  fakeClient((table, ops) => {
    if (table === "users" && isProfileRead(ops)) return over.role ?? { data: { role: "coach", coach_invite_code: CODE }, error: null };
    if (table === "users") return over.names ?? { data: [{ id: G1, display_name: "Golfer One" }], error: null };
    if (table === "coach_student_relationships") return over.invites ?? { data: [{ student_id: G1, status: "active" }], error: null };
    if (table === "coach_golfer_relationships") return over.legacy ?? { data: [], error: null };
    return undefined;
  });
async function render(el: Promise<React.ReactElement> | React.ReactElement) {
  return renderToStaticMarkup(await el).replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
}
const inviteButton = (html: string) => html.match(/<button[^>]*aria-controls="invite-golfer-panel"[^>]*>[^]*?<\/button>/)?.[0] ?? null;

beforeEach(() => {
  calls = [];
  state.revealCalls = 0;
  state.session = { user: { id: COACH } };
  state.client = world();
});

describe("My Golfers offers Invite Golfer to a coach without revealing anything on load", () => {
  it.each([
    ["a populated roster", {}, "1 active · 0 pending"],
    ["an empty roster", { invites: { data: [], error: null } }, ROSTER_COPY.emptyRoster],
    ["an unreadable roster", { legacy: "reject" as const }, ROSTER_COPY.rosterUnreadable],
  ])("on %s: one closed Invite Golfer control, no panel, no code, no request", async (_label, over, shown) => {
    state.client = world(over as Partial<Record<"role" | "invites" | "legacy" | "names", Answer>>);
    const html = await render(CoachGolfersPage());
    expect(html).toContain(shown);
    const button = inviteButton(html);
    expect(button).not.toBeNull();
    expect(button).toContain(INVITE_UI.open);
    expect(button).toContain('type="button"');
    expect(button).toContain('aria-expanded="false"');
    expect(button).toMatch(/class="[^"]*min-h-11 min-w-11/);
    expect(html.match(/aria-controls="invite-golfer-panel"/g)).toHaveLength(1);
    expect(html).not.toContain('id="invite-golfer-panel"');
    expect(html).not.toContain(CODE);
    expect(html).not.toContain("coach_invite_code");
    expect(state.revealCalls).toBe(0);
  });
  it("reads only the role from the profile (never the code) and nothing else that could carry it", async () => {
    await render(CoachGolfersPage());
    const profile = calls.filter((c) => c.table === "users" && isProfileRead(c.ops));
    expect(profile).toHaveLength(1);
    expect(profile[0].ops[0]).toEqual(["select", "role"]);
    for (const c of calls) for (const o of c.ops) expect(JSON.stringify(o)).not.toContain("coach_invite_code");
  });
  it("keeps an admin's roster view, without the control (admins have no code to share)", async () => {
    state.client = world({ role: { data: { role: "admin", coach_invite_code: CODE }, error: null } });
    const html = await render(CoachGolfersPage());
    expect(html).toContain("Golfer One");
    expect(html).toContain("1 active · 0 pending");
    expect(inviteButton(html)).toBeNull();
    expect(html).not.toContain(INVITE_UI.open);
    expect(html).not.toContain(CODE);
  });
  it("still sends a golfer, and a signed-out visitor, away before anything is rendered", async () => {
    state.client = world({ role: { data: { role: "golfer", coach_invite_code: null }, error: null } });
    await expect(CoachGolfersPage()).rejects.toMatchObject({ digest: expect.stringContaining(";/dashboard;") });
    state.session = null;
    await expect(CoachGolfersPage()).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
    expect(state.revealCalls).toBe(0);
  });
  it("no longer renders the inert Invite Golfer button the pin had", async () => {
    const html = await render(CoachGolfersPage());
    expect(html).not.toContain("px-5 py-2.5 bg-golf-green");
  });
});
