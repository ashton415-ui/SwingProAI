import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AG-WEB-READY-10-P11 — the server boundary behind "Connect with your coach" (lib/coach-connect.ts): input normalisation,
// the verified caller and their own client, the one RPC call, the outcome mapping, outcome-only logging, and the saved-status
// read. No network or database: the verified-auth helper and the client are fakes that record every call.
// AG-WEB-READY-10-P11-A1 — the rendered-owner binding (expected_owner_id compared with the verified caller before the RPC),
// exercised through the real Server Action module (app/(dashboard)/lessons/actions.ts) as well as the boundary, and the
// ASCII-before-upper-case code rule. Layer: unit (Auth and the caller's client are stand-ins; no network or database).

vi.mock("server-only", () => ({}));
const auth = vi.hoisted(() => ({ value: null as unknown, throws: null as unknown, calls: 0 }));
vi.mock("@/utils/supabase/server", () => ({
  resolveVerifiedAuth: async () => {
    auth.calls += 1;
    if (auth.throws) throw auth.throws;
    return auth.value;
  },
}));

import { classifyRpcResponse, connectWithCoach, expectedOwnerIntent, normalizeInviteCode, readCoachConnections } from "@/lib/coach-connect";
import { CONNECT_COPY, EXPECTED_OWNER_FIELD, OWNER_REFUSALS, asConnectResult, buildConnectPayload } from "@/lib/coach-connect-copy";
import { connectCoach } from "@/app/(dashboard)/lessons/actions";

const USER = "11111111-2222-4333-8444-555555555555";
const COACH_A = "aaaaaaaa-0000-4000-8000-000000000001";
const COACH_B = "bbbbbbbb-0000-4000-8000-000000000002";
const CODE = "K7QW2M";
const OTHER = "22222222-3333-4444-8555-666666666666"; // golfer B: the account a stale page was NOT rendered for
const OWNER: [string, string] = [EXPECTED_OWNER_FIELD, USER]; // the account the page was rendered for (golfer A)

