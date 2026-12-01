import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest compiles TSX with the classic JSX runtime, which needs React in scope (the same arrangement as the other render tests).
(globalThis as Record<string, unknown>).React = React;

/**
 * AG-WEB-READY-10-P11-A1 — the private lesson detail page (app/(dashboard)/lessons/[id]/page.tsx) and its read
 * (lib/lesson-plans.ts), rendered for real against a fake caller-scoped client (no network, no database). Every query is
 * recorded; an RPC or any insert/update/upsert/delete fails the test, so opening or reloading a lesson can never write.
 * Covers: the read filtered by lesson id AND verified golfer; one identical "isn't available" answer for a missing lesson,
 * another golfer's lesson and a non-lesson URL (no read at all for the last); a failed read shown as such with a retry;
 * signed-out visits sent to sign-in; the lesson's fields; and Back to My Lessons on every state.
 */

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ session: null as unknown, client: null as unknown, created: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  getServerSession: async () => state.session,
  createClient: async () => { state.created += 1; return state.client; },
  resolveVerifiedAuth: async () => { throw new Error("a lesson page must not verify a submit"); },
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` }); },
  useRouter: () => ({ refresh: () => { throw new Error("rendering must not refresh"); } }),
}));

import LessonDetailPage from "@/app/(dashboard)/lessons/[id]/page";
import LessonLoading from "@/app/(dashboard)/lessons/[id]/loading";
import { LESSON_COPY, LESSON_DETAIL_COLUMNS, formatDueDate, isLessonId, lessonItems, readLessonForGolfer, readLessonPlans } from "@/lib/lesson-plans";

const GOLFER_A = "11111111-2222-4333-8444-555555555555";
const GOLFER_B = "22222222-3333-4444-8555-666666666666";
const COACH = "aaaaaaaa-0000-4000-8000-000000000001";
const LESSON_A = "cccccccc-0000-4000-8000-00000000000a";
const LESSON_B = "cccccccc-0000-4000-8000-00000000000b";
const MISSING = "cccccccc-0000-4000-8000-0000000000ff";
type Answer = { data?: unknown; error?: unknown } | "reject";
let calls: { table: string; ops: unknown[][] }[] = [];

/** RLS stand-in: lesson_plans answers only rows whose golfer_id is the session's golfer AND that match the filters. */
function fakeClient(answers: Record<string, Answer | ((ops: unknown[][]) => Answer)>) {
  return {
    rpc: () => { throw new Error("a lesson page must not call an RPC"); },
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "in", "limit", "maybeSingle", "single"]) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`a lesson page must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const spec = answers[table];
        const a = typeof spec === "function" ? spec(call.ops) : spec;
        return (a === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(a ?? { data: [], error: null })).then(resolve, reject);
      };
      return q;
    },
  };
}

const ROWS = [
  { id: LESSON_A, golfer_id: GOLFER_A, coach_id: COACH, title: "Tempo ladder", description: "Three sets of ten.\nSlow, then full speed.", goals: ["Smooth transition", { title: "Hold the finish" }, 42],
    drills: [{ name: "Pump drill" }], due_date: "2026-12-15", status: "active", created_at: "2026-11-30T12:00:00Z" },
  { id: LESSON_B, golfer_id: GOLFER_B, coach_id: COACH, title: "Private plan for B", description: "B's private notes", goals: ["B goal"], drills: [],
    due_date: null, status: "active", created_at: "2026-11-30T12:00:00Z" },
];
/** lesson_plans under RLS for `golfer`, filtered as the query asked */
const lessonsFor = (golfer: string) => (ops: unknown[][]): Answer => {
  const eqs = ops.filter((o) => o[0] === "eq") as [string, string, string][];
  const rows = ROWS.filter((r) => r.golfer_id === golfer).filter((r) => eqs.every(([, col, v]) => (r as Record<string, unknown>)[col] === v));
  return { data: rows, error: null };
};

const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

