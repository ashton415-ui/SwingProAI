import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (the same arrangement as the other render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P11 — My Lessons with "Connect with your coach", rendered for real against a fake caller-scoped client
 * (no network, no database). Every query is recorded; an RPC, an insert/update/upsert/delete or a call to the Server Action
 * fails the test, so opening or refreshing the page can never submit an invite. Covers the empty and populated lesson
 * lists, the saved-status states (none, named, count only, unreadable), the form's label, target sizes and announced status
 * region, the lesson read that PostgREST accepts, and the navigation entry that reaches the page.
 * AG-WEB-READY-10-P11-A1: each lesson links to /lessons/{id} again (the private detail page, lib/lesson-plans.test.tsx).
 */

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ session: null as unknown, client: null as unknown, created: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => state.session,
  createClient: async () => { state.created += 1; return state.client; },
  resolveVerifiedAuth: async () => { throw new Error("rendering must not verify a submit"); },
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` }); },
  useRouter: () => ({ refresh: () => { throw new Error("rendering must not refresh"); } }),
}));
const action = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/app/(dashboard)/lessons/actions", () => ({
  connectCoach: async () => { action.calls += 1; throw new Error("rendering must not submit an invite"); },
}));

import LessonsPage from "@/app/(dashboard)/lessons/page";
import { GOLFER_SECTION, getBottomTabItems, getEffectiveNavItems } from "@/components/navigation/dashboard-navigation";

const GOLFER = "11111111-2222-4333-8444-555555555555";
const COACH_A = "aaaaaaaa-0000-4000-8000-000000000001";
const COACH_B = "bbbbbbbb-0000-4000-8000-000000000002";
type Answer = { data?: unknown; error?: unknown } | "reject";
let calls: { table: string; ops: unknown[][] }[] = [];

function fakeClient(answers: Record<string, Answer>) {
  return {
    rpc: () => { throw new Error("rendering must not call an RPC"); },
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "in", "limit"]) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`rendering must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const a = answers[table];
        return (a === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(a ?? { data: [], error: null })).then(resolve, reject);
      };
      return q;
    },
  };
}

const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

async function render(answers: Record<string, Answer>) {
  state.client = fakeClient(answers);
  const html = renderToStaticMarkup(await LessonsPage());
  return { html, text: text(html) };
}

const PLANS = [
  { id: "p1", title: "Tempo ladder", description: "Three sets", due_date: null, status: "active", coach_id: COACH_A, created_at: "2026-11-02" },
  { id: "p2", title: "Wedge distances", description: null, due_date: null, status: "completed", coach_id: COACH_B, created_at: "2026-11-01" },
];

beforeEach(() => {
  calls = [];
  action.calls = 0;
  state.created = 0;
  state.session = { access_token: "t", user: { id: GOLFER, email: null } };
});