function form(entries: [string, FormDataEntryValue][]) {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

type RpcAnswer = { data?: unknown; error?: unknown; status?: unknown } | Error;
function verifiedClient(answer: RpcAnswer) {
  const rpc = vi.fn(async (_fn: string, _args: unknown) => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { rpc, from: vi.fn(() => { throw new Error("connect must not read or write tables"); }) };
}

let logs: string[] = [];
beforeEach(() => {
  auth.value = null;
  auth.throws = null;
  auth.calls = 0;
  logs = [];
  vi.spyOn(console, "info").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
});
afterEach(() => vi.restoreAllMocks());

describe("normalizeInviteCode: one text entry, surrounding spaces trimmed, six ASCII letters or digits, then upper-cased", () => {
  it.each([
    ["k7qw2m", CODE],
    ["  K7QW2M  ", CODE],
    ["\tk7Qw2m\n", CODE],
    [" k7qw2m ", CODE],
  ])("accepts %j as %s", (input, expected) => {
    expect(normalizeInviteCode(form([["invite_code", input]]))).toBe(expected);
  });
  it.each([
    ["empty", [["invite_code", ""]]],
    ["spaces only", [["invite_code", "      "]]],
    ["five characters", [["invite_code", "K7QW2"]]],
    ["seven characters", [["invite_code", "K7QW2MX"]]],
    ["an inner space", [["invite_code", "K7Q W2M"]]],
    ["punctuation", [["invite_code", "K7-W2M"]]],
    ["non-ASCII letters", [["invite_code", "K7QW2Ä"]]],
    ["an overlong value", [["invite_code", `${CODE}${" ".repeat(70)}`]]],
    ["two entries", [["invite_code", CODE], ["invite_code", CODE]]],
    ["no entry", [["code", CODE]]],
  ] as [string, [string, string][]][])("refuses %s", (_label, entries) => {
    expect(normalizeInviteCode(form(entries))).toBeNull();
  });
  // A1: each of these upper-cases to six ASCII letters/digits, so checking AFTER upper-casing (P11) let it through as a code
  it.each([
    ["a long s (U+017F -> S)", "k7qw2ſ", "K7QW2S"],
    ["a sharp s (U+00DF -> SS)", "k7qwß", "K7QWSS"],
    ["an ff ligature (U+FB00 -> FF)", "k7qwﬀ", "K7QWFF"],
    ["a dotless i (U+0131 -> I)", "k7qw2ı", "K7QW2I"],
  ])("refuses %s, which upper-cases to %j", (_label, input, upper) => {
    expect(input.toUpperCase()).toBe(upper);
    expect(/^[A-Z0-9]{6}$/.test(input.trim().toUpperCase())).toBe(true); // the P11 rule would have accepted it
    expect(normalizeInviteCode(form([["invite_code", input]]))).toBeNull();
  });
  it.each([
    ["full-width letters and digits", "Ｋ７ＱＷ２Ｍ"],
    ["a Kelvin sign (U+212A)", "K7QW2M"],
    ["a dotted capital I (U+0130)", "K7QW2İ"],
  ])("refuses %s", (_label, input) => {
    expect(normalizeInviteCode(form([["invite_code", input]]))).toBeNull();
  });
  it("refuses a file and anything that is not FormData", () => {
    expect(normalizeInviteCode(form([["invite_code", new File([CODE], "code.txt")]]))).toBeNull();
    expect(normalizeInviteCode({ invite_code: CODE })).toBeNull();
    expect(normalizeInviteCode(null)).toBeNull();
  });
});

describe("classifyRpcResponse: the RPC's own answers, and anything else is uncertain", () => {
  it.each([
    [{ data: { success: true } }, "linked"],
    [{ data: { success: false, error: "You're already connected to this coach." } }, "already_connected"],
    [{ data: { success: false, error: "Invalid code. Double-check and try again." } }, "invalid_code"],
    [{ data: { success: false, error: "You cannot connect to yourself." } }, "own_code"],
    [{ data: { success: false, error: "Not authenticated." } }, "session_ended"],
    [{ data: { success: false, error: "Something new." } }, "uncertain"],
    [{ data: { success: "true" } }, "uncertain"],
    [{ data: null }, "uncertain"],
    [{ data: [{ success: true }] }, "uncertain"],
    [{ data: null, error: { message: "JWT expired", code: "PGRST301" }, status: 401 }, "session_ended"],
    [{ data: null, error: { message: "permission denied for function link_student_to_coach" }, status: 403 }, "uncertain"],
    [{ data: null, error: { message: "TypeError: fetch failed" }, status: 0 }, "uncertain"],
    [{ data: null, error: { message: "Service Unavailable" }, status: 503 }, "uncertain"],
  ] as [Parameters<typeof classifyRpcResponse>[0], string][])("%j -> %s", (response, outcome) => {
    expect(classifyRpcResponse(response)).toBe(outcome);
  });
});

describe("connectWithCoach: the verified caller's own client, the one normalised code, the existing RPC", () => {
  it("sends nothing for malformed input: refused after the account checks, before any RPC", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: USER, client };
    const r = await connectWithCoach(form([OWNER, ["invite_code", "AB 12"]]));
    expect(r).toEqual({ outcome: "malformed", message: CONNECT_COPY.malformed });
    expect(auth.calls).toBe(1);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("sends nothing for a code that only becomes six ASCII characters when upper-cased", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: USER, client };
    expect((await connectWithCoach(form([OWNER, ["invite_code", "k7qw2ſ"]]))).outcome).toBe("malformed");
    expect((await connectWithCoach(form([OWNER, ["invite_code", "k7qwß"]]))).outcome).toBe("malformed");
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("reports an ended or unverifiable sign-in before a malformed code (the Goals G1 order)", async () => {
    auth.value = { status: "absent" };
    expect((await connectWithCoach(form([OWNER, ["invite_code", "AB 12"]]))).outcome).toBe("session_ended");
    auth.value = { status: "verification_unavailable" };
    expect((await connectWithCoach(form([OWNER, ["invite_code", "AB 12"]]))).outcome).toBe("auth_unavailable");
  });
  it.each([
    [{ status: "absent" }, "session_ended"],
    [{ status: "invalid" }, "session_ended"],
    [{ status: "verification_unavailable" }, "auth_unavailable"],
  ])("does not call the RPC when Auth answers %j", async (value, outcome) => {
    auth.value = value;
    expect((await connectWithCoach(form([OWNER, ["invite_code", CODE]]))).outcome).toBe(outcome);
  });
  it("treats an Auth check that throws as unavailable and sends nothing", async () => {
    auth.throws = new Error("network");
    expect((await connectWithCoach(form([OWNER, ["invite_code", CODE]]))).outcome).toBe("auth_unavailable");
  });
  it("calls link_student_to_coach once with only the normalised code, on the verified caller's client", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: USER, client };
    const r = await connectWithCoach(form([OWNER, ["invite_code", " k7qw2m "], ["student_id", COACH_B], ["coach_id", COACH_A]]));
    expect(r).toEqual({ outcome: "linked", message: CONNECT_COPY.linked });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("link_student_to_coach", { invite_code: CODE });
    expect(client.from).not.toHaveBeenCalled();
  });
  it.each([
    [{ data: { success: false, error: "You're already connected to this coach." } }, "already_connected"],
    [{ data: { success: false, error: "Invalid code. Double-check and try again." } }, "invalid_code"],
    [new Error("socket hang up"), "uncertain"],
    [{ data: null, error: { message: "Service Unavailable" }, status: 503 }, "uncertain"],
  ] as [RpcAnswer, string][])("maps %j to %s", async (answer, outcome) => {
    auth.value = { status: "authenticated", userId: USER, client: verifiedClient(answer) };
    const r = await connectWithCoach(form([OWNER, ["invite_code", CODE]]));
    expect(r.outcome).toBe(outcome);
    expect(r.message).toBe(CONNECT_COPY[r.outcome]);
  });
  it("logs the outcome only: never the code, either user id or a raw provider error", async () => {
    auth.value = { status: "authenticated", userId: USER, client: verifiedClient({ data: null, error: { message: "relation secret_table does not exist" }, status: 500 }) };
    await connectWithCoach(form([OWNER, ["invite_code", CODE]]));
    auth.value = { status: "authenticated", userId: USER, client: verifiedClient({ data: { success: true } }) };
    await connectWithCoach(form([OWNER, ["invite_code", CODE.toLowerCase()]]));
    auth.value = { status: "authenticated", userId: OTHER, client: verifiedClient({ data: { success: true } }) };
    await connectWithCoach(form([OWNER, ["invite_code", CODE]]));
    expect(logs).toEqual(['[coach-connect] {"outcome":"uncertain"}', '[coach-connect] {"outcome":"linked"}', '[coach-connect] {"outcome":"account_changed"}']);
    for (const line of logs) {
      expect(line).not.toMatch(new RegExp(`${CODE}|${CODE.toLowerCase()}|${USER}|${OTHER}|secret_table`));
    }
  });
});