async function render(id: string, answers: Record<string, Answer | ((ops: unknown[][]) => Answer)>) {
  state.client = fakeClient(answers);
  const html = renderToStaticMarkup(await LessonDetailPage({ params: { id } }));
  return { html, text: text(html) };
}
const BACK = /<a class="[^"]*min-h-11 min-w-11[^"]*focus-visible:outline[^"]*" href="\/lessons">.*Back to My Lessons<\/a>/;

beforeEach(() => {
  calls = [];
  state.created = 0;
  state.session = { access_token: "t", user: { id: GOLFER_A, email: null } };
});

describe("lesson detail: a signed-out visit", () => {
  it("is sent to sign in, without building a client or reading anything", async () => {
    state.session = null;
    await expect(LessonDetailPage({ params: { id: LESSON_A } })).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT;replace;/login") });
    expect(state.created).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe("lesson detail: the golfer's own lesson", () => {
  it("reads by lesson id AND verified golfer, then shows its fields, read-only", async () => {
    const { html, text: t } = await render(LESSON_A, { lesson_plans: lessonsFor(GOLFER_A), users: { data: [{ id: COACH, full_name: "Ana Full", display_name: "Coach Ana" }], error: null } });
    expect(calls).toEqual([
      { table: "lesson_plans", ops: [["select", LESSON_DETAIL_COLUMNS], ["eq", "id", LESSON_A], ["eq", "golfer_id", GOLFER_A], ["limit", 1]] },
      { table: "users", ops: [["select", "id, full_name, display_name"], ["in", "id", [COACH]]] },
    ]);
    expect(html).toMatch(/<h1 id="lesson-heading" tabindex="-1"[^>]*>Tempo ladder<\/h1>/);
    expect(t).toContain("From Coach Ana · Due Dec 15, 2026");
    expect(t).toContain("Three sets of ten. Slow, then full speed.");
    expect(html).toMatch(/whitespace-pre-line/);
    expect(t).toContain("Coach notes Three sets of ten.");
    expect(t).toContain("Goals Smooth transition Hold the finish 1 more goal your coach added can't be shown here yet.");
    expect(t).toContain("Drills Pump drill");
    expect(t).toContain("active");
    expect(html).toMatch(BACK);
    expect(t).not.toContain(LESSON_COPY.unavailableHeading);
  });
  it("names the coach 'your coach' when the name is not readable, and omits empty sections", async () => {
    const { text: t } = await render(LESSON_A, {
      lesson_plans: { data: [{ ...ROWS[0], description: null, goals: [], drills: null, due_date: null }], error: null },
      users: { data: [], error: null },
    });
    expect(t).toContain("From your coach");
    expect(t).not.toMatch(/Due|Goals|Drills|Coach notes/);
  });
});

describe("lesson detail: one answer for a missing lesson, another golfer's lesson and a non-lesson URL", () => {
  it("another golfer's lesson reveals nothing and reads nothing else", async () => {
    const { html, text: t } = await render(LESSON_B, { lesson_plans: lessonsFor(GOLFER_A) });
    expect(t).toContain(LESSON_COPY.unavailableHeading);
    expect(t).toContain(LESSON_COPY.unavailableBody);
    for (const secret of ["Private plan for B", "B's private notes", "B goal", "Coach Ana"]) expect(t).not.toContain(secret);
    expect(html).toMatch(BACK);
    expect(calls).toHaveLength(1); // no coach-name read for a lesson that isn't the golfer's
  });
  it("a missing lesson renders exactly the same page as another golfer's lesson (apart from nothing)", async () => {
    const other = await render(LESSON_B, { lesson_plans: lessonsFor(GOLFER_A) });
    const missing = await render(MISSING, { lesson_plans: lessonsFor(GOLFER_A) });
    expect(missing.html).toBe(other.html);
  });
  it.each(["not-a-lesson", "123", `${LESSON_A}x`, `{${LESSON_A}}`, ""])("a URL segment that is not a lesson id (%j) gets the same answer without any read", async (id) => {
    const r = await render(id, { lesson_plans: () => { throw new Error("must not read"); } });
    const other = await render(LESSON_B, { lesson_plans: lessonsFor(GOLFER_A) });
    expect(r.html).toBe(other.html);
  });
  it("a row for another golfer is never shown, even if a read returned one (defence in depth)", async () => {
    const { text: t } = await render(LESSON_B, { lesson_plans: { data: [ROWS[1]], error: null } });
    expect(t).toContain(LESSON_COPY.unavailableHeading);
    expect(t).not.toContain("Private plan for B");
  });
});

describe("lesson detail: a failed read is not 'unavailable' and offers a retry", () => {
  it.each(["error", "reject", "not-a-list"] as const)("a failed read (%s) is shown as an outage with Try again and Back to My Lessons", async (kind) => {
    const answer: Answer = kind === "reject" ? "reject" : kind === "error" ? { data: null, error: { message: "Service Unavailable" } } : { data: { id: LESSON_A }, error: null };
    const { html, text: t } = await render(LESSON_A, { lesson_plans: answer });
    expect(t).toContain(LESSON_COPY.unreadableHeading);
    expect(t).not.toContain(LESSON_COPY.unavailableHeading);
    expect(t).not.toContain("Tempo ladder");
    expect(html).not.toContain("lesson-heading"); // nothing of another state is rendered or passed along (children are null)
    expect(t).toContain(LESSON_COPY.unreadableBody);
    expect(html).toMatch(/<p id="lesson-detail-status" role="status" aria-live="polite" class="sr-only"><\/p>/);
    expect(html).toMatch(/<button type="button" aria-disabled="false" class="[^"]*min-h-11[^"]*">Try again<\/button>/);
    expect(html).toMatch(BACK);
  });
});

describe("lesson detail: the loading state", () => {
  it("shows Back to My Lessons and placeholders only, with an announced loading status", () => {
    const html = renderToStaticMarkup(LessonLoading());
    expect(html).toMatch(BACK);
    expect(html).toMatch(/<p role="status" class="sr-only">Loading this lesson…<\/p>/);
    expect(html).toMatch(/<noscript>.*Turn on JavaScript in your browser to see this lesson\..*<\/noscript>/);
    expect(text(html)).toBe("Back to My Lessons Loading this lesson… Turn on JavaScript in your browser to see this lesson.");
  });
});

describe("lesson detail: entries that can't be shown item by item", () => {
  it("says how many goals or drills the coach added that can't be shown", async () => {
    const { text: t } = await render(LESSON_A, { lesson_plans: { data: [{ ...ROWS[0], goals: [{ x: 1 }, 2], drills: [7] }], error: null }, users: { data: [], error: null } });
    expect(t).toContain("Goals 2 goals your coach added can't be shown here yet.");
    expect(t).toContain("Drills 1 drill your coach added can't be shown here yet.");
  });
});

describe("lesson helpers", () => {
  it("formats a due date as the calendar day it names, in any server time zone", () => {
    expect(formatDueDate("2026-12-15")).toBe("Dec 15, 2026");
    expect(formatDueDate("2026-01-01T00:00:00")).toBe("Jan 1, 2026");
    expect(formatDueDate(null)).toBeNull();
    expect(formatDueDate("soon")).toBeNull();
  });
  it("lists readable goal/drill entries and counts the rest", () => {
    expect(lessonItems(["a", " ", { title: "b" }, { name: "c" }, { text: "d" }, { x: 1 }, 7])).toEqual({ items: ["a", "b", "c", "d"], total: 7 });
    expect(lessonItems(null)).toEqual({ items: [], total: 0 });
    expect(lessonItems({ a: 1 })).toEqual({ items: [], total: 0 });
  });
  it("accepts only canonical UUIDs as lesson ids", () => {
    expect(isLessonId(LESSON_A)).toBe(true);
    expect(isLessonId(LESSON_A.toUpperCase())).toBe(true);
    expect(isLessonId("p1")).toBe(false);
    expect(isLessonId(undefined)).toBe(false);
  });
  it("readLessonForGolfer and readLessonPlans never write or call an RPC, and a failed list read is not empty", async () => {
    const c = fakeClient({ lesson_plans: "reject" });
    expect(await readLessonForGolfer(c, GOLFER_A, LESSON_A)).toEqual({ state: "unreadable" });
    expect(await readLessonPlans(c, GOLFER_A)).toEqual({ ok: false });
  });
});