describe("My Lessons: opening the page only reads", () => {
  it("sends a signed-out visitor to sign in without building a client", async () => {
    state.session = null;
    await expect(LessonsPage()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT;replace;/login") });
    expect(state.created).toBe(0);
  });

  it("renders the connect form and saved status for an empty lesson list, twice, without submitting anything", async () => {
    for (let i = 0; i < 2; i++) {
      const { html, text: t } = await render({ lesson_plans: { data: [], error: null }, coach_student_relationships: { data: [], error: null } });
      expect(t).toContain("Connect with your coach");
      expect(t).toContain("Your coach connections");
      expect(t).toContain("You haven't connected with a coach code yet.");
      expect(html).toMatch(/<h2 id="lesson-plans-heading" tabindex="-1"[^>]*>Lesson plans<\/h2>/);
      expect(t).toContain("No lesson plans yet");
      expect(html).toMatch(/<noscript>/);
      expect(t).toContain("Lesson plans your coach shares will appear here.");
      expect(t).not.toMatch(/receive lesson plans|roster|review/i);
      expect(html).toMatch(/<label for="coach-invite-code"[^>]*>Coach invite code<\/label>/);
      // before hydration the browser could only submit the form itself: it posts (never a URL with the code) and is disabled
      expect(html).toMatch(/<form method="post"[^>]*>/);
      expect(html).toMatch(/<input id="coach-invite-code" name="invite_code" type="text"[^>]*disabled=""[^>]*aria-describedby="coach-invite-code-hint coach-connect-status"[^>]*class="[^"]*min-h-11/);
      expect(html).toMatch(/<button type="submit" disabled="" aria-disabled="true" class="[^"]*min-h-11 min-w-11[^"]*">Connect<\/button>/);
      expect(html).toMatch(/<p id="coach-connect-status" role="status" aria-live="polite"/);
      expect(html).toMatch(/<div id="coach-connections" tabindex="-1" role="group" aria-labelledby="coach-connections-heading"/);
    }
    expect(action.calls).toBe(0);
  });

  it("reads lessons by explicit columns and connections by the verified student, active only", async () => {
    await render({ lesson_plans: { data: [], error: null }, coach_student_relationships: { data: [], error: null } });
    expect(calls).toEqual([
      { table: "lesson_plans", ops: [["select", "id, title, description, due_date, status, coach_id, created_at"], ["eq", "golfer_id", GOLFER], ["order", "created_at", { ascending: false }]] },
      { table: "coach_student_relationships", ops: [["select", "id, coach_id, created_at"], ["eq", "student_id", GOLFER], ["eq", "status", "active"], ["order", "created_at", { ascending: true }]] },
    ]);
  });
});