// ── A1: the invite is bound to the account the page was rendered for ──
describe("expectedOwnerIntent: exactly one canonical UUID entry, normalised to lower case", () => {
  it("accepts one UUID entry in either case", () => {
    expect(expectedOwnerIntent(form([OWNER]))).toBe(USER);
    expect(expectedOwnerIntent(form([[EXPECTED_OWNER_FIELD, USER.toUpperCase()]]))).toBe(USER);
  });
  it.each([
    ["no entry", []],
    ["an empty entry", [[EXPECTED_OWNER_FIELD, ""]]],
    ["a padded UUID", [[EXPECTED_OWNER_FIELD, ` ${USER} `]]],
    ["a braced UUID", [[EXPECTED_OWNER_FIELD, `{${USER}}`]]],
    ["an unhyphenated UUID", [[EXPECTED_OWNER_FIELD, USER.replace(/-/g, "")]]],
    ["a non-UUID", [[EXPECTED_OWNER_FIELD, "golfer-a"]]],
    ["two entries (ambiguous)", [OWNER, [EXPECTED_OWNER_FIELD, OTHER]]],
    ["two identical entries", [OWNER, OWNER]],
    ["the wrong field name", [["owner_id", USER]]],
  ] as [string, [string, string][]][])("refuses %s", (_label, entries) => {
    expect(expectedOwnerIntent(form(entries))).toBeNull();
  });
  it("refuses a file and anything that is not FormData", () => {
    expect(expectedOwnerIntent(form([[EXPECTED_OWNER_FIELD, new File([USER], "owner.txt")]]))).toBeNull();
    expect(expectedOwnerIntent({ [EXPECTED_OWNER_FIELD]: USER })).toBeNull();
  });
});

