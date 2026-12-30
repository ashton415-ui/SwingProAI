import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AG-WEB-READY-10-P13 — the New Plan server boundary (lib/coach-lesson-create.ts) and its shared copy and validation
// (lib/coach-lesson-copy.ts): the rendered-owner binding before Auth, the verified caller and their own client, the draft's
// validation, the ONE RPC call with the draft id, the outcome mapping (success only with a saved lesson id), and outcome-only
// logging. Exercised through the real Server Action module too. Layer: unit (Auth and the caller's client are stand-ins).

vi.mock("server-only", () => ({}));
const auth = vi.hoisted(() => ({ value: null as unknown, throws: null as unknown, calls: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  resolveVerifiedAuth: async () => {
    auth.calls += 1;
    if (auth.throws) throw auth.throws;
    return auth.value;
  },
}));

import { classifyCreateResponse, createLessonForGolfer, readLessonDraft } from "@/lib/coach-lesson-create";
import {
  CREATE_COPY,
  CREATE_OUTCOMES,
  INSTRUCTIONS_MAX,
  LESSON_FIELD,
  SAVED_OUTCOMES,
  TITLE_MAX,
  asCreateResult,
  buildLessonPayload,
  normalizeInstructions,
  normalizeTitle,
  validateDraft,
} from "@/lib/coach-lesson-copy";
import { createLessonPlan } from "@/app/(dashboard)/coach/lesson-plans/new/actions";

const COACH = "cccccccc-0000-4000-8000-000000000001";
const OTHER = "dddddddd-0000-4000-8000-000000000002";
const GOLFER = "11111111-2222-4333-8444-555555555555";
const DRAFT = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const TITLE = "Tempo ladder";
const STEPS = "Ten swings at 3:1.\nThen ten at full speed.";

function form(over: Partial<Record<string, string | string[]>> = {}) {
  const base: Record<string, string | string[]> = {
    [LESSON_FIELD.lessonId]: DRAFT, [LESSON_FIELD.golfer]: GOLFER, [LESSON_FIELD.title]: TITLE,
    [LESSON_FIELD.instructions]: STEPS, [LESSON_FIELD.owner]: COACH, ...over,
  };
  const f = new FormData();
  for (const [k, v] of Object.entries(base)) for (const x of Array.isArray(v) ? v : [v]) if (x !== "__omit") f.append(k, x);
  return f;
}
function client(answer: { data?: unknown; error?: unknown; status?: unknown } | Error) {
  const rpc = vi.fn(async (_fn: string, _args: unknown) => { if (answer instanceof Error) throw answer; return answer; });
  return { rpc, from: vi.fn(() => { throw new Error("saving must not read or write tables directly"); }) };
}
const signedIn = (c: unknown, userId = COACH) => ({ status: "authenticated", userId, email: null, accessToken: "t", client: c, source: "cookie" });

