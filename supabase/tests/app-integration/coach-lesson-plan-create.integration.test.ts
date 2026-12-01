// ============================================================================
// AG-WEB-READY-10-P13 — public.create_coach_lesson_plan (DISPOSABLE LOCAL STACK ONLY)
// ============================================================================
//
// 20261201120000_coach_lesson_plan_create.sql against the real local database:
//   - execution: authenticated only (anon and service_role refused), the hardened settings, SEC-COACH1's direct-write
//     closure unchanged, a GET to the RPC writes nothing;
//   - the ordinary save by a signed-in coach for a golfer who accepted the coach's invite, one lesson per draft id;
//   - eligibility (owner decision 1): a legacy-only roster entry, a pending, inactive or removed invite, the reverse
//     direction, another coach reusing a lesson id, self, an admin, and the validation limits all save nothing;
//   - direct sessions: two concurrent saves of one draft give one row; a deactivation waits for an in-flight save and a
//     save after it commits is refused; a session's pg_temp types are never used by the function (with a positive control);
//   - the migration's postflight (clean and on drift, rolled back) and its refusals.
// Synthetic accounts only; every fixture is removed afterwards.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { admin, cleanupFixtures, createGolfer, type Golfer } from "./ent1d-fixtures";
import { outboundViolations } from "./ent1d-app-setup";
import { psql, psqlAsync, psqlTry } from "./analysis-jobs-harness";
import { block } from "./analysis-jobs-search-path";
import { TRUSTED, anonClient, sessionClient } from "./signup-coach-link-search-path";

const P13 = readFileSync(path.resolve(__dirname, "../../migrations/20261201120000_coach_lesson_plan_create.sql"), "utf8");
const FN = "public.create_coach_lesson_plan(uuid,uuid,text,text)";

type Answer = { outcome?: string; lesson_id?: string };
let coachA: Golfer, coachB: Golfer, golfer: Golfer, legacyOnly: Golfer, pending: Golfer, inactive: Golfer, removed: Golfer, adminUser: Golfer;

async function makeCoach(): Promise<Golfer> {
  const c = await createGolfer("none");
  const { error } = await admin.from("users").update({ role: "coach" }).eq("id", c.id); // the server-only role write
  if (error) throw new Error(error.message);
  return c;
}
async function codeOf(id: string): Promise<string> {
  const { data, error } = await admin.from("users").select("coach_invite_code").eq("id", id).single();
  if (error) throw new Error(error.message);
  return (data as { coach_invite_code: string }).coach_invite_code;
}
/** the golfer accepts the coach's invite through the shipped RPC (the only writer of an accepted invite) */
async function accept(student: Golfer, coach: Golfer): Promise<void> {
  const { data, error } = await sessionClient(student.accessToken).rpc("link_student_to_coach", { invite_code: await codeOf(coach.id) });
  if (error || (data as { success?: boolean }).success !== true) throw new Error(`link failed: ${error?.message ?? JSON.stringify(data)}`);
}
async function save(who: Golfer, args: Record<string, unknown>): Promise<{ data: Answer | null; error: { code?: string } | null }> {
  const r = await sessionClient(who.accessToken).rpc("create_coach_lesson_plan", args);
  return { data: r.data as Answer | null, error: r.error as { code?: string } | null };
}
const draft = (golferId: string, over: Record<string, unknown> = {}) => ({ p_lesson_id: randomUUID(), p_golfer_id: golferId, p_title: "Tempo ladder", p_instructions: "Ten swings at 3:1.\nThen ten at full speed.", ...over });
const lessonsOf = (coachId: string) => Number(psql(`select count(*) from public.lesson_plans where coach_id = '${coachId}';`));
const rowJson = (id: string) => psql(`select coalesce((select to_jsonb(l)::text from public.lesson_plans l where l.id = '${id}'), 'none');`);
const asAuthenticated = (sub: string, call: string) => `begin;
  select pg_catalog.set_config('request.jwt.claims', '{"sub":"${sub}","role":"authenticated"}', true);
  set local role authenticated;
  ${call}
  commit;`;

