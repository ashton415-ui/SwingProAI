// ============================================================================
// AG-WEB-READY-10-P7 — trusted search path for the analysis-jobs privileged path (DISPOSABLE LOCAL STACK ONLY)
// ============================================================================
//
// Checks the migration settings, routine privileges, preservation of existing definitions, and refusal on drift.

import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { outboundViolations } from "./ent1d-app-setup";
import { psql, psqlTry } from "./analysis-jobs-harness";
import {
  ENT1D_FUNCTIONS, M1_PIN, OWNER_FUNCTIONS, P7, P7_FUNCTIONS, TRUSTED, WORKER_FUNCTIONS, block, currentM1Postflight, expectedConfig,
  M1, M1_SWING_VIDEOS_OWNER_READS, CURRENT_SWING_VIDEOS_OWNER_READS,
} from "./analysis-jobs-search-path";

afterAll(() => {
  expect(outboundViolations, "no non-loopback request").toEqual([]);
});

// regprocedure prints the schema only for objects outside the search path: every catalog read pins it empty
const SIG = "pg_catalog.replace(pg_catalog.substr(p.oid::regprocedure::text, 8), ' ', '')";
function catalog<T>(sql: string): T[] {
  return JSON.parse(psql(`set search_path = ''; select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x)), '[]'::jsonb)::text from (${sql}) x;`)) as T[];
}
const configOf = (sig: string): string[] =>
  JSON.parse(psql(`set search_path = ''; select coalesce(pg_catalog.array_to_json(proconfig)::text, '[]') from pg_catalog.pg_proc
                     where oid = pg_catalog.to_regprocedure('public.${sig}');`)) as string[];
const revertAllSql = () => P7_FUNCTIONS.map((f) => `alter function public.${f} set search_path = '';`).join("\n");
/** Everything about the public functions except the search_path setting (P7 must leave it identical). */
const FINGERPRINT = `select 'FP:' || pg_catalog.md5(pg_catalog.string_agg(p.oid::text || ':' || pg_catalog.md5(p.prosrc) || ':' || p.proowner::text || ':'
                       || p.prosecdef::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.provolatile::text || ':' || p.prorettype::text || ':'
                       || pg_catalog.array_to_string(array(select c from pg_catalog.unnest(p.proconfig) c where c not like 'search\\_path=%' order by c), '|'),
                       ';' order by p.oid))
                     from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';`;