describe("the real Server Action (connectCoach): rendered owner compared with the verified caller before the invite RPC", () => {
  // golfer A rendered the page; the request's session verifies as golfer B (or as A again). Every refusal makes ZERO RPC calls.
  it("A-rendered, B-current: refused as account_changed after one Auth check, with no RPC call and no table access", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: OTHER, client };
    const r = await connectCoach(form([OWNER, ["invite_code", CODE]]));
    expect(r).toEqual({ outcome: "account_changed", message: CONNECT_COPY.account_changed });
    expect(auth.calls).toBe(1);
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).not.toHaveBeenCalled();
    expect(r.message).toMatch(/Reopen My Lessons/);
  });
  it.each([
    ["missing", [["invite_code", CODE]]],
    ["malformed", [[EXPECTED_OWNER_FIELD, "not-a-uuid"], ["invite_code", CODE]]],
    ["ambiguous (two different owners)", [OWNER, [EXPECTED_OWNER_FIELD, OTHER], ["invite_code", CODE]]],
    ["duplicated", [OWNER, OWNER, ["invite_code", CODE]]],
    ["empty", [[EXPECTED_OWNER_FIELD, ""], ["invite_code", CODE]]],
  ] as [string, [string, string][]][])("a %s expected owner is refused as page_out_of_date before Auth, with no RPC call", async (_label, entries) => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: USER, client };
    const r = await connectCoach(form(entries));
    expect(r).toEqual({ outcome: "page_out_of_date", message: CONNECT_COPY.page_out_of_date });
    expect(auth.calls).toBe(0);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("an owner refusal wins over a malformed code (the page itself is out of date)", async () => {
    expect((await connectCoach(form([["invite_code", "AB 12"]]))).outcome).toBe("page_out_of_date");
    expect(auth.calls).toBe(0);
  });
  it("A-rendered, B-current with a malformed code: the account change is reported (it precedes the code check)", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: OTHER, client };
    expect((await connectCoach(form([OWNER, ["invite_code", "AB 12"]]))).outcome).toBe("account_changed");
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("a verified id that is not a UUID never matches", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: "not-a-uuid", client };
    expect((await connectCoach(form([[EXPECTED_OWNER_FIELD, USER], ["invite_code", CODE]]))).outcome).toBe("account_changed");
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("a signed-out or unverifiable caller is reported as such even with a stale owner (no comparison is possible)", async () => {
    auth.value = { status: "absent" };
    expect((await connectCoach(form([OWNER, ["invite_code", CODE]]))).outcome).toBe("session_ended");
    auth.value = { status: "verification_unavailable" };
    expect((await connectCoach(form([OWNER, ["invite_code", CODE]]))).outcome).toBe("auth_unavailable");
  });
  it("the matching owner proceeds (either case): one RPC call, on the verified caller's own client, with only the code", async () => {
    const client = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: USER, client };
    const r = await connectCoach(form([[EXPECTED_OWNER_FIELD, USER.toUpperCase()], ["invite_code", " k7qw2m "]]));
    expect(r.outcome).toBe("linked");
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("link_student_to_coach", { invite_code: CODE });
  });
  it("the expected owner never selects who is linked: B's verified client is the only client, and only on a match", async () => {
    const clientB = verifiedClient({ data: { success: true } });
    auth.value = { status: "authenticated", userId: OTHER, client: clientB };
    expect((await connectCoach(form([[EXPECTED_OWNER_FIELD, OTHER], ["invite_code", CODE]]))).outcome).toBe("linked");
    expect(clientB.rpc).toHaveBeenCalledWith("link_student_to_coach", { invite_code: CODE });
    expect(JSON.stringify(clientB.rpc.mock.calls)).not.toContain(OTHER);
  });
});