beforeAll(async () => {
  coachA = await makeCoach();
  coachB = await makeCoach();
  golfer = await createGolfer("none");
  legacyOnly = await createGolfer("none");
  pending = await createGolfer("none");
  inactive = await createGolfer("none");
  removed = await createGolfer("none");
  adminUser = await createGolfer("none");
  {
    const { error } = await admin.from("users").update({ role: "admin" }).eq("id", adminUser.id);
    if (error) throw new Error(error.message);
  }
  await accept(golfer, coachA);
  // compatibility fixtures (service role): a legacy-only roster entry and invite rows in each non-active status
  const legacy = await admin.from("coach_golfer_relationships").insert({ coach_id: coachA.id, golfer_id: legacyOnly.id, status: "active" });
  if (legacy.error) throw new Error(legacy.error.message);
  const rows = await admin.from("coach_student_relationships").insert([
    { coach_id: coachA.id, student_id: pending.id, status: "pending" },
    { coach_id: coachA.id, student_id: inactive.id, status: "inactive" },
    { coach_id: coachA.id, student_id: removed.id, status: "removed" },
    { coach_id: adminUser.id, student_id: golfer.id, status: "active" },
  ]);
  if (rows.error) throw new Error(rows.error.message);
});
afterAll(async () => {
  expect(await cleanupFixtures(), "fixture cleanup").toEqual([]);
  expect(outboundViolations, "no non-loopback request").toEqual([]);
});

describe("P13 execution and settings", () => {
  it("is SECURITY DEFINER, owned by postgres, with exactly the trusted search path, executable by authenticated and the owner only", () => {
    expect(psql(`select p.proowner::regrole::text || ':' || p.prosecdef || ':' || p.provolatile::text from pg_catalog.pg_proc p where p.oid = '${FN}'::regprocedure;`)).toBe("postgres:true:v");
    expect(JSON.parse(psql(`select pg_catalog.array_to_json(proconfig)::text from pg_catalog.pg_proc where oid = '${FN}'::regprocedure;`))).toEqual([TRUSTED]);
    expect(psql(`select string_agg(a.grantee::regrole::text, ',' order by a.grantee::regrole::text) from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a where p.oid = '${FN}'::regprocedure and a.privilege_type = 'EXECUTE';`)).toBe("authenticated,postgres");
    for (const role of ["anon", "service_role", "authenticator"]) expect(psql(`select has_function_privilege('${role}', '${FN}', 'EXECUTE');`), role).toBe("f");
  });
  it("refuses anon and service_role through PostgREST, and a GET of the RPC writes nothing", async () => {
    const before = lessonsOf(coachA.id);
    const anon = await anonClient().rpc("create_coach_lesson_plan", draft(golfer.id));
    expect(anon.error?.code).toBe("42501");
    const service = await admin.rpc("create_coach_lesson_plan", draft(golfer.id));
    expect(service.error?.code).toBe("42501");
    const d = draft(golfer.id);
    const q = new URLSearchParams(Object.entries(d).map(([k, v]) => [k, String(v)]));
    const get = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/create_coach_lesson_plan?${q}`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${coachA.accessToken}` },
    });
    expect(get.ok).toBe(false);
    expect(lessonsOf(coachA.id)).toBe(before);
  });
  it("keeps SEC-COACH1's closure: signed-in coaches and golfers still cannot write the lesson or relationship tables directly", async () => {
    for (const [who, table, row] of [
      [coachA, "lesson_plans", { coach_id: coachA.id, golfer_id: golfer.id, title: "direct" }],
      [golfer, "lesson_plans", { coach_id: coachA.id, golfer_id: golfer.id, title: "direct" }],
      [coachA, "coach_student_relationships", { coach_id: coachA.id, student_id: legacyOnly.id, status: "active" }],
      [coachA, "coach_golfer_relationships", { coach_id: coachA.id, golfer_id: pending.id, status: "active" }],
    ] as [Golfer, string, Record<string, unknown>][]) {
      const r = await sessionClient(who.accessToken).from(table).insert(row);
      expect(r.error?.code, table).toBe("42501");
    }
  });
});