describe("P7 settings (catalog)", () => {
  it("every function analysis_jobs_owner owns carries exactly the trusted path and its M1 lock timeout; owner and security mode unchanged", () => {
    const owned = catalog<{ sig: string; definer: boolean; config: string[] }>(
      `select pg_catalog.regexp_replace(${SIG}, '^public\\.', '') as sig, p.prosecdef as definer, p.proconfig as config
         from pg_catalog.pg_proc p where p.proowner = 'analysis_jobs_owner'::regrole`);
    expect(owned.map((r) => r.sig).sort()).toEqual(Object.keys(OWNER_FUNCTIONS).sort());
    for (const r of owned) {
      expect(r.definer, r.sig).toBe(OWNER_FUNCTIONS[r.sig].definer);
      expect(r.config, r.sig).toEqual(expectedConfig(r.sig));
    }
    expect(owned.filter((r) => r.definer)).toHaveLength(14);
  });

  it("the two ENT-1D helpers that run in the owner's context are corrected; reconcile and the other swing_analysis triggers are untouched", () => {
    for (const f of ENT1D_FUNCTIONS) {
      expect(configOf(f), f).toEqual([TRUSTED]);
      expect(psql(`select p.proowner::regrole::text || ':' || p.prosecdef from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.${f}');`), f)
        .toBe("postgres:false");
    }
    expect(configOf("reconcile_analysis_job(uuid,text)")).toEqual([M1_PIN]);
    for (const f of ["apply_swing_analysis_equipment_snapshot()", "guard_swing_analysis_equipment_immutability()", "guard_swing_analysis_putting_score()"]) {
      expect(configOf(f), f).toEqual([M1_PIN]);
    }
  });

  it("the worker's routine privileges: exactly its nine functions as definer routines (built-in or application), each by a direct grant; PUBLIC-reachable application routines are invoker-only; no operator or cast runs a definer routine it can execute; no CREATE on any schema; the two roles keep only postgres's implicit ADMIN membership", () => {
    // AG-WEB-READY-10-P8: one check over the routines the worker can call by name — every schema it may use (USAGE), with
    // PUBLIC and inherited privileges counted (has_function_privilege) — separating built-in routines (pg_catalog,
    // information_schema and extension members) from application routines, plus the two paths that call a routine without
    // a name lookup (operators and casts). P7-POST-9 (schema public; skips any function PUBLIC can execute) and M1's
    // AJ-POST-26 (explicit ACL entries naming the worker) each cover a part of this. Not covered here: trigger and event
    // trigger functions (they fire without an EXECUTE check, as part of the statement that fires them) and the database
    // TEMP privilege, which every role holds through PUBLIC — that is why the definer routines carry a trusted search path.
    const callable = catalog<{ sig: string; schema: string; definer: boolean; builtin: boolean; direct: boolean; via_public: boolean }>(
      `select n.nspname || '.' || p.proname || '(' || pg_catalog.replace(pg_catalog.oidvectortypes(p.proargtypes), ' ', '') || ')' as sig,
              n.nspname::text as schema, p.prosecdef as definer,
              (n.nspname in ('pg_catalog', 'information_schema')
                or exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')) as builtin,
              exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                       where a.grantee = 'analysis_worker'::regrole and a.privilege_type = 'EXECUTE') as direct,
              exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                       where a.grantee = 0 and a.privilege_type = 'EXECUTE') as via_public
         from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where pg_catalog.has_schema_privilege('analysis_worker', n.oid, 'USAGE')
          and pg_catalog.has_function_privilege('analysis_worker', p.oid, 'EXECUTE')`);
    const app = callable.filter((r) => !r.builtin);
    expect(app.filter((r) => r.definer).map((r) => r.sig.replace(/^public\./, "")).sort(), "application SECURITY DEFINER routines the worker can call").toEqual([...WORKER_FUNCTIONS].sort());
    expect(app.filter((r) => r.direct).map((r) => r.sig.replace(/^public\./, "")).sort(), "application routines granted to the worker itself").toEqual([...WORKER_FUNCTIONS].sort());
    expect(app.filter((r) => !r.direct && !r.via_public), "reachable only through an inherited role").toEqual([]);
    expect(app.filter((r) => !r.direct && r.definer), "a definer routine reachable through PUBLIC").toEqual([]);
    expect(callable.filter((r) => r.builtin).length, "built-in routines are present and counted apart").toBeGreaterThan(0);
    expect(callable.filter((r) => r.builtin && r.definer).map((r) => r.sig), "built-in SECURITY DEFINER routines the worker can call").toEqual([]);
    expect(catalog<{ via: string; sig: string }>(
      `select 'operator ' || o.oid::regoperator::text as via, f.oid::regprocedure::text as sig
         from pg_catalog.pg_operator o join pg_catalog.pg_proc f on f.oid = o.oprcode
        where f.prosecdef and pg_catalog.has_function_privilege('analysis_worker', f.oid, 'EXECUTE')
       union all
       select 'cast ' || c.castsource::regtype::text || ' -> ' || c.casttarget::regtype::text, f.oid::regprocedure::text
         from pg_catalog.pg_cast c join pg_catalog.pg_proc f on f.oid = c.castfunc
        where f.prosecdef and pg_catalog.has_function_privilege('analysis_worker', f.oid, 'EXECUTE')`),
      "an operator or cast that runs a definer routine the worker can execute").toEqual([]);
    expect(catalog<{ schema: string }>(
      `select n.nspname::text as schema from pg_catalog.pg_namespace n where pg_catalog.has_schema_privilege('analysis_worker', n.oid, 'CREATE')`),
      "schemas the worker can create objects in").toEqual([]);
    expect(psql("select count(*) from pg_catalog.pg_auth_members where member = 'analysis_worker'::regrole;"), "the worker inherits from no role").toBe("0");
    const members = catalog<{ role: string; member: string; admin_option: boolean; inherit_option: boolean; set_option: boolean }>(
      `select r.rolname::text as role, m.rolname::text as member, a.admin_option, a.inherit_option, a.set_option
         from pg_catalog.pg_auth_members a join pg_catalog.pg_roles r on r.oid = a.roleid join pg_catalog.pg_roles m on m.oid = a.member
        where r.rolname in ('analysis_jobs_owner','analysis_worker') or m.rolname in ('analysis_jobs_owner','analysis_worker')
        order by 1`);
    expect(members).toEqual([
      { role: "analysis_jobs_owner", member: "postgres", admin_option: true, inherit_option: false, set_option: false },
      { role: "analysis_worker", member: "postgres", admin_option: true, inherit_option: false, set_option: false },
    ]);
  });
});