describe("buildConnectPayload: the form sends the entered code and the rendered account, or nothing", () => {
  it("carries exactly the code and the rendered owner", () => {
    const p = buildConnectPayload(" k7qw2m ", USER)!;
    expect(Array.from(p.keys())).toEqual(["invite_code", EXPECTED_OWNER_FIELD]);
    expect(p.getAll("invite_code")).toEqual([" k7qw2m "]);
    expect(p.getAll(EXPECTED_OWNER_FIELD)).toEqual([USER]);
  });
  it.each([[null], [undefined], [""]])("sends nothing without a rendered owner (%j): no fallback to the browser's account", (owner) => {
    expect(buildConnectPayload(CODE, owner as string | null | undefined)).toBeNull();
  });
  it("treats a missing entry as empty text", () => {
    expect(buildConnectPayload(null, USER)!.get("invite_code")).toBe("");
  });
  it("names the two owner refusals the form turns into 'Reopen My Lessons'", () => {
    expect(Array.from(OWNER_REFUSALS).sort()).toEqual(["account_changed", "page_out_of_date"]);
    expect(CONNECT_COPY.page_out_of_date).toMatch(/wasn't sent.*Reopen My Lessons/);
  });
});

describe("asConnectResult: only a well-formed server answer is trusted by the form", () => {
  it("accepts a known outcome with a message and refuses anything else", () => {
    expect(asConnectResult({ outcome: "linked", message: "x" })).toEqual({ outcome: "linked", message: "x" });
    expect(asConnectResult(undefined)).toBeNull();
    expect(asConnectResult({ outcome: "connected", message: "x" })).toBeNull();
    expect(asConnectResult({ outcome: "linked" })).toBeNull();
  });
});

// ── saved status: a fake read-only client that records each query and fails on anything but a read ──
type Answer = { data?: unknown; error?: unknown } | "reject";
function readClient(answers: Record<string, Answer>) {
  const calls: { table: string; ops: unknown[][] }[] = [];
  const client = {
    rpc: () => { throw new Error("a status read must not call an RPC"); },
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "in", "limit"]) {
        q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      }
      for (const op of ["insert", "update", "upsert", "delete"]) {
        q[op] = () => { throw new Error(`a status read must not ${op}`); };
      }
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const a = answers[table];
        return a === "reject" ? Promise.reject(new Error("fetch failed")).then(resolve, reject) : Promise.resolve(a).then(resolve, reject);
      };
      return q;
    },
  };
  return { client, calls };
}

describe("readCoachConnections: the verified golfer's active invite relationships, under RLS", () => {
  it("filters by the verified student id and status active", async () => {
    const { client, calls } = readClient({ coach_student_relationships: { data: [], error: null } });
    expect(await readCoachConnections(client as never, USER)).toEqual({ state: "none" });
    expect(calls).toEqual([{ table: "coach_student_relationships", ops: [
      ["select", "id, coach_id, created_at"], ["eq", "student_id", USER], ["eq", "status", "active"], ["order", "created_at", { ascending: true }],
    ] }]);
  });
  it.each([
    ["an error", { data: null, error: { message: "permission denied" } }],
    ["a rejected request", "reject"],
    ["a body that is not a list", { data: { id: 1 }, error: null }],
    ["a row without a coach id", { data: [{ id: "r1" }], error: null }],
  ] as [string, Answer][])("is unreadable, never none, after %s", async (_label, answer) => {
    const { client } = readClient({ coach_student_relationships: answer });
    expect(await readCoachConnections(client as never, USER)).toEqual({ state: "unreadable" });
  });
  it("lists every active coach by name, in connection order", async () => {
    const { client, calls } = readClient({
      coach_student_relationships: { data: [{ id: "r1", coach_id: COACH_B }, { id: "r2", coach_id: COACH_A }], error: null },
      users: { data: [{ id: COACH_A, full_name: "Ana Full", display_name: "Coach Ana" }, { id: COACH_B, full_name: "Ben Full", display_name: null }], error: null },
    });
    expect(await readCoachConnections(client as never, USER)).toEqual({ state: "connected", count: 2, names: ["Ben Full", "Coach Ana"] });
    expect(calls[1]).toEqual({ table: "users", ops: [["select", "id, full_name, display_name"], ["in", "id", [COACH_B, COACH_A]]] });
  });
  it.each([
    ["the names read fails", { data: null, error: { message: "x" } }],
    ["the names read rejects", "reject"],
    ["a name is not readable", { data: [{ id: COACH_A, full_name: "Ana", display_name: null }], error: null }],
  ] as [string, Answer][])("shows the count only when %s", async (_label, users) => {
    const { client } = readClient({
      coach_student_relationships: { data: [{ id: "r1", coach_id: COACH_A }, { id: "r2", coach_id: COACH_B }], error: null },
      users,
    });
    expect(await readCoachConnections(client as never, USER)).toEqual({ state: "connected", count: 2, names: null });
  });
});
