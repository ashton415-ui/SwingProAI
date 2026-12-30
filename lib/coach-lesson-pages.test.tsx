import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (the same arrangement as the other render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P13 — the coach pages rendered for real against a fake caller-scoped client (no network, no database): Coach
 * Portal's golfer count, My Golfers (one entry per golfer, names only, "New lesson" only for an accepted invite, honest read
 * failure), Lesson Plans (explicit reads, New Plan link, honest read failure) and New Plan (only connected golfers offered, the
 * roster's choice preselected, honest read failure, coaches only). Every query is recorded; an RPC or a table write fails the
 * test, so opening these pages can never save anything.
 */

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ session: null as unknown, client: null as unknown }));
vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => state.session,
  createClient: async () => state.client,
  resolveVerifiedAuth: async () => { throw new Error("rendering must not verify a submit"); },
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` }); },
  useRouter: () => ({ refresh: () => { throw new Error("rendering must not refresh"); } }),
}));
vi.mock("@/app/(dashboard)/coach/lesson-plans/new/actions", () => ({
  createLessonPlan: async () => { throw new Error("rendering must not save a lesson"); },
}));

import CoachDashboardPage from "@/app/(dashboard)/coach/page";
import CoachGolfersPage from "@/app/(dashboard)/coach/golfers/page";
import CoachLessonPlansPage from "@/app/(dashboard)/coach/lesson-plans/page";
import NewLessonPlanPage from "@/app/(dashboard)/coach/lesson-plans/new/page";
import { ROSTER_COPY } from "@/lib/coach-roster";
import { FORM_COPY } from "@/lib/coach-lesson-copy";

const COACH = "cccccccc-0000-4000-8000-000000000001";
const G1 = "11111111-0000-4000-8000-000000000001"; // accepted invite
const G2 = "22222222-0000-4000-8000-000000000002"; // legacy roster only
const G3 = "33333333-0000-4000-8000-000000000003"; // pending
const G4 = "44444444-0000-4000-8000-000000000004"; // both stores
type Answer = { data?: unknown; error?: unknown; count?: unknown } | "reject";
let calls: { table: string; ops: unknown[][] }[] = [];

function fakeClient(answer: (table: string, ops: unknown[][]) => Answer | undefined) {
  return {
    rpc: () => { throw new Error("rendering must not call an RPC"); },
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "in", "limit", "single"]) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`rendering must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const a = answer(table, call.ops) ?? { data: [], error: null };
        // P13-A1: a list answer to a query that asked for the exact count carries its length as the count, as PostgREST's does
        const counted = call.ops.some((o) => o[0] === "select" && (o[2] as { count?: string } | undefined)?.count === "exact");
        const withCount = a !== "reject" && counted && Array.isArray(a.data) && a.count === undefined ? { ...a, count: a.data.length } : a;
        return (withCount === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(withCount)).then(resolve, reject);
      };
      return q;
    },
  };
}
const isProfileRead = (ops: unknown[][]) => ops.some((o) => o[0] === "single");
const world = (over: Partial<Record<"role" | "invites" | "legacy" | "names" | "lessons" | "count", Answer>> = {}) =>
  fakeClient((table, ops) => {
    if (table === "users" && isProfileRead(ops)) return over.role ?? { data: { role: "coach", full_name: "Coach One" }, error: null };
    if (table === "users") return over.names ?? { data: [{ id: G1, display_name: "Golfer One" }, { id: G4, display_name: "Golfer Four" }], error: null };
    if (table === "coach_student_relationships") return over.invites ?? { data: [{ student_id: G1, status: "active" }, { student_id: G4, status: "active" }], error: null };
    if (table === "coach_golfer_relationships") return over.legacy ?? { data: [{ golfer_id: G2, status: "active" }, { golfer_id: G3, status: "pending" }, { golfer_id: G4, status: "active" }], error: null };
    if (table === "lesson_plans" && ops.some((o) => o[0] === "select" && typeof o[2] === "object")) return over.count ?? { data: null, error: null, count: 2 };
    if (table === "lesson_plans") return over.lessons ?? { data: [{ id: "l1", golfer_id: G1, title: "Tempo ladder", description: "Ten swings.\nThen ten more.", goals: [], drills: [], due_date: "2026-12-15", status: "active" }], error: null };
    if (table === "coach_feedback") return { data: null, error: null, count: 0 };
    return undefined;
  });
