// ============================================================================
// AG-WEB-READY-10-P13-A1 — the coach roster read across page boundaries (DISPOSABLE LOCAL STACK ONLY)
// ============================================================================
//
// lib/coach-roster.ts readCoachRoster against the real local PostgREST, with the signed-in coach's own session client (row-level
// security applies) and a small page size (3) so the boundary is exercised with a handful of rows:
//   - just below (2), at (3) and above (4) one page of accepted invites, and a golfer present in both stores while the legacy
//     roster itself crosses a page boundary (4 active + 1 pending = 5 rows): every golfer counted once, every eligible golfer
//     offered, each store read in the fewest pages (the exact count from the first page ends the read);
//   - the real server honours the continuation and the exact count with a limit (the paging assumptions);
//   - another coach's id returns nothing (RLS), so the explicit coach filter cannot widen a roster.
// The production page size (1,000, PostgREST's max_rows) is exercised at 999 / 1,000 / 1,001 by the run's browser driver.
// Synthetic accounts only; every fixture is removed afterwards.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { admin, cleanupFixtures, createGolfer, type Golfer } from "./ent1d-fixtures";
import { outboundViolations } from "./ent1d-app-setup";
import { sessionClient } from "./signup-coach-link-search-path";
import { readCoachRoster, readGolferNames, type RosterReadClient } from "@/lib/coach-roster";

const P = 3;
let k2: Golfer, k3: Golfer, k4: Golfer;
const golfers: Golfer[] = [];

async function makeCoach(): Promise<Golfer> {
  const c = await createGolfer("none");
  const { error } = await admin.from("users").update({ role: "coach" }).eq("id", c.id); // the server-only role write
  if (error) throw new Error(error.message);
  return c;
}
/** the coach's own session client, recording which table each request reads */
function recorded(coach: Golfer): { client: RosterReadClient; reads: string[] } {
  const real = sessionClient(coach.accessToken);
  const reads: string[] = [];
  return { reads, client: { from: (t: string) => { reads.push(t); return real.from(t); } } };
}
const sortedIds = (n: number) => golfers.slice(0, n).map((g) => g.id).sort();

beforeAll(async () => {
  k2 = await makeCoach();
  k3 = await makeCoach();
  k4 = await makeCoach();
  for (let i = 0; i < 5; i++) {
    const g = await createGolfer("none");
    const { error } = await admin.from("users").update({ display_name: `Paging Golfer ${i + 1}`, full_name: `Paging Golfer ${i + 1}` }).eq("id", g.id);
    if (error) throw new Error(error.message);
    golfers.push(g);
  }
  // fixtures through the service role (as the P13 suite seeds compatibility rows): accepted invites and legacy roster entries
  const csr = [
    ...golfers.slice(0, 2).map((g) => ({ coach_id: k2.id, student_id: g.id, status: "active" })),
    ...golfers.slice(0, 3).map((g) => ({ coach_id: k3.id, student_id: g.id, status: "active" })),
    ...golfers.slice(0, 4).map((g) => ({ coach_id: k4.id, student_id: g.id, status: "active" })),
  ];
  const a = await admin.from("coach_student_relationships").insert(csr);
  if (a.error) throw new Error(a.error.message);
  const cgr = [
    ...golfers.slice(0, 4).map((g) => ({ coach_id: k4.id, golfer_id: g.id, status: "active" })),
    { coach_id: k4.id, golfer_id: golfers[4].id, status: "pending" },
  ];
  const b = await admin.from("coach_golfer_relationships").insert(cgr);
  if (b.error) throw new Error(b.error.message);
}, 120_000);

afterAll(async () => {
  expect(await cleanupFixtures(), "fixture cleanup").toEqual([]);
  expect(outboundViolations, "no non-loopback request").toEqual([]);
});