describe("My Lessons with existing lessons and several coaches", () => {
  it("lists every lesson as a link to its own /lessons/{id} page (A1) and every connected coach by name", async () => {
    const { html, text: t } = await render({
      lesson_plans: { data: PLANS, error: null },
      coach_student_relationships: { data: [{ id: "r1", coach_id: COACH_A }, { id: "r2", coach_id: COACH_B }], error: null },
      users: { data: [{ id: COACH_A, full_name: "Ana Full", display_name: "Coach Ana" }, { id: COACH_B, full_name: "Ben Full", display_name: null }], error: null },
    });
    expect(t).toContain("Tempo ladder");
    expect(t).toContain("Wedge distances");
    expect(t).toContain("From Coach Ana");
    expect(t).toContain("From Ben Full");
    expect(t).toContain("Connected to Coach Ana Ben Full");
    expect(t).not.toContain("No lesson plans yet");
    expect(t).toContain("Three sets");
    // A1: the title is the link (its accessible name), stretched over the whole card as one touch target
    expect(html).toMatch(/<a class="[^"]*after:absolute after:inset-0[^"]*focus-visible:after:ring-2[^"]*" href="\/lessons\/p1">Tempo ladder<\/a>/);
    expect(html).toMatch(/<a class="[^"]*" href="\/lessons\/p2">Wedge distances<\/a>/);
    expect(html.match(/href="\/lessons\/[^"]+"/g)).toEqual(['href="/lessons/p1"', 'href="/lessons/p2"']);
    expect(html).toMatch(/<li class="relative /);
    expect(html).not.toMatch(/line-clamp/);
  });

  it("shows only the count when coach names are not readable", async () => {
    const { text: t } = await render({
      lesson_plans: { data: [], error: null },
      coach_student_relationships: { data: [{ id: "r1", coach_id: COACH_A }, { id: "r2", coach_id: COACH_B }], error: null },
      users: { data: null, error: { message: "permission denied" } },
    });
    expect(t).toContain("You have 2 active coach connections.");
  });

  it("names lessons' coaches 'your coach' when their names are not readable", async () => {
    const { text: t } = await render({
      lesson_plans: { data: PLANS.slice(0, 1), error: null },
      coach_student_relationships: { data: [], error: null },
      users: { data: [], error: null },
    });
    expect(t).toContain("From your coach");
  });
});

describe("My Lessons tells a failed read apart from an empty one", () => {
  it.each(["error", "reject"] as const)("a failed connections read (%s) is not 'not connected'", async (kind) => {
    const { html, text: t } = await render({
      lesson_plans: { data: PLANS, error: null },
      coach_student_relationships: kind === "reject" ? "reject" : { data: null, error: { message: "boom" } },
    });
    expect(t).toContain("We couldn't check your coach connections right now.");
    expect(t).not.toContain("You haven't connected with a coach code yet.");
    expect(html).toMatch(/<button type="button" aria-disabled="false" class="[^"]*min-h-11[^"]*">Check again<\/button>/);
    expect(t).toContain("Tempo ladder");
  });

  it.each(["error", "reject"] as const)("a failed lessons read (%s) is not 'No lesson plans yet' and offers a retry", async (kind) => {
    const { html, text: t } = await render({
      lesson_plans: kind === "reject" ? "reject" : { data: null, error: { message: "boom", code: "PGRST200" } },
      coach_student_relationships: { data: [], error: null },
    });
    expect(t).toContain("We couldn't load your lesson plans right now.");
    expect(t).not.toContain("No lesson plans yet");
    expect(html).toMatch(/<section aria-labelledby="lesson-plans-heading"><h2 id="lesson-plans-heading" tabindex="-1"[^>]*>Lesson plans<\/h2>/);
    expect(html).toMatch(/<p id="lesson-plans-status" role="status" aria-live="polite" class="sr-only"><\/p>/);
    expect(html).toMatch(/<button type="button" aria-disabled="false" class="[^"]*min-h-11[^"]*">Try again<\/button>/);
    expect(t).toContain("You haven't connected with a coach code yet.");
  });
});

// [guard] A1 — properties of the client form read from its source (its submit handler needs a browser to run; the browser
// run exercises it end to end): no request without a rendered account, and the guidance area holds only a full-load link.
describe("CoachConnect source guards (A1)", () => {
  const src = readFileSync(path.resolve(__dirname, "../app/(dashboard)/lessons/CoachConnect.tsx"), "utf8").split(String.fromCharCode(13)).join("");
  const submit = src.slice(src.indexOf("function onSubmit("), src.indexOf("const statusText ="));
  it("builds the request only through buildConnectPayload with the rendered owner, and returns before connectCoach when it is null", () => {
    expect(submit).toContain("buildConnectPayload(new FormData(form).get(INVITE_CODE_FIELD), rendered?.ownerId)");
    const nullBranch = submit.slice(submit.indexOf("if (payload === null) {"), submit.indexOf("inFlight.current = true;"));
    expect(nullBranch).toMatch(/return;\s*\}\s*$/);
    expect(nullBranch).not.toContain("connectCoach");
    expect(submit.indexOf("if (payload === null)")).toBeLessThan(submit.indexOf("connectCoach(payload)"));
    expect(src.match(/connectCoach\(/g)).toHaveLength(1);
    expect(src).toContain("const rendered = useRenderedSession();");
  });
  it("the guidance area exempt from the session boundary's guard holds exactly one full-load link to /lessons", () => {
    const blocks = src.split('data-rendered-session-guidance="lessons"');
    expect(blocks).toHaveLength(2);
    const block = blocks[1].slice(0, blocks[1].indexOf("</div>"));
    expect(block.match(/<a /g)).toHaveLength(1);
    expect(block).toContain('href="/lessons"');
    expect(block).toContain('aria-describedby="coach-connect-status"');
    expect(block).not.toMatch(/<form|<button|<Link|onClick|router\./);
  });
});

describe("navigation still reaches My Lessons within the existing role boundaries", () => {
  it("is a golfer item in the full (More) menu, not a bottom tab; coaches do not get it", () => {
    const item = GOLFER_SECTION.items.find((i) => i.href === "/lessons");
    expect(item?.label).toBe("My Lessons");
    expect(item?.bottomTab).toBe(false);
    expect(getEffectiveNavItems("golfer").some((i) => i.href === "/lessons")).toBe(true);
    expect(getBottomTabItems("golfer").some((i) => i.href === "/lessons")).toBe(false);
    expect(getEffectiveNavItems("coach").some((i) => i.href === "/lessons")).toBe(false);
  });
});