describe("the ordinary save: one lesson per draft for an accepted invite", () => {
  it("saves exactly what the coach wrote, for the coach from the session, and a repeat of the same draft saves nothing more", async () => {
    const d = draft(golfer.id, { p_title: "  Tempo ladder \n", p_instructions: "\n Ten swings at 3:1.\nThen ten at full speed.  " });
    const first = await save(coachA, d);
    expect(first.error).toBeNull();
    expect(first.data).toEqual({ outcome: "created", lesson_id: d.p_lesson_id });
    const row = JSON.parse(rowJson(d.p_lesson_id as string));
    expect(row).toMatchObject({ coach_id: coachA.id, golfer_id: golfer.id, title: "Tempo ladder", description: "Ten swings at 3:1.\nThen ten at full speed.", status: "active", goals: [], drills: [] });
    expect((await save(coachA, d)).data).toEqual({ outcome: "already_saved", lesson_id: d.p_lesson_id });
    const changed = await save(coachA, { ...d, p_instructions: "Something else" });
    expect(changed.data).toEqual({ outcome: "conflict" });
    expect(JSON.parse(rowJson(d.p_lesson_id as string))).toEqual(row);
    expect(Number(psql(`select count(*) from public.lesson_plans where id = '${d.p_lesson_id}';`))).toBe(1);
  });
  it("the golfer reads it under the existing policy; another golfer does not", async () => {
    const d = draft(golfer.id, { p_title: "Read check" });
    expect((await save(coachA, d)).data?.outcome).toBe("created");
    const own = await sessionClient(golfer.accessToken).from("lesson_plans").select("id, title").eq("id", d.p_lesson_id);
    expect(own.data).toEqual([{ id: d.p_lesson_id, title: "Read check" }]);
    const other = await sessionClient(legacyOnly.accessToken).from("lesson_plans").select("id").eq("id", d.p_lesson_id);
    expect(other.data).toEqual([]);
  });
});