async function render(el: Promise<React.ReactElement> | React.ReactElement) {
  return renderToStaticMarkup(await el).replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
}
async function redirectOf(el: Promise<unknown>) {
  try { await el; } catch (e) { return String((e as { digest?: string }).digest ?? ""); }
  return "no redirect";
}

beforeEach(() => {
  calls = [];
  state.session = { user: { id: COACH } };
  state.client = world();
});

describe("Coach Portal", () => {
  it("counts each active golfer once across both stores (accepted invites and the legacy roster)", async () => {
    const html = await render(CoachDashboardPage());
    // G1 (invite), G2 (legacy), G4 (both) are active; G3 is pending
    expect(html).toMatch(/Active Golfers<\/p><p[^>]*>3<\/p>/);
    expect(html).toMatch(/Lesson Plans<\/p><p[^>]*>2<\/p>/);
  });
  it("shows an unreadable count as unavailable, never as 0", async () => {
    state.client = world({ invites: { data: null, error: { code: "PGRST000" } } });
    const html = await render(CoachDashboardPage());
    expect(html).toMatch(/Active Golfers<\/p><p[^>]*data-count-unavailable="true"[^>]*>Couldn't load<\/p>/);
  });
  it("shows unreadable feedback counts as unavailable too", async () => {
    const base = world();
    state.client = { ...base, from: (t: string) => (t === "coach_feedback" ? fakeClient(() => ({ data: null, error: { message: "x" }, count: null })).from(t) : base.from(t)) };
    const html = await render(CoachDashboardPage());
    expect(html).toMatch(/Swing Reviews<\/p><p[^>]*data-count-unavailable="true"/);
    expect(html).toMatch(/Feedback Given<\/p><p[^>]*data-count-unavailable="true"/);
  });
});

describe("My Golfers", () => {
  it("lists each golfer once with names only, and offers New lesson only for an accepted invite", async () => {
    const html = await render(CoachGolfersPage());
    expect(html).toContain("3 active · 1 pending");
    expect(html.match(/Golfer Four/g)).toHaveLength(2); // the name and the action's accessible name, once each
    expect(html).toContain(`href="/coach/lesson-plans/new?golfer=${G1}"`);
    expect(html).toContain(`href="/coach/lesson-plans/new?golfer=${G4}"`);
    expect(html).not.toContain(`golfer=${G2}`);
    expect(html).not.toContain(`golfer=${G3}`);
    expect(html).toContain(ROSTER_COPY.legacyNote);
    expect(html).toContain(ROSTER_COPY.pendingNote);
    expect(html.match(new RegExp(ROSTER_COPY.unnamed, "g"))).toHaveLength(2); // G2 and G3: names not readable
    expect(html).not.toMatch(/href="\/coach\/golfers\//); // the missing golfer-detail page is no longer linked
    expect(html).not.toMatch(/@/);
    const users = calls.filter((c) => c.table === "users" && !isProfileRead(c.ops));
    expect(users[0].ops[0]).toEqual(["select", "id, display_name, full_name"]);
  });
  it("says the roster could not be read instead of showing an empty roster", async () => {
    state.client = world({ legacy: "reject" });
    const html = await render(CoachGolfersPage());
    expect(html).toContain(ROSTER_COPY.rosterUnreadable);
    expect(html).not.toContain(ROSTER_COPY.emptyRoster);
    expect(html).not.toContain("active ·");
    expect(html).toContain(`href="/coach/golfers"`);
  });
  it("shows the empty roster when both stores are genuinely empty", async () => {
    state.client = world({ invites: { data: [], error: null }, legacy: { data: [], error: null } });
    const html = await render(CoachGolfersPage());
    expect(html).toContain(ROSTER_COPY.emptyRoster);
    expect(html).toContain("0 active · 0 pending");
  });
  it("sends a golfer to their dashboard", async () => {
    state.client = world({ role: { data: { role: "golfer" }, error: null } });
    expect(await redirectOf(CoachGolfersPage())).toContain(";/dashboard;");
  });
  it("offers New lesson to coaches only (an admin sees the roster without the action New Plan would refuse)", async () => {
    state.client = world({ role: { data: { role: "admin" }, error: null } });
    const html = await render(CoachGolfersPage());
    expect(html).toContain("Golfer One");
    expect(html).not.toContain("/coach/lesson-plans/new");
  });
});

describe("Lesson Plans", () => {
  it("lists the coach's lessons from an explicit read with golfer names, and New Plan opens the form", async () => {
    const html = await render(CoachLessonPlansPage());
    expect(html).toContain("Tempo ladder");
    expect(html).toContain("Golfer One · Due Dec 15, 2026");
    expect(html).toContain("1 active plan<");
    expect(html).not.toMatch(/\b0 (goals|drills)\b/); // counts appear only when a plan has goals or drills
    expect(html).toMatch(/<a[^>]*href="\/coach\/lesson-plans\/new"[^>]*>.*New Plan<\/a>/);
    const lp = calls.find((c) => c.table === "lesson_plans")!;
    expect(String(lp.ops[0][1])).not.toMatch(/users|!/);
  });
  it("says the list could not be read instead of 'No lesson plans yet'", async () => {
    state.client = world({ lessons: { data: null, error: { code: "PGRST200" } } });
    const html = await render(CoachLessonPlansPage());
    expect(html).toContain(ROSTER_COPY.plansUnreadable);
    expect(html).not.toContain("No lesson plans yet");
  });
});

describe("New Plan", () => {
  it("offers only golfers with an accepted invite, and preselects the roster's choice", async () => {
    const html = await render(NewLessonPlanPage({ searchParams: { golfer: G4 } }));
    expect(html).toContain(FORM_COPY.heading);
    expect(html).toMatch(new RegExp(`<option value="${G1}">Golfer One</option>`));
    expect(html).toMatch(new RegExp(`<option value="${G4}" selected="">Golfer Four</option>`));
    expect(html).not.toContain(G2);
    expect(html).not.toContain(G3);
    expect(html).toContain('for="lesson-title"');
    expect(html).toContain('for="lesson-instructions"');
    expect(html).toMatch(/<button type="submit" disabled=""/); // until hydrated: no native form post
  });
  it("ignores a ?golfer= that is not offered", async () => {
    const html = await render(NewLessonPlanPage({ searchParams: { golfer: G2 } }));
    expect(html).not.toMatch(/selected=""[^>]*>Golfer/);
    expect(html).not.toContain(G2);
  });
  it("explains when no golfer is connected yet", async () => {
    state.client = world({ invites: { data: [], error: null } });
    const html = await render(NewLessonPlanPage({}));
    expect(html).toContain(ROSTER_COPY.noRecipients);
    expect(html).not.toContain('id="lesson-golfer"');
  });
  it("says the roster could not be read instead of 'no connected golfers'", async () => {
    state.client = world({ invites: { data: null, error: { message: "x" } } });
    const html = await render(NewLessonPlanPage({}));
    expect(html).toContain(ROSTER_COPY.rosterUnreadable);
    expect(html).not.toContain(ROSTER_COPY.noRecipients);
  });
  it("is for coaches only", async () => {
    state.client = world({ role: { data: { role: "golfer" }, error: null } });
    expect(await redirectOf(NewLessonPlanPage({}))).toContain(";/dashboard;");
    state.client = world({ role: { data: { role: "admin" }, error: null } });
    expect(await redirectOf(NewLessonPlanPage({}))).toContain(";/coach/lesson-plans;");
    state.session = null;
    expect(await redirectOf(NewLessonPlanPage({}))).toContain(";/login;");
  });
});

// AG-WEB-READY-10-P13-A1 — a coach can tell the intended golfer apart before sending. Four connected golfers: two named
// "Taylor Green" (G1, G4), one with no name (G7), one uniquely named (G8); two "Jordan Lee" with distinct full names (G5, G6).
describe("P13-A1 identifiable recipients and honest name failures", () => {
  const G5 = "55555555-0000-4000-8000-000000000005";
  const G6 = "66666666-0000-4000-8000-000000000006";
  const G7 = "77777777-0000-4000-8000-000000000007";
  const G8 = "88888888-0000-4000-8000-000000000008";
  const invites = { data: [G1, G4, G5, G6, G7, G8].map((id) => ({ student_id: id, status: "active" })), error: null };
  const names = { data: [
    { id: G1, display_name: "Taylor Green", full_name: "Taylor Green" }, { id: G4, display_name: "taylor  green", full_name: null },
    { id: G5, display_name: "Jordan Lee", full_name: "Jordan Ann Lee" }, { id: G6, display_name: "Jordan Lee", full_name: "Jordan Bea Lee" },
    { id: G7, display_name: " ", full_name: null }, { id: G8, display_name: "Morgan Unique", full_name: null },
  ], error: null };
  const ambiguous = (over: Parameters<typeof world>[0] = {}) => world({ invites, legacy: { data: [], error: null }, names, ...over });

  it("New Plan offers only golfers who can be told apart, under their labels, and says how many are not offered", async () => {
    state.client = ambiguous();
    const html = await render(NewLessonPlanPage({}));
    const options = Array.from(html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)).map((m) => [m[1], m[2]]);
    expect(options).toEqual([["", FORM_COPY.golferPlaceholder], [G5, "Jordan Lee (Jordan Ann Lee)"], [G6, "Jordan Lee (Jordan Bea Lee)"], [G8, "Morgan Unique"]]);
    for (const g of [G1, G4, G7]) expect(html).not.toContain(g);
    expect(html).toContain(`<p id="lesson-withheld-note">${ROSTER_COPY.withheld(3)}</p>`);
    expect(html).toContain('aria-describedby="lesson-golfer-hint lesson-withheld-note"'); // read with the picker
    expect(html).toMatch(/<a[^>]*href="\/coach\/golfers"[^>]*>My Golfers<\/a>/);
    expect(ROSTER_COPY.withheld(3)).not.toMatch(/yet|until|from here/);
    expect(ROSTER_COPY.sameNameNote).not.toMatch(/yet|until|from here/);
    expect(ROSTER_COPY.noNameNote).not.toMatch(/yet|until|from here/);
  });
  it("a ?golfer= for a golfer who can't be identified selects nobody and says why", async () => {
    state.client = ambiguous();
    const html = await render(NewLessonPlanPage({ searchParams: { golfer: G1 } }));
    expect(html).not.toMatch(/<option value="[0-9a-f-]+" selected=""/); // only the empty placeholder is selected
    expect(html).toContain('<option value="" selected="">');
    expect(html).toContain(ROSTER_COPY.askedWithheld);
    state.client = ambiguous();
    const ok = await render(NewLessonPlanPage({ searchParams: { golfer: G8 } }));
    expect(ok).toMatch(new RegExp(`<option value="${G8}" selected="">Morgan Unique</option>`));
    expect(ok).not.toContain(ROSTER_COPY.askedWithheld);
  });
  it("when no connected golfer can be identified, New Plan says so (not 'no connected golfers') and offers no form", async () => {
    state.client = world({ invites: { data: [G1, G4].map((id) => ({ student_id: id, status: "active" })), error: null }, legacy: { data: [], error: null }, names });
    const html = await render(NewLessonPlanPage({}));
    expect(html).toContain(ROSTER_COPY.noIdentifiableRecipients);
    expect(html).toContain(ROSTER_COPY.withheld(2));
    expect(html).not.toContain(ROSTER_COPY.noRecipients);
    expect(html).not.toContain('id="lesson-golfer"');
  });
  it("a failed name lookup on New Plan is its own recoverable state with Try again, never a list of unnamed choices", async () => {
    state.client = ambiguous({ names: { data: null, error: { message: "x" } } });
    const html = await render(NewLessonPlanPage({ searchParams: { golfer: G8 } }));
    expect(html).toContain(ROSTER_COPY.namesUnreadableNewPlan);
    expect(html).toMatch(new RegExp(`<a href="/coach/lesson-plans/new\\?golfer=${G8}"[^>]*>Try again</a>`));
    expect(html).not.toContain('id="lesson-golfer"');
    expect(html).not.toContain(ROSTER_COPY.unnamed);
  });
  it("My Golfers keeps every connected golfer listed, with the reason and no New lesson where they can't be told apart", async () => {
    state.client = ambiguous();
    const html = await render(CoachGolfersPage());
    expect(html).toContain("6 active · 0 pending");
    for (const g of [G5, G6, G8]) expect(html).toContain(`href="/coach/lesson-plans/new?golfer=${g}"`);
    for (const g of [G1, G4, G7]) expect(html).not.toContain(`golfer=${g}`);
    expect(html.match(new RegExp(ROSTER_COPY.sameNameNote.replace(/[.?()]/g, "\\$&"), "g"))).toHaveLength(2);
    expect(html.match(new RegExp(ROSTER_COPY.noNameNote.replace(/[.?()]/g, "\\$&"), "g"))).toHaveLength(1);
    expect(html).toContain('aria-label="New lesson for Jordan Lee (Jordan Ann Lee)"');
    expect(html.match(/>Connected</g)).toHaveLength(6);
  });
  it("a failed name lookup on My Golfers keeps the roster and counts, withholds every action, and offers Try again", async () => {
    state.client = ambiguous({ names: "reject" });
    const html = await render(CoachGolfersPage());
    expect(html).toContain("6 active · 0 pending");
    expect(html).toContain(ROSTER_COPY.namesUnreadable);
    expect(html).toMatch(/<a href="\/coach\/golfers"[^>]*>Try again<\/a>/);
    expect(html).not.toContain("/coach/lesson-plans/new?golfer=");
    expect(html.match(new RegExp(ROSTER_COPY.nameUnavailable, "g"))).toHaveLength(6);
    expect(html).not.toContain(ROSTER_COPY.unnamed);
  });
  it("Coach Portal counts without looking names up", async () => {
    state.client = ambiguous();
    const html = await render(CoachDashboardPage());
    expect(html).toMatch(/Active Golfers<\/p><p[^>]*>6<\/p>/);
    expect(calls.filter((c) => c.table === "users" && !isProfileRead(c.ops))).toHaveLength(0);
  });
  it("Lesson Plans shows each golfer under the roster's label, so a lesson for one Jordan Lee is told apart from the other", async () => {
    state.client = ambiguous({ lessons: { data: [{ id: "l5", golfer_id: G5, title: "For Jordan A", description: "x", goals: [], drills: [], due_date: null, status: "active" }], error: null } });
    const html = await render(CoachLessonPlansPage());
    expect(html).toContain("For Jordan A");
    expect(html).toMatch(/>Jordan Lee \(Jordan Ann Lee\)<\/p>|>Jordan Lee \(Jordan Ann Lee\)</);
  });
  it("Lesson Plans says a name was not loaded rather than calling the golfer unnamed", async () => {
    state.client = world({ names: "reject" });
    const html = await render(CoachLessonPlansPage());
    expect(html).toContain(`${ROSTER_COPY.nameUnavailable} · Due Dec 15, 2026`);
  });
});