describe("M1's and P7's postflights on this stack", () => {
  it("M1's postflight, with only AJ-POST-4's pinned path switched to P7's, passes", () => {
    const r = psqlTry(`begin;\n${currentM1Postflight()}\nrollback;`, "postgres");
    expect(r.code, r.err).toBe(0);
  });

  it("the current-schema AJ-POST-24 accepts exactly the media binding's SELECT(storage_version) and fails closed on any other change to the owner role's swing_videos privileges", () => {
    const pf = currentM1Postflight();
    // the replayed postflight differs from M1's install-time bytes only in AJ-POST-4's three settings and this one set
    expect(M1.split(M1_SWING_VIDEOS_OWNER_READS).length - 1).toBe(1);
    expect(pf.split(CURRENT_SWING_VIDEOS_OWNER_READS).length - 1).toBe(1);
    expect(pf).not.toContain(M1_SWING_VIDEOS_OWNER_READS);
    expect(psql("select pg_catalog.has_column_privilege('analysis_jobs_owner', 'public.swing_videos', 'storage_version', 'SELECT');")).toBe("t");
    const clean = psqlTry(`begin;\n${pf}\nrollback;`, "postgres");
    expect(clean.code, clean.err).toBe(0);
    // Each change fails closed at the first M1 check that covers it: AJ-POST-16's spot checks refuse a table-level read and a
    // read of original_filename before AJ-POST-24's exact set is compared; every other change reaches AJ-POST-24.
    const POST_24 = "AJ-POST-24: analysis_jobs_owner holds";
    const POST_16 = "AJ-POST-16: analysis_jobs_owner does not hold exactly its column lists";
    const cases: [string, string, string][] = [
      ["the binding's read is missing", "revoke select (storage_version) on public.swing_videos from analysis_jobs_owner;", POST_24],
      ["the binding's read is grantable", "grant select (storage_version) on public.swing_videos to analysis_jobs_owner with grant option;", POST_24],
      ["a write on the bound column", "grant update (storage_version) on public.swing_videos to analysis_jobs_owner;", POST_24],
      ["a read of a column outside AJ-POST-16's list", "grant select (mime_type) on public.swing_videos to analysis_jobs_owner;", POST_24],
      ["a read of original_filename", "grant select (original_filename) on public.swing_videos to analysis_jobs_owner;", POST_16],
      ["a table-level read", "grant select on public.swing_videos to analysis_jobs_owner;", POST_16],
    ];
    for (const [label, tamper, code] of cases) {
      const r = psqlTry(`begin;\n${tamper}\n${pf}\nrollback;`);
      expect(r.code, label).not.toBe(0);
      expect(r.err, label).toContain(code);
      if (code === POST_24) expect(r.err, label).toContain("on public.swing_videos");
    }
    expect(psql("select pg_catalog.has_column_privilege('analysis_jobs_owner', 'public.swing_videos', 'original_filename', 'SELECT');")).toBe("f");
  });

  it("P7's postflight passes, and fails closed on a reverted helper, an extra worker grant, a kept SET membership or a reverted ENT-1D helper", () => {
    const pf = block(P7, "p7_postflight");
    const clean = psqlTry(`begin;\n${pf}\nrollback;`, "postgres");
    expect(clean.code, clean.err).toBe(0);
    const cases: [string, string][] = [
      ["alter function public.analysis_jobs_usage(uuid, boolean) set search_path = '';", "P7-POST-6"],
      ["grant execute on function public.admit_analysis_job(uuid, uuid, boolean, text, jsonb) to analysis_worker;", "P7-POST-9"],
      ["grant analysis_jobs_owner to postgres with set true, inherit false;", "P7-POST-10"],
      ["alter function public.ent1d_is_canonical_swing_video_key(text, uuid) set search_path = '';", "P7-POST-7"],
    ];
    for (const [tamper, code] of cases) {
      const r = psqlTry(`begin;\n${tamper}\n${pf}\nrollback;`);
      expect(r.code, tamper).not.toBe(0);
      expect(r.err, tamper).toContain(code);
    }
    expect(configOf("analysis_jobs_usage(uuid,boolean)")).toEqual([TRUSTED]);
    expect(psql("select count(*) from pg_catalog.pg_auth_members where roleid = 'analysis_jobs_owner'::regrole;")).toBe("1");
  });
});