let logs: string[] = [];
beforeEach(() => {
  auth.value = null; auth.throws = null; auth.calls = 0; logs = [];
  for (const m of ["info", "error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
});
afterEach(() => vi.restoreAllMocks());

describe("validateDraft and normalisation (the database's rules, checked before sending)", () => {
  it("accepts a chosen golfer, a 1..120-character title and 1..4000-character instructions", () => {
    expect(validateDraft({ golfer: GOLFER, title: TITLE, instructions: STEPS })).toEqual({});
    expect(validateDraft({ golfer: GOLFER, title: "x".repeat(TITLE_MAX), instructions: "y".repeat(INSTRUCTIONS_MAX) })).toEqual({});
  });
  it.each([
    ["no golfer", { golfer: "", title: TITLE, instructions: STEPS }, "golfer"],
    ["a malformed golfer", { golfer: "not-a-uuid", title: TITLE, instructions: STEPS }, "golfer"],
    ["a blank title", { golfer: GOLFER, title: " \t\n", instructions: STEPS }, "title"],
    ["an overlong title", { golfer: GOLFER, title: "x".repeat(TITLE_MAX + 1), instructions: STEPS }, "title"],
    ["a title with a line break inside", { golfer: GOLFER, title: "Two\nlines", instructions: STEPS }, "title"],
    ["blank instructions", { golfer: GOLFER, title: TITLE, instructions: "  \n " }, "instructions"],
    ["overlong instructions", { golfer: GOLFER, title: TITLE, instructions: "y".repeat(INSTRUCTIONS_MAX + 1) }, "instructions"],
  ])("refuses %s", (_l, draft, field) => {
    expect(Object.keys(validateDraft(draft))).toEqual([field]);
  });
  it.each([
    ["a zero-width space", "Tempo\u200bladder"],
    ["a right-to-left override", "Tempo \u202eladder"],
    ["a bidi isolate", "\u2066Tempo\u2069"],
    ["a byte-order mark", "\ufeffTempo"],
  ])("refuses a title with %s (hidden or reordered text)", (_l, title) => {
    expect(Object.keys(validateDraft({ golfer: GOLFER, title, instructions: STEPS }))).toEqual(["title"]);
  });
  it("keeps emoji joiner sequences in a title, and refuses bidi overrides (only) in instructions", () => {
    expect(validateDraft({ golfer: GOLFER, title: "Family 👨\u200d👩\u200d👧 drill", instructions: STEPS })).toEqual({});
    expect(Object.keys(validateDraft({ golfer: GOLFER, title: TITLE, instructions: "Swing \u202eslowly" }))).toEqual(["instructions"]);
    expect(validateDraft({ golfer: GOLFER, title: TITLE, instructions: "Zero\u200bwidth is fine here" })).toEqual({});
  });
  it("refuses a golfer the page did not offer", () => {
    expect(validateDraft({ golfer: GOLFER, title: TITLE, instructions: STEPS }, [OTHER])).toEqual({ golfer: CREATE_COPY.invalid_recipient });
  });
  it("counts code points (as char_length does) and trims like the database", () => {
    expect(validateDraft({ golfer: GOLFER, title: "⛳".repeat(TITLE_MAX), instructions: STEPS })).toEqual({});
    expect(normalizeTitle("  Hi \r\n")).toBe("Hi");
    expect(normalizeInstructions("\n  line 1\n\nline 2  \n")).toBe("line 1\n\nline 2");
  });
});

describe("buildLessonPayload and asCreateResult", () => {
  it("sends exactly the draft id, golfer, title, instructions and the rendered owner — or nothing without them", () => {
    const p = buildLessonPayload({ lessonId: DRAFT, golfer: GOLFER, title: TITLE, instructions: STEPS }, COACH)!;
    expect(Array.from(p.keys()).sort()).toEqual(Object.values(LESSON_FIELD).sort());
    expect(p.get(LESSON_FIELD.owner)).toBe(COACH);
    expect(buildLessonPayload({ lessonId: DRAFT, golfer: GOLFER, title: TITLE, instructions: STEPS }, null)).toBeNull();
    expect(buildLessonPayload({ lessonId: null, golfer: GOLFER, title: TITLE, instructions: STEPS }, COACH)).toBeNull();
  });
  it("trusts only a known outcome with a message, and a saved outcome only with a lesson id", () => {
    expect(asCreateResult({ outcome: "created", message: "m", lessonId: DRAFT })).toEqual({ outcome: "created", message: "m", lessonId: DRAFT });
    expect(asCreateResult({ outcome: "created", message: "m" })).toBeNull();
    expect(asCreateResult({ outcome: "linked", message: "m" })).toBeNull();
    expect(asCreateResult(undefined)).toBeNull();
    expect(asCreateResult({ outcome: "not_connected", message: "m" })).toEqual({ outcome: "not_connected", message: "m" });
  });
  it("has copy for every outcome, and success only for created and already_saved", () => {
    for (const o of CREATE_OUTCOMES) expect(CREATE_COPY[o].length).toBeGreaterThan(10);
    expect(Array.from(SAVED_OUTCOMES).sort()).toEqual(["already_saved", "created"]);
  });
});

describe("readLessonDraft", () => {
  it("reads one of each field and lower-cases the ids", () => {
    expect(readLessonDraft(form({ [LESSON_FIELD.golfer]: GOLFER.toUpperCase() }))).toEqual({ lessonId: DRAFT, golferId: GOLFER, title: TITLE, instructions: STEPS });
  });
  it("saves the text as written: trimmed, with the browser's CRLF line breaks turned back into \\n", () => {
    expect(readLessonDraft(form({ [LESSON_FIELD.title]: `  ${TITLE}\r\n`, [LESSON_FIELD.instructions]: "\r\n Ten swings at 3:1.\r\nThen ten at full speed.\r\n" })))
      .toEqual({ lessonId: DRAFT, golferId: GOLFER, title: TITLE, instructions: " Ten swings at 3:1.\nThen ten at full speed.".trimStart() });
    expect(normalizeInstructions("a\r\nb\rc\n")).toBe("a\nb\nc");
  });
  it.each([
    ["no draft id", { [LESSON_FIELD.lessonId]: "__omit" }, "page_out_of_date"],
    ["a malformed draft id", { [LESSON_FIELD.lessonId]: "1234" }, "page_out_of_date"],
    ["two golfers", { [LESSON_FIELD.golfer]: [GOLFER, OTHER] }, "invalid_recipient"],
    ["a blank title", { [LESSON_FIELD.title]: "   " }, "invalid_title"],
    ["a huge raw title", { [LESSON_FIELD.title]: "x".repeat(5000) }, "invalid_title"],
    ["blank instructions", { [LESSON_FIELD.instructions]: "" }, "invalid_instructions"],
  ] as [string, Record<string, string | string[]>, string][])("refuses %s", (_l, over, outcome) => {
    expect(readLessonDraft(form(over))).toEqual({ refused: outcome });
  });
});

describe("createLessonForGolfer: owner -> Auth -> owner comparison -> draft -> ONE RPC", () => {
  it("saves through the caller's own client with the draft id, then reports success with the lesson id", async () => {
    const c = client({ data: { outcome: "created", lesson_id: DRAFT }, error: null });
    auth.value = signedIn(c);
    const r = await createLessonForGolfer(form());
    expect(r).toEqual({ outcome: "created", message: CREATE_COPY.created, lessonId: DRAFT });
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith("create_coach_lesson_plan", { p_lesson_id: DRAFT, p_golfer_id: GOLFER, p_title: TITLE, p_instructions: STEPS });
  });
  it("sends the normalised instructions (what a retry of the same draft sends too)", async () => {
    const c = client({ data: { outcome: "created", lesson_id: DRAFT }, error: null });
    auth.value = signedIn(c);
    await createLessonForGolfer(form({ [LESSON_FIELD.instructions]: "Ten swings at 3:1.\r\nThen ten at full speed.\r\n" }));
    expect(c.rpc).toHaveBeenCalledWith("create_coach_lesson_plan", { p_lesson_id: DRAFT, p_golfer_id: GOLFER, p_title: TITLE, p_instructions: STEPS });
  });
  it("the Server Action is a pass-through to the boundary", async () => {
    const c = client({ data: { outcome: "already_saved", lesson_id: DRAFT }, error: null });
    auth.value = signedIn(c);
    expect(await createLessonPlan(form())).toEqual({ outcome: "already_saved", message: CREATE_COPY.already_saved, lessonId: DRAFT });
  });
  it.each([
    ["no rendered owner", { [LESSON_FIELD.owner]: "__omit" }],
    ["a malformed rendered owner", { [LESSON_FIELD.owner]: "me" }],
    ["two rendered owners", { [LESSON_FIELD.owner]: [COACH, COACH] }],
  ] as [string, Record<string, string | string[]>][])("refuses %s before asking Auth", async (_l, over) => {
    expect((await createLessonForGolfer(form(over))).outcome).toBe("page_out_of_date");
    expect(auth.calls).toBe(0);
  });
  it("refuses another account than the one the page was rendered for, without calling the RPC", async () => {
    const c = client({ data: { outcome: "created", lesson_id: DRAFT } });
    auth.value = signedIn(c, OTHER);
    expect((await createLessonForGolfer(form())).outcome).toBe("account_changed");
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it.each([
    ["absent", { status: "absent" }, "session_ended"],
    ["invalid", { status: "invalid" }, "session_ended"],
    ["unavailable", { status: "verification_unavailable" }, "auth_unavailable"],
  ])("maps an Auth answer of %s", async (_l, value, outcome) => {
    auth.value = value;
    expect((await createLessonForGolfer(form())).outcome).toBe(outcome);
  });
  it("maps a thrown Auth check to auth_unavailable", async () => {
    auth.throws = new Error("network");
    expect((await createLessonForGolfer(form())).outcome).toBe("auth_unavailable");
  });
  it("refuses an invalid draft after the account checks, without calling the RPC", async () => {
    const c = client({ data: { outcome: "created", lesson_id: DRAFT } });
    auth.value = signedIn(c);
    expect((await createLessonForGolfer(form({ [LESSON_FIELD.title]: "" }))).outcome).toBe("invalid_title");
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("a thrown RPC call is uncertain (the same draft can be saved again safely)", async () => {
    auth.value = signedIn(client(new Error("socket hang up")));
    expect((await createLessonForGolfer(form())).outcome).toBe("uncertain");
  });
  it("logs the outcome only — never the title, instructions, golfer, draft id or account", async () => {
    auth.value = signedIn(client({ data: { outcome: "not_connected" }, error: null }));
    await createLessonForGolfer(form());
    const all = logs.join("\n");
    expect(all).toContain("not_connected");
    for (const secret of [TITLE, "Ten swings", GOLFER, DRAFT, COACH]) expect(all).not.toContain(secret);
  });
});

describe("classifyCreateResponse", () => {
  it.each([
    [{ data: { outcome: "created", lesson_id: DRAFT } }, { outcome: "created", lessonId: DRAFT }],
    [{ data: { outcome: "already_saved", lesson_id: DRAFT.toUpperCase() } }, { outcome: "already_saved", lessonId: DRAFT }],
    [{ data: { outcome: "created" } }, { outcome: "uncertain" }],
    [{ data: { outcome: "not_connected" } }, { outcome: "not_connected" }],
    [{ data: { outcome: "not_coach" } }, { outcome: "not_coach" }],
    [{ data: { outcome: "invalid_request" } }, { outcome: "invalid_recipient" }],
    [{ data: { outcome: "invalid_title" } }, { outcome: "invalid_title" }],
    [{ data: { outcome: "invalid_instructions" } }, { outcome: "invalid_instructions" }],
    [{ data: { outcome: "conflict" } }, { outcome: "conflict" }],
    [{ data: { outcome: "not_authenticated" } }, { outcome: "session_ended" }],
    [{ data: { outcome: "something_new" } }, { outcome: "uncertain" }],
    [{ data: null }, { outcome: "uncertain" }],
    [{ data: [] }, { outcome: "uncertain" }],
    [{ error: { message: "JWT expired" }, status: 401 }, { outcome: "session_ended" }],
    [{ error: { message: "permission denied" }, status: 403 }, { outcome: "uncertain" }],
  ])("%j -> %j", (response, expected) => {
    expect(classifyCreateResponse(response)).toEqual(expected);
  });
});