describe("eligibility: only an ACTIVE accepted invite (owner decision 1)", () => {
  it.each([
    ["a legacy-only active roster entry", () => legacyOnly],
    ["a pending invite row", () => pending],
    ["an inactive invite row", () => inactive],
    ["a removed invite row", () => removed],
  ])("%s -> not_connected, nothing saved", async (_l, who) => {
    const before = lessonsOf(coachA.id);
    expect((await save(coachA, draft(who().id))).data).toEqual({ outcome: "not_connected" });
    expect(lessonsOf(coachA.id)).toBe(before);
  });
  it("the reverse direction is not a connection: a student cannot send to their coach", async () => {
    await accept(coachB, coachA); // coach B is now coach A's student (the invite function accepts any signed-in account)
    expect((await save(coachB, draft(coachA.id))).data).toEqual({ outcome: "not_connected" });
    expect((await save(golfer, draft(coachA.id))).data).toEqual({ outcome: "not_coach" });
    expect(lessonsOf(coachB.id)).toBe(0);
  });
  it("another coach reusing a lesson id learns nothing while unconnected, gets conflict once connected, and never changes the row", async () => {
    const d = draft(golfer.id, { p_title: "Coach A only" });
    expect((await save(coachA, d)).data?.outcome).toBe("created");
    const original = rowJson(d.p_lesson_id as string);
    expect((await save(coachB, d)).data).toEqual({ outcome: "not_connected" }); // same content, unconnected
    expect((await save(coachB, { ...d, p_title: "Hijack" })).data).toEqual({ outcome: "not_connected" });
    await accept(golfer, coachB);
    expect((await save(coachB, d)).data).toEqual({ outcome: "conflict" });
    expect((await save(coachB, { ...d, p_title: "Hijack" })).data).toEqual({ outcome: "conflict" });
    expect(rowJson(d.p_lesson_id as string)).toBe(original);
    expect(lessonsOf(coachB.id)).toBe(0);
  });
  it("refuses self, an admin, missing arguments and every validation limit, saving nothing", async () => {
    const before = Number(psql("select count(*) from public.lesson_plans;"));
    const cases: [Golfer, Record<string, unknown>, string][] = [
      [coachA, draft(coachA.id), "invalid_request"],
      [adminUser, draft(golfer.id), "not_coach"],
      [coachA, draft(golfer.id, { p_lesson_id: null }), "invalid_request"],
      [coachA, draft(golfer.id, { p_golfer_id: null }), "invalid_request"],
      [coachA, draft(golfer.id, { p_title: null }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: " \t\n" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "x".repeat(121) }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "Two\nlines" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "Bell\u0007" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "Zero\u200bwidth" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "Re\u202eversed" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_title: "\ufeffBOM" }), "invalid_title"],
      [coachA, draft(golfer.id, { p_instructions: null }), "invalid_instructions"],
      [coachA, draft(golfer.id, { p_instructions: "\n \n" }), "invalid_instructions"],
      [coachA, draft(golfer.id, { p_instructions: "y".repeat(4001) }), "invalid_instructions"],
      [coachA, draft(golfer.id, { p_instructions: "Swing \u2067slowly\u2069" }), "invalid_instructions"],
    ];
    for (const [who, args, outcome] of cases) expect((await save(who, args)).data, JSON.stringify(args).slice(0, 80)).toEqual({ outcome });
    expect(Number(psql("select count(*) from public.lesson_plans;"))).toBe(before);
    // the limits are inclusive, and emoji joiners stay allowed
    expect((await save(coachA, draft(golfer.id, { p_title: "⛳".repeat(120), p_instructions: "y".repeat(4000) }))).data?.outcome).toBe("created");
    expect((await save(coachA, draft(golfer.id, { p_title: "Family 👨\u200d👩\u200d👧 drill" }))).data?.outcome).toBe("created");
  });
});