describe("the migration itself (always rolled back)", () => {
  it("applies over M1's settings as postgres, reaches exactly the corrected state and changes nothing else", () => {
    const before = psql(FINGERPRINT);
    const r = psqlTry(`begin;\n${revertAllSql()}\nset local session authorization postgres;\n${P7}\n
      select 'WHO:' || session_user || '/' || current_user;
      select 'CFG:' || coalesce(pg_catalog.array_to_json(proconfig)::text, '[]') from pg_catalog.pg_proc where oid = 'public.mark_job_dispatched(uuid,uuid,text)'::regprocedure;
      ${FINGERPRINT}
      rollback;`);
    expect(r.code, r.err).toBe(0);
    const lines = r.out.split(/\r?\n/);
    expect(lines).toContain("WHO:postgres/postgres");
    expect(lines).toContain(`CFG:${JSON.stringify([TRUSTED, "lock_timeout=2s"])}`);
    expect(before.startsWith("FP:")).toBe(true);
    expect(lines).toContain(before);
    expect(configOf("mark_job_dispatched(uuid,uuid,text)")).toEqual([TRUSTED, "lock_timeout=2s"]);
  });

  it("refuses a second run, a run outside one transaction, another identity, and an identity without ADMIN OPTION on the owner role", () => {
    const twice = psqlTry(`begin;\n${P7}\nrollback;`, "postgres");
    expect(twice.code).not.toBe(0);
    expect(twice.err).toContain("P7-PRE-4");
    const noTransaction = psqlTry(P7, "postgres");
    expect(noTransaction.code).not.toBe(0);
    expect(noTransaction.err).toContain("P7-LOCK-TIMEOUT");
    const otherIdentity = psqlTry(`begin;\n${P7}\nrollback;`);
    expect(otherIdentity.code).not.toBe(0);
    expect(otherIdentity.err).toContain("P7-PRE-1");
    const noAdmin = psqlTry(`begin;\n${revertAllSql()}\nrevoke admin option for analysis_jobs_owner from postgres;\nset local session authorization postgres;\n${P7}\nrollback;`);
    expect(noAdmin.code).not.toBe(0);
    expect(noAdmin.err).toContain("P7-PRE-5");
    // nothing above persisted
    expect(configOf("acquire_analysis_job(text,text)")).toEqual([TRUSTED, "lock_timeout=5s"]);
    expect(psql("select admin_option::text from pg_catalog.pg_auth_members where roleid = 'analysis_jobs_owner'::regrole and member = 'postgres'::regrole;")).toBe("true");
  });
});