describe("P13-A1 roster paging against the real local PostgREST (page size 3)", () => {
  it("the server honours an exact count with a limit, and the continuation after the last golfer", async () => {
    const c = sessionClient(k4.accessToken);
    const first = await c.from("coach_student_relationships").select("student_id, status", { count: "exact" }).eq("coach_id", k4.id).order("student_id", { ascending: true }).limit(P);
    expect(first.error).toBeNull();
    expect([first.count, first.data?.length]).toEqual([4, 3]);
    const last = (first.data as { student_id: string }[])[2].student_id;
    const next = await c.from("coach_student_relationships").select("student_id, status").eq("coach_id", k4.id).gt("student_id", last).order("student_id", { ascending: true }).limit(P);
    expect((next.data as { student_id: string }[]).map((r) => r.student_id)).toEqual([sortedIds(4)[3]]);
  });
  it.each([
    ["just below a page", () => k2, 2, 1],
    ["exactly one page", () => k3, 3, 1],
    ["one above a page", () => k4, 4, 2],
  ] as [string, () => Golfer, number, number][])("%s: every accepted invite counted and offered by name, in the fewest pages", async (_l, coach, n, pages) => {
    const { client, reads } = recorded(coach());
    const r = await readCoachRoster(client, coach().id, { pageSize: P });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.activeCount).toBe(n);
    expect(r.names).toBe("read");
    expect(r.entries.filter((e) => e.readyToSend).map((e) => e.golferId).sort()).toEqual(sortedIds(n));
    expect(r.entries.filter((e) => e.readyToSend).every((e) => /^Paging Golfer \d$/.test(e.name ?? ""))).toBe(true);
    expect(reads.filter((t) => t === "coach_student_relationships")).toHaveLength(pages);
  });
  it("a golfer in both stores is counted once while the legacy roster crosses a page boundary; pending stays pending", async () => {
    const { client, reads } = recorded(k4);
    const r = await readCoachRoster(client, k4.id, { pageSize: P });
    expect(r).toMatchObject({ ok: true, activeCount: 4, pendingCount: 1 });
    if (!r.ok) return;
    expect(r.entries).toHaveLength(5);
    expect(r.entries.filter((e) => e.invite === "active" && e.legacy === "active")).toHaveLength(4);
    expect(r.entries.find((e) => e.golferId === golfers[4].id)).toMatchObject({ pending: true, canSendLesson: false, readyToSend: false });
    expect(reads.filter((t) => t === "coach_golfer_relationships")).toHaveLength(2);
  });
  it("the production page size reads the same roster in one page per store", async () => {
    const { client, reads } = recorded(k4);
    const r = await readCoachRoster(client, k4.id);
    expect(r).toMatchObject({ ok: true, activeCount: 4, pendingCount: 1 });
    expect(reads.filter((t) => t !== "users")).toEqual(["coach_student_relationships", "coach_golfer_relationships"]);
  });
  it("another coach's id returns nothing (row-level security), never that coach's roster", async () => {
    const { client } = recorded(k2);
    expect(await readCoachRoster(client, k4.id, { pageSize: P })).toEqual({ ok: true, entries: [], activeCount: 0, pendingCount: 0, names: "read" });
  });
  it("names are readable only for the coach's own golfers with an active accepted invite (positive control included)", async () => {
    // golfers[3] is accepted by k4 only; golfers[4] is only pending on k4's legacy roster
    const otherCoachs = await readGolferNames(recorded(k2).client, [golfers[3].id]);
    const pendingOnly = await readGolferNames(recorded(k4).client, [golfers[4].id]);
    const own = await readGolferNames(recorded(k4).client, [golfers[0].id, golfers[3].id]);
    expect(otherCoachs.ok && otherCoachs.names.size).toBe(0);
    expect(pendingOnly.ok && pendingOnly.names.size).toBe(0);
    expect(own.ok && Array.from(own.names.keys()).sort()).toEqual([golfers[0].id, golfers[3].id].sort());
  });
});