describe("direct sessions: concurrency and type capture", () => {
  it("two concurrent saves of one draft give exactly one row", async () => {
    const id = randomUUID();
    const call = `select 'A=' || (public.create_coach_lesson_plan('${id}', '${golfer.id}', 'Concurrent', 'Same draft twice'))::text; select pg_sleep(1);`;
    const [one, two] = await Promise.all([psqlAsync(asAuthenticated(coachA.id, call)), psqlAsync(asAuthenticated(coachA.id, call))]);
    expect(one.code, one.err).toBe(0);
    expect(two.code, two.err).toBe(0);
    const outcomes = [one.out, two.out].map((o) => (/"outcome": "([a-z_]+)"/.exec(o) ?? [])[1]).sort();
    expect(outcomes).toEqual(["already_saved", "created"]);
    expect(Number(psql(`select count(*) from public.lesson_plans where id = '${id}';`))).toBe(1);
  });
  it("a removal waits for an in-flight save; a save after the removal commits is refused", async () => {
    const extra = await createGolfer("none");
    await accept(extra, coachA);
    const id = randomUUID();
    const inFlight = psqlAsync(asAuthenticated(coachA.id, `select 'S=' || (public.create_coach_lesson_plan('${id}', '${extra.id}', 'In flight', 'Held open'))::text; select pg_sleep(3);`));
    await new Promise((r) => setTimeout(r, 1000));
    const t0 = Date.now();
    const removal = psqlTry(`set lock_timeout = '20s'; update public.coach_student_relationships set status = 'removed' where coach_id = '${coachA.id}' and student_id = '${extra.id}';`);
    const waited = Date.now() - t0;
    const saved = await inFlight;
    expect(removal.code, removal.err).toBe(0);
    expect(saved.out).toContain('"outcome": "created"');
    expect(waited).toBeGreaterThanOrEqual(1500);
    expect(Number(psql(`select count(*) from public.lesson_plans where id = '${id}';`))).toBe(1);
    expect((await save(coachA, draft(extra.id))).data).toEqual({ outcome: "not_connected" });
  });
  it("never resolves a type through the session's pg_temp (positive control: a search_path='' function is captured)", () => {
    const probe = (call: string) => psqlTry(`begin;
      create function pg_temp.p13_mark(t pg_catalog.text) returns boolean language plpgsql as $f$ begin perform pg_catalog.set_config('p13.captured', 'yes:' || current_user, true); return true; end $f$;
      create domain pg_temp.uuid as pg_catalog.uuid check (pg_temp.p13_mark(value::pg_catalog.text));
      create domain pg_temp.text as pg_catalog.text check (pg_temp.p13_mark(value));
      create function pg_temp.p13_control() returns pg_catalog.text language plpgsql set search_path = '' as $f$ declare v uuid := '00000000-0000-4000-8000-000000000000'; begin return 'ran'; end $f$;
      select pg_catalog.set_config('request.jwt.claims', '{"sub":"${coachA.id}","role":"authenticated"}', true);
      set local role authenticated;
      select ${call};
      reset role;
      select 'captured=' || coalesce(nullif(pg_catalog.current_setting('p13.captured', true), ''), 'no');
      rollback;`, "postgres");
    const control = probe("pg_temp.p13_control()");
    expect(control.out).toContain("captured=yes:authenticated");
    const real = probe(`public.create_coach_lesson_plan(pg_catalog.uuid '${randomUUID()}', pg_catalog.uuid '${golfer.id}', pg_catalog.text 'Probe', pg_catalog.text 'Probe body')::pg_catalog.text`);
    expect(real.code, real.err).toBe(0);
    expect(real.out).toContain('"outcome": "created"');
    expect(real.out).toContain("captured=no");
  });
});

describe("the migration (always rolled back)", () => {
  const at = P13.indexOf("do $p13_postflight$");
  const head = P13.slice(0, at);
  const post = block(P13, "p13_postflight");
  const rerun = (tamper: string) => psqlTry(`begin;\ndrop function ${FN};\n${head}\n${tamper}\n${post}\nrollback;`, "postgres");
  it("applies as postgres and passes its postflight, which fails closed on drift", () => {
    const clean = rerun("");
    expect(clean.code, clean.err).toBe(0);
    const cases: [string, string][] = [
      [`alter function ${FN} set search_path = public;`, "P13-POST-4"],
      [`grant execute on function ${FN} to anon;`, "P13-POST-6"],
      [`grant execute on function ${FN} to public;`, "P13-POST-6"],
      [`grant execute on function ${FN} to service_role;`, "P13-POST-6"],
      ["grant insert on table public.lesson_plans to authenticated;", "P13-POST-8"],
      ["grant update (title) on table public.lesson_plans to authenticated;", "P13-POST-8"],
      ["create policy p13_tamper on public.lesson_plans for select using (true);", "P13-POST-9"],
    ];
    for (const [tamper, code] of cases) {
      const r = rerun(tamper);
      expect(r.code, tamper).not.toBe(0);
      expect(r.err, tamper).toContain(code);
    }
    expect(psql(`select count(*) from pg_catalog.pg_proc where oid = '${FN}'::regprocedure;`)).toBe("1");
  });
  it("refuses a second run and a run outside one transaction", () => {
    const again = psqlTry(`begin;\n${P13}\nrollback;`, "postgres");
    expect(again.code).not.toBe(0);
    expect(again.err).toContain("P13-PRE-2");
    const loose = psqlTry(P13, "postgres");
    expect(loose.code).not.toBe(0);
    expect(loose.err).toMatch(/P13-LOCK-TIMEOUT|P13-TXN/);
  });
});
