import { describe, expect, it } from "vitest";
import {
  COACH_LESSON_COLUMNS,
  MAX_PAGES,
  NAME_CHUNK,
  ROSTER_COPY,
  ROSTER_PAGE_SIZE,
  countActiveLessonPlans,
  identifyGolfers,
  mergeRoster,
  nameKey,
  readCoachLessonPlans,
  readCoachRoster,
  readGolferNames,
  rosterLabel,
  shownName,
  type GolferNames,
  type NamesRead,
} from "@/lib/coach-roster";

// AG-WEB-READY-10-P13 — the coach's roster and lesson-plan reads (lib/coach-roster.ts): both relationship stores merged into one
// entry per golfer, lesson eligibility only from an ACTIVE accepted invite, names from a separate read with only the needed
// columns, and failed reads reported as failures. AG-WEB-READY-10-P13-A1 — complete keyset-paged reads (a failed or untrusted
// later page is unreadable, never partial), bounded name lookups, and send readiness only for golfers the coach can tell apart
// by name. Layer: unit (fake caller-scoped clients record every query; no network or database).

const COACH = "cccccccc-0000-4000-8000-000000000001";
const G1 = "11111111-0000-4000-8000-000000000001"; // accepted invite, active
const G2 = "22222222-0000-4000-8000-000000000002"; // legacy roster only, active
const G3 = "33333333-0000-4000-8000-000000000003"; // pending (legacy)
const G4 = "44444444-0000-4000-8000-000000000004"; // in both stores, both active
const G5 = "55555555-0000-4000-8000-000000000005"; // invite inactive only
const G6 = "66666666-0000-4000-8000-000000000006"; // invite pending only
const G7 = "77777777-0000-4000-8000-000000000007";
const G8 = "88888888-0000-4000-8000-000000000008";

type Answer = { data?: unknown; error?: unknown; count?: unknown } | "reject";
type Call = { table: string; ops: unknown[][] };
const OPS = ["select", "eq", "order", "in", "limit", "gt"];

/**
 * answers each table with a fixed answer (whatever the query); a list answer to a query that asked for the exact count gets its
 * length as the count, as PostgREST would (unless the answer sets one)
 */
function fakeClient(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  return {
    calls,
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of OPS) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`a read must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const a = answers[table] ?? { data: [], error: null };
        const counted = call.ops.some((o) => o[0] === "select" && (o[2] as { count?: string } | undefined)?.count === "exact");
        const withCount = a !== "reject" && counted && Array.isArray(a.data) && a.count === undefined ? { ...a, count: a.data.length } : a;
        return (withCount === "reject" ? Promise.reject(new Error("fetch failed")) : Promise.resolve(withCount)).then(resolve, reject);
      };
      return q;
    },
  };
}

/**
 * A PostgREST-like fake for the relationship stores: honours eq, gt, order and limit, returns the exact count when asked, and
 * caps every answer at `serverCap` rows (PostgREST's max_rows). `failOn` fails a store's n-th request (1-based); `ignoreGt`
 * simulates a server that ignores the continuation filter.
 */
function pagedClient(
  stores: { invites: { id: string; status: string }[]; legacy: { id: string; status: string }[] },
  opts: {
    serverCap?: number; failOn?: Partial<Record<string, number>>; ignoreGt?: boolean; names?: Record<string, GolferNames | null>; namesFailOn?: number;
    /** never return the exact count */ omitCount?: boolean;
    /** answer an empty list (200) from this store request on (1-based) */ emptyFrom?: number;
  } = {},
) {
  const calls: Call[] = [];
  const seen: Record<string, number> = {};
  return {
    calls,
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of OPS) q[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return q; };
      for (const op of ["insert", "update", "upsert", "delete"]) q[op] = () => { throw new Error(`a read must not ${op}`); };
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        seen[table] = (seen[table] ?? 0) + 1;
        const op = (name: string) => call.ops.find((o) => o[0] === name);
        if (table === "users") {
          if (opts.namesFailOn === seen[table]) return Promise.resolve({ data: null, error: { message: "x" } }).then(resolve, reject);
          const ids = (op("in")?.[2] as string[]) ?? [];
          const data = ids.filter((id) => opts.names?.[id]).map((id) => ({ id, display_name: opts.names![id]!.display, full_name: opts.names![id]!.full }));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
        if (opts.failOn?.[table] === seen[table]) return Promise.resolve({ data: null, error: { message: "page failed" } }).then(resolve, reject);
        const col = table === "coach_student_relationships" ? "student_id" : "golfer_id";
        const all = (table === "coach_student_relationships" ? stores.invites : stores.legacy).slice().sort((a, b) => a.id.localeCompare(b.id));
        const after = op("gt")?.[2] as string | undefined;
        const rows = all.filter((r) => opts.ignoreGt || after === undefined || r.id > after);
        const limit = Math.min(Number(op("limit")?.[1] ?? Infinity), opts.serverCap ?? Infinity);
        const counted = !opts.omitCount && (op("select")?.[2] as { count?: string } | undefined)?.count === "exact";
        const empty = opts.emptyFrom !== undefined && seen[table] >= opts.emptyFrom;
        const data = empty ? [] : rows.slice(0, limit).map((r) => ({ [col]: r.id, status: r.status }));
        return Promise.resolve({ data, error: null, count: counted ? all.length : null }).then(resolve, reject);
      };
      return q;
    },
  };
}
const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const many = (from: number, to: number, status = "active") => Array.from({ length: to - from + 1 }, (_, i) => ({ id: uuid(from + i), status }));
const namesFor = (rows: { id: string }[]) => Object.fromEntries(rows.map((r, i) => [r.id, { display: `Golfer ${i}`, full: null }]));
const named = (m: Record<string, string>): NamesRead => ({ ok: true, names: new Map(Object.entries(m).map(([id, n]) => [id, { display: n, full: null }])) });
/** a character from its code point (invisible and look-alike characters are never written literally in this file) */
const ch = (...cps: number[]) => String.fromCharCode(...cps);

describe("mergeRoster: one entry per golfer; eligibility only from an active accepted invite", () => {
  const entries = mergeRoster(
    [{ id: G1, status: "active" }, { id: G4, status: "active" }, { id: G5, status: "inactive" }, { id: G6, status: "pending" }],
    [{ id: G2, status: "active" }, { id: G3, status: "pending" }, { id: G4, status: "active" }],
    named({ [G1]: "Golfer One", [G4]: "Golfer Four" }),
  );
  const byId = new Map(entries.map((e) => [e.golferId, e]));

  it("lists a golfer in both stores once", () => {
    expect(entries.filter((e) => e.golferId === G4)).toHaveLength(1);
    expect(byId.get(G4)).toMatchObject({ invite: "active", legacy: "active", active: true, canSendLesson: true, readyToSend: true, name: "Golfer Four" });
  });
  it("an accepted, active invite can receive lessons", () => {
    expect(byId.get(G1)).toMatchObject({ invite: "active", legacy: null, active: true, pending: false, canSendLesson: true, readyToSend: true });
  });
  it("a legacy-only active entry stays listed and active, with its status, but confers no lesson right", () => {
    expect(byId.get(G2)).toMatchObject({ invite: null, legacy: "active", active: true, canSendLesson: false, readyToSend: false, name: null });
  });
  it("pending entries (either store) are listed as pending and confer no lesson right", () => {
    expect(byId.get(G3)).toMatchObject({ legacy: "pending", active: false, pending: true, canSendLesson: false });
    expect(byId.get(G6)).toMatchObject({ invite: "pending", active: false, pending: true, canSendLesson: false });
  });
  it("an inactive-only entry is not listed", () => {
    expect(byId.has(G5)).toBe(false);
  });
  it("orders eligible golfers first (by name), then other active, then pending", () => {
    expect(entries.map((e) => e.golferId)).toEqual([G4, G1, G2, G3, G6]);
  });
  it("ignores malformed rows", () => {
    expect(mergeRoster([{ id: 7, status: "active" }, { id: G1, status: null }], [], { ok: true, names: new Map() })).toEqual([]);
  });
});

describe("P13-A1 identifyGolfers: a send action only for a golfer the coach can tell apart by name", () => {
  const read = (m: Record<string, GolferNames>): NamesRead => ({ ok: true, names: new Map(Object.entries(m)) });
  it("two golfers with the same name are both withheld, under that name", () => {
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: "Taylor Green", full: null }, [G2]: { display: "Taylor Green", full: "Taylor Green" } }));
    expect(out.get(G1)).toEqual({ name: "Taylor Green", identity: "same_name" });
    expect(out.get(G2)).toEqual({ name: "Taylor Green", identity: "same_name" });
  });
  it("names that only differ in case, spacing or invisible characters count as the same", () => {
    for (const other of ["taylor green", "Taylor  Green", " Taylor Green ", "Taylor\u200bGreen".replace("\u200b", "\u200b "), "Ｔａｙｌｏｒ Green"]) {
      const out = identifyGolfers([G1, G2], read({ [G1]: { display: "Taylor Green", full: null }, [G2]: { display: other, full: null } }));
      expect([out.get(G1)?.identity, out.get(G2)?.identity], other).toEqual(["same_name", "same_name"]);
    }
  });
  it("a distinct full name tells same-named golfers apart (added to the label)", () => {
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: "Jordan Lee", full: "Jordan Ann Lee" }, [G2]: { display: "Jordan Lee", full: "Jordan Bea Lee" } }));
    expect(out.get(G1)).toEqual({ name: "Jordan Lee (Jordan Ann Lee)", identity: "named" });
    expect(out.get(G2)).toEqual({ name: "Jordan Lee (Jordan Bea Lee)", identity: "named" });
  });
  it("a group is told apart only as a whole: one member without a distinct full name withholds every member (security review)", () => {
    const out = identifyGolfers([G1, G2, G3], read({
      [G1]: { display: "Jordan Lee", full: "Jordan Ann Lee" }, [G2]: { display: "Jordan Lee", full: null }, [G3]: { display: "Jordan Lee", full: "jordan lee" },
    }));
    expect([G1, G2, G3].map((g) => out.get(g))).toEqual([
      { name: "Jordan Lee", identity: "same_name" }, { name: "Jordan Lee", identity: "same_name" }, { name: "Jordan Lee", identity: "same_name" },
    ]);
  });
  it("shared full names do not tell golfers apart", () => {
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: "Sam", full: "Sam Fox" }, [G2]: { display: "Sam", full: "Sam Fox" } }));
    expect([out.get(G1)?.identity, out.get(G2)?.identity]).toEqual(["same_name", "same_name"]);
  });
  it("a combined label is compared with every label, offered or withheld: one that reads like another is withheld", () => {
    // G1/G2 are told apart ("Sam (Fox)", "Sam (Bee)"); G3 and G4 are literally named "Sam (Fox)" (withheld as the same name)
    const out = identifyGolfers([G1, G2, G3, G4], read({
      [G1]: { display: "Sam", full: "Fox" }, [G2]: { display: "Sam", full: "Bee" }, [G3]: { display: "Sam (Fox)", full: null }, [G4]: { display: "Sam (Fox)", full: null },
    }));
    // the colliding "Sam (Fox)" is withheld with the rest of its group: "Sam (Bee)" is not left offered alone (re-check NOTE-A)
    expect(out.get(G1)).toEqual({ name: "Sam (Fox)", identity: "same_name" });
    expect(out.get(G2)).toEqual({ name: "Sam (Bee)", identity: "same_name" });
    expect([out.get(G3)?.identity, out.get(G4)?.identity]).toEqual(["same_name", "same_name"]);
  });
  it.each([
    ["capital I for small l", "AIex Smith", "Alex Smith"], ["digit one for small l", "A1ex Smith", "Alex Smith"], ["bar for small l", "A|ex Smith", "Alex Smith"],
    ["small i for small l", "Bili Fox", "Bill Fox"], ["digit zero for o", "J0hn Fox", "John Fox"], ["rn for m", "Kirn Lee", "Kim Lee"],
    ["vv for w", "Evva Fox", "Ewa Fox"], ["Cyrillic capital Shha for H", `${ch(0x04ba)}elen Fox`, "Helen Fox"], ["Greek capital Nu for N", `${ch(0x039d)}ick Fox`, "Nick Fox"],
    ["Greek capital Iota for I", `${ch(0x0399)}an Fox`, "Ian Fox"], ["Cyrillic palochka for l", `A${ch(0x04c0)}ex Smith`, "Alex Smith"],
  ])("plain-ASCII and capital look-alikes count as the same name: %s (security re-check)", (_l, a, b) => {
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: null, full: a }, [G2]: { display: null, full: b } }));
    expect([out.get(G1)?.identity, out.get(G2)?.identity], `${a} / ${b}`).toEqual(["same_name", "same_name"]);
  });
  it("distinct ordinary names stay distinct (the fold only joins names that can read alike)", () => {
    const out = identifyGolfers([G1, G2, G3, G4], read({
      [G1]: { display: null, full: "Alex Smith" }, [G2]: { display: null, full: "Alex Smyth" }, [G3]: { display: null, full: "Morgan Unique" }, [G4]: { display: null, full: "Jordan Lee" },
    }));
    expect([G1, G2, G3, G4].map((g) => out.get(g)?.identity)).toEqual(["named", "named", "named", "named"]);
  });
  it("a name with fullwidth brackets reads like a combined label and is caught (security review)", () => {
    const fullwidth = `Sam${ch(0xff08)}Sam Fox${ch(0xff09)}`;
    const out = identifyGolfers([G1, G2, G3], read({ [G1]: { display: "Sam", full: "Sam Fox" }, [G2]: { display: "Sam", full: "Sam Bee" }, [G3]: { display: fullwidth, full: null } }));
    // G1's combined label collides with G3's name, so G1 is withheld with its whole group (G2 too)
    expect([out.get(G1)?.identity, out.get(G2)?.identity, out.get(G3)?.identity]).toEqual(["same_name", "same_name", "same_name"]);
  });
  it.each([
    ["combining grapheme joiner", ch(0x034f)], ["variation selector 16", ch(0xfe0f)], ["variation selector 1", ch(0xfe00)],
    ["Hangul filler", ch(0x3164)], ["Hangul choseong filler", ch(0x115f)], ["Hangul jungseong filler", ch(0x1160)],
    ["halfwidth Hangul filler", ch(0xffa0)], ["Khmer inherent vowel", ch(0x17b4)], ["Mongolian variation selector", ch(0x180b)],
    ["braille blank", ch(0x2800)], ["soft hyphen", ch(0x00ad)], ["zero-width joiner", ch(0x200d)], ["word joiner", ch(0x2060)],
  ])("an invisible %s inside or instead of a space does not make a second 'Taylor Green' (security review MUST-1)", (_l, c) => {
    for (const variant of [`Taylor${c} Green`, `Taylor${c}Green`, `Taylor Green${c}`, `${c}Taylor Green`]) {
      const out = identifyGolfers([G1, G2], read({ [G1]: { display: null, full: "Taylor Green" }, [G2]: { display: null, full: variant } }));
      expect([out.get(G1)?.identity, out.get(G2)?.identity], JSON.stringify(variant)).toEqual(["same_name", "same_name"]);
    }
  });
  it.each([
    ["Cyrillic a", `T${ch(0x0430)}ylor Green`], ["Cyrillic capital T and e", `${ch(0x0422)}aylor Gr${ch(0x0435)}en`], ["Greek omicron", `Tayl${ch(0x03bf)}r Green`],
    ["Greek capital Tau", `${ch(0x03a4)}aylor Green`], ["fullwidth letters", `${ch(0xff34, 0xff41, 0xff59, 0xff4c, 0xff4f, 0xff52)} Green`],
    ["dotless i (in a name with an i)", `Mor${ch(0x0131)}n`],
  ])("a %s look-alike counts as the same name (security review SHOULD-1)", (_l, variant) => {
    const original = variant.startsWith("Mor") ? "Morin" : "Taylor Green";
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: null, full: original }, [G2]: { display: null, full: variant } }));
    expect([out.get(G1)?.identity, out.get(G2)?.identity]).toEqual(["same_name", "same_name"]);
  });
  it("a name that reads like the page's own neutral labels identifies no one (security review SHOULD-3)", () => {
    const out = identifyGolfers([G1, G2, G3], read({
      [G1]: { display: null, full: "Unnamed golfer" }, [G2]: { display: "name NOT loaded", full: null }, [G3]: { display: `Unnamed${ch(0x3164)}golfer`, full: null },
    }));
    expect([G1, G2, G3].map((g) => out.get(g))).toEqual([{ name: null, identity: "no_name" }, { name: null, identity: "no_name" }, { name: null, identity: "no_name" }]);
  });
  it("a name of nothing visible identifies no one", () => {
    const out = identifyGolfers([G1], read({ [G1]: { display: null, full: `${ch(0x3164)}${ch(0x2800)}${ch(0x034f)}` } }));
    expect(out.get(G1)).toEqual({ name: null, identity: "no_name" });
  });
  it("a combined label keeps each right-to-left part in its own direction (isolated), and the isolation is ignored when comparing", () => {
    const hebrew = ch(0x05d3, 0x05e0, 0x05d4); // three Hebrew letters
    const out = identifyGolfers([G1, G2], read({ [G1]: { display: hebrew, full: `${hebrew} A` }, [G2]: { display: hebrew, full: `${hebrew} B` } }));
    expect(out.get(G1)).toEqual({ name: `${ch(0x2068)}${hebrew}${ch(0x2069)} (${ch(0x2068)}${hebrew} A${ch(0x2069)})`, identity: "named" });
    expect(nameKey(out.get(G1)!.name!)).toBe(nameKey(`${hebrew} (${hebrew} A)`));
    const latin = identifyGolfers([G1, G2], read({ [G1]: { display: "Jo", full: "Jo Ann" }, [G2]: { display: "Jo", full: "Jo Bea" } }));
    expect(latin.get(G1)?.name).toBe("Jo (Jo Ann)"); // nothing added to left-to-right names
  });
  it("no name at all is withheld; the full name stands in when there is no display name", () => {
    const out = identifyGolfers([G1, G2], read({ [G2]: { display: null, full: "Morgan Full" } }));
    expect(out.get(G1)).toEqual({ name: null, identity: "no_name" });
    expect(out.get(G2)).toEqual({ name: "Morgan Full", identity: "named" });
  });
  it("a failed name lookup withholds everyone as names_unavailable (recoverable), not as unnamed", () => {
    const out = identifyGolfers([G1, G2], { ok: false });
    expect(Array.from(out.values())).toEqual([{ name: null, identity: "names_unavailable" }, { name: null, identity: "names_unavailable" }]);
    expect(rosterLabel({ name: null, identity: "names_unavailable" })).toBe(ROSTER_COPY.nameUnavailable);
    expect(rosterLabel({ name: null, identity: "no_name" })).toBe(ROSTER_COPY.unnamed);
  });
  it("only eligible AND named entries are ready to send; legacy entries stay viewable", () => {
    const entries = mergeRoster(
      [{ id: G1, status: "active" }, { id: G2, status: "active" }, { id: G3, status: "active" }, { id: G4, status: "active" }],
      [{ id: G5, status: "active" }],
      read({ [G1]: { display: "Taylor Green", full: null }, [G2]: { display: "Taylor Green", full: null }, [G4]: { display: "Morgan Unique", full: null } }),
    );
    const by = new Map(entries.map((e) => [e.golferId, e]));
    expect([G1, G2, G3, G4, G5].map((g) => [by.get(g)?.canSendLesson, by.get(g)?.readyToSend, by.get(g)?.identity])).toEqual([
      [true, false, "same_name"], [true, false, "same_name"], [true, false, "no_name"], [true, true, "named"], [false, false, "no_name"],
    ]);
  });
  it("shown names drop invisible and direction characters; a name of only those is no name", () => {
    expect(shownName("  Taylor\u202e  Green\u200b ")).toBe("Taylor Green");
    expect(shownName("\u200b\u2066")).toBeNull();
    expect(nameKey("Ｔａｙｌｏｒ\u00a0GREEN")).toBe("taylorgreen"); // spacing never tells names apart
  });
});

describe("readCoachRoster", () => {
  it("reads both stores for the verified coach with explicit columns, ordered keyset pages with an exact count, then names", async () => {
    const client = fakeClient({
      coach_student_relationships: { data: [{ student_id: G1, status: "active" }], error: null },
      coach_golfer_relationships: { data: [{ golfer_id: G2, status: "active" }, { golfer_id: G3, status: "pending" }], error: null },
      users: { data: [{ id: G1, display_name: "  Golfer One ", full_name: "Ignored" }], error: null },
    });
    const r = await readCoachRoster(client, COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 2, pendingCount: 1, names: "read" });
    if (!r.ok) throw new Error("unreachable");
    expect(r.entries.map((e) => [e.golferId, e.name, e.canSendLesson, e.readyToSend])).toEqual([[G1, "Golfer One", true, true], [G2, null, false, false], [G3, null, false, false]]);
    const csr = client.calls.find((c) => c.table === "coach_student_relationships")!;
    expect(csr.ops).toEqual([["select", "student_id, status", { count: "exact" }], ["eq", "coach_id", COACH], ["order", "student_id", { ascending: true }], ["limit", ROSTER_PAGE_SIZE]]);
    const cgr = client.calls.find((c) => c.table === "coach_golfer_relationships")!;
    expect(cgr.ops).toEqual([["select", "golfer_id, status", { count: "exact" }], ["eq", "coach_id", COACH], ["order", "golfer_id", { ascending: true }], ["limit", ROSTER_PAGE_SIZE]]);
    const users = client.calls.find((c) => c.table === "users")!;
    expect(users.ops[0]).toEqual(["select", "id, display_name, full_name"]);
    expect(String(users.ops[0][1])).not.toMatch(/email|stripe|subscription|handicap/);
    // names only for the golfer with an active accepted invite: the only kind the users policy lets a coach read
    expect(users.ops[1]).toEqual(["in", "id", [G1]]);
    expect(client.calls.filter((c) => c.table === "users")).toHaveLength(1);
  });
  it("a roster with no accepted invite looks no names up, and its entries keep the neutral label", async () => {
    const client = fakeClient({ coach_golfer_relationships: { data: [{ golfer_id: G2, status: "active" }, { golfer_id: G3, status: "pending" }], error: null } });
    const r = await readCoachRoster(client, COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 1, pendingCount: 1, names: "read" });
    if (r.ok) expect(r.entries.map((e) => rosterLabel(e))).toEqual([ROSTER_COPY.unnamed, ROSTER_COPY.unnamed]);
    expect(client.calls.some((c) => c.table === "users")).toBe(false);
  });
  it.each([
    ["the invite read fails", { coach_student_relationships: { data: null, error: { message: "x" } } }],
    ["the legacy read fails", { coach_golfer_relationships: { data: null, error: { code: "PGRST200" } } }],
    ["a read rejects", { coach_student_relationships: "reject" }],
  ] as [string, Record<string, Answer>][])("is unreadable (never an empty roster) when %s", async (_l, answers) => {
    expect(await readCoachRoster(fakeClient(answers), COACH)).toEqual({ ok: false });
  });
  it("a failed names read keeps the roster and its counts, withholds sending, and says the names were not loaded", async () => {
    const r = await readCoachRoster(fakeClient({
      coach_student_relationships: { data: [{ student_id: G1, status: "active" }], error: null },
      users: { data: null, error: { message: "x" } },
    }), COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 1, names: "unavailable" });
    if (r.ok) expect(r.entries[0]).toMatchObject({ name: null, identity: "names_unavailable", canSendLesson: true, readyToSend: false });
  });
  it("an empty roster is ok and empty, without a names read", async () => {
    const client = fakeClient({});
    expect(await readCoachRoster(client, COACH)).toEqual({ ok: true, entries: [], activeCount: 0, pendingCount: 0, names: "read" });
    expect(client.calls.some((c) => c.table === "users")).toBe(false);
  });
  it("Coach Portal counting looks no names up", async () => {
    const client = fakeClient({ coach_student_relationships: { data: [{ student_id: G1, status: "active" }], error: null } });
    expect(await readCoachRoster(client, COACH, { names: false })).toMatchObject({ ok: true, activeCount: 1, names: "skipped" });
    expect(client.calls.some((c) => c.table === "users")).toBe(false);
  });
});

describe("P13-A1 readCoachRoster: complete reads across page boundaries", () => {
  const P = 3;
  it.each([
    ["just below a page (2 rows)", 2, 1],
    ["exactly one page (3 rows)", 3, 1],
    ["one above a page (4 rows)", 4, 2],
    ["two full pages (6 rows)", 6, 2],
    ["two pages and one (7 rows)", 7, 3],
  ])("%s: every golfer is counted and offered, each store read in the fewest pages", async (_l, n, pages) => {
    const invites = many(1, n);
    const client = pagedClient({ invites, legacy: [] }, { names: namesFor(invites) });
    const r = await readCoachRoster(client, COACH, { pageSize: P });
    expect(r).toMatchObject({ ok: true, activeCount: n, names: "read" });
    if (r.ok) expect(r.entries.filter((e) => e.readyToSend).map((e) => e.golferId).sort()).toEqual(invites.map((x) => x.id));
    expect(client.calls.filter((c) => c.table === "coach_student_relationships")).toHaveLength(pages);
  });
  it("continues after the last golfer read, and counts a golfer in both stores once across the boundary", async () => {
    const invites = many(1, 4);
    const legacy = [...many(3, 5), { id: uuid(9), status: "pending" }];
    const client = pagedClient({ invites, legacy }, { names: namesFor(invites) });
    const r = await readCoachRoster(client, COACH, { pageSize: P });
    expect(r).toMatchObject({ ok: true, activeCount: 5, pendingCount: 1 });
    if (r.ok) {
      expect(r.entries.filter((e) => e.golferId === uuid(3) || e.golferId === uuid(4))).toHaveLength(2);
      expect(r.entries.filter((e) => e.canSendLesson)).toHaveLength(4);
    }
    const page2 = client.calls.filter((c) => c.table === "coach_student_relationships")[1];
    expect(page2.ops).toEqual([["select", "student_id, status"], ["eq", "coach_id", COACH], ["gt", "student_id", uuid(3)], ["order", "student_id", { ascending: true }], ["limit", P]]);
  });
  it("a server row cap below the page size is read further (1,001 golfers, cap 1,000)", async () => {
    const invites = many(1, 1001);
    const client = pagedClient({ invites, legacy: invites }, { serverCap: 1000, names: namesFor(invites) });
    const r = await readCoachRoster(client, COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 1001 });
    if (r.ok) expect(r.entries.filter((e) => e.readyToSend)).toHaveLength(1001);
    expect(client.calls.filter((c) => c.table === "coach_student_relationships")).toHaveLength(2);
    // names looked up in bounded chunks
    const lookups = client.calls.filter((c) => c.table === "users");
    expect(lookups).toHaveLength(Math.ceil(1001 / NAME_CHUNK));
    expect(Math.max(...lookups.map((c) => (c.ops.find((o) => o[0] === "in")![2] as string[]).length))).toBe(NAME_CHUNK);
  });
  it("the same 1,001 golfers with a cap of 400: still complete", async () => {
    const invites = many(1, 1001);
    const r = await readCoachRoster(pagedClient({ invites, legacy: [] }, { serverCap: 400, names: namesFor(invites) }), COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 1001 });
  });
  it.each([
    ["the invites' second page fails", { coach_student_relationships: 2 }],
    ["the legacy roster's second page fails", { coach_golfer_relationships: 2 }],
  ])("%s: the roster is unreadable, never a partial count", async (_l, failOn) => {
    const invites = many(1, 4);
    expect(await readCoachRoster(pagedClient({ invites, legacy: many(1, 4) }, { failOn, names: namesFor(invites) }), COACH, { pageSize: P })).toEqual({ ok: false });
  });
  it("a server that ignores the continuation is not trusted (no loop, no double count)", async () => {
    const invites = many(1, 4);
    expect(await readCoachRoster(pagedClient({ invites, legacy: [] }, { ignoreGt: true }), COACH, { pageSize: P })).toEqual({ ok: false });
  });
  it("rows out of order are not trusted", async () => {
    const client = fakeClient({ coach_student_relationships: { data: [{ student_id: G2, status: "active" }, { student_id: G1, status: "active" }], error: null } });
    expect(await readCoachRoster(client, COACH)).toEqual({ ok: false });
  });
  // security review SHOULD-5: a read that cannot prove it is complete is never shown as complete
  it("no exact count (with a server cap below the page size): unreadable, not 400 of 1,001", async () => {
    const invites = many(1, 1001);
    expect(await readCoachRoster(pagedClient({ invites, legacy: [] }, { serverCap: 400, omitCount: true, names: namesFor(invites) }), COACH)).toEqual({ ok: false });
    expect(await readCoachRoster(pagedClient({ invites: many(1, 2), legacy: [] }, { omitCount: true }), COACH)).toEqual({ ok: false });
  });
  it("a later page answering an empty list before the counted rows were read: unreadable", async () => {
    const invites = many(1, 7);
    expect(await readCoachRoster(pagedClient({ invites, legacy: [] }, { emptyFrom: 2, names: namesFor(invites) }), COACH, { pageSize: P })).toEqual({ ok: false });
  });
  it("a first page answering an empty list while the count says there are rows: unreadable", async () => {
    expect(await readCoachRoster(pagedClient({ invites: many(1, 3), legacy: [] }, { emptyFrom: 1 }), COACH, { pageSize: P })).toEqual({ ok: false });
  });
  it("a short later page (a server cap that changed between pages) is read further, and an empty end before the count fails", async () => {
    const invites = many(1, 7);
    const capped = pagedClient({ invites, legacy: [] }, { serverCap: 2, names: namesFor(invites) });
    expect(await readCoachRoster(capped, COACH, { pageSize: P })).toMatchObject({ ok: true, activeCount: 7 });
    expect(capped.calls.filter((c) => c.table === "coach_student_relationships")).toHaveLength(4);
  });
  it("more pages than MAX_PAGES: unreadable, never the first pages alone", async () => {
    const invites = many(1, MAX_PAGES + 1);
    const client = pagedClient({ invites, legacy: [] }, { names: namesFor(invites) });
    expect(await readCoachRoster(client, COACH, { pageSize: 1 })).toEqual({ ok: false });
    expect(client.calls.filter((c) => c.table === "coach_student_relationships")).toHaveLength(MAX_PAGES);
    expect(await readCoachRoster(pagedClient({ invites: many(1, MAX_PAGES), legacy: [] }, { names: namesFor(many(1, MAX_PAGES)) }), COACH, { pageSize: 1 })).toMatchObject({ ok: true, activeCount: MAX_PAGES });
  });
  it("a failed later name chunk makes every name unavailable (recoverable), with the counts intact", async () => {
    const invites = many(1, 250);
    const r = await readCoachRoster(pagedClient({ invites, legacy: [] }, { names: namesFor(invites), namesFailOn: 3 }), COACH);
    expect(r).toMatchObject({ ok: true, activeCount: 250, names: "unavailable" });
    if (r.ok) expect(r.entries.every((e) => !e.readyToSend && e.identity === "names_unavailable")).toBe(true);
  });
});

describe("readGolferNames", () => {
  it("skips blank names and keeps both the display and full name", async () => {
    const r = await readGolferNames(fakeClient({ users: { data: [{ id: G1, display_name: " ", full_name: "Full One" }, { id: G2, display_name: "", full_name: null }, { id: G7, display_name: "Seven", full_name: "Seven Full" }], error: null } }), [G1, G2, G7]);
    expect(r.ok && Array.from(r.names.entries())).toEqual([[G1, { display: null, full: "Full One" }], [G7, { display: "Seven", full: "Seven Full" }]]);
  });
  it("a zero or fractional chunk size never loops (re-check NOTE-D)", async () => {
    const client = fakeClient({ users: { data: [{ id: G1, display_name: "One", full_name: null }], error: null } });
    expect((await readGolferNames(client, [G1, G2], 0)).ok).toBe(true);
    expect(client.calls).toHaveLength(2);
  });
  it("no identifiers, no request", async () => {
    const client = fakeClient({});
    expect(await readGolferNames(client, [])).toEqual({ ok: true, names: new Map() });
    expect(client.calls).toHaveLength(0);
  });
  it("a failure is reported, not read as no names", async () => {
    expect(await readGolferNames(fakeClient({ users: "reject" }), [G8])).toEqual({ ok: false });
  });
});

describe("readCoachLessonPlans", () => {
  it("reads explicit columns for the verified coach (no embedded profile), newest first, then names", async () => {
    const client = fakeClient({
      lesson_plans: { data: [{ id: "l1", golfer_id: G1, title: "T", description: "D", goals: [], drills: [], due_date: null, status: "active" }], error: null },
      users: { data: [{ id: G1, display_name: "Golfer One" }], error: null },
    });
    const r = await readCoachLessonPlans(client, COACH);
    expect(r.ok).toBe(true);
    if (r.ok) expect([r.names.get(G1), r.namesRead]).toEqual(["Golfer One", true]);
    const lp = client.calls.find((c) => c.table === "lesson_plans")!;
    expect(lp.ops).toEqual([["select", COACH_LESSON_COLUMNS], ["eq", "coach_id", COACH], ["order", "created_at", { ascending: false }]]);
    expect(COACH_LESSON_COLUMNS).not.toMatch(/[!()]|users/);
  });
  it("a failed name lookup is reported as names not read", async () => {
    const r = await readCoachLessonPlans(fakeClient({ lesson_plans: { data: [{ id: "l1", golfer_id: G1, title: "T" }], error: null }, users: "reject" }), COACH);
    expect(r).toMatchObject({ ok: true, namesRead: false });
  });
  it("reports a failed read as unreadable", async () => {
    expect(await readCoachLessonPlans(fakeClient({ lesson_plans: { data: null, error: { code: "PGRST200" } } }), COACH)).toEqual({ ok: false });
    expect(await readCoachLessonPlans(fakeClient({ lesson_plans: "reject" }), COACH)).toEqual({ ok: false });
  });
});

describe("countActiveLessonPlans", () => {
  it("returns the count, or null when it could not be read", async () => {
    expect(await countActiveLessonPlans(fakeClient({ lesson_plans: { data: null, error: null, count: 3 } }), COACH)).toBe(3);
    expect(await countActiveLessonPlans(fakeClient({ lesson_plans: { data: null, error: { message: "x" }, count: null } }), COACH)).toBeNull();
  });
});
