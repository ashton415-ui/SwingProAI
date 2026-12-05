// ============================================================================
// AG-WEB-READY-10-P8 — signup and coach-link functions with a trusted search path (DISPOSABLE LOCAL STACK ONLY)
// ============================================================================
//
// 20261130120000_signup_coach_link_search_path.sql against the real local database:
//   - the corrected settings and everything they must not change (owners, security modes, EXECUTE grants, trigger
//     bindings, profile defaults; auth.uid() untouched), P8's own postflight clean and on drift, and the migration's
//     refusals;
//   - the behaviour it must preserve, through the supported paths: a signup through local Auth (the auth.users
//     trigger creates the profile), a coach invite code assigned by the role trigger, and the coach-link RPC exactly as
//     the shipped caller uses it (swingmaster-web/app/actions/coach.ts: normalise, 6 characters, signed-in session, rpc):
//     a valid code, the same code again, a lower-case/padded code, a well-formed unused code, a short code (the server
//     action's own refusal, before the database; the shipped form never submits fewer than 6 characters), the coach's own
//     code, reactivation of an inactive link, a stale code kept by a former coach, no user, and anon (PostgREST and a
//     direct SQL session).
// Synthetic accounts exercise the supported signup and coach-link flows.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { randomUUID } from "node:crypto";
import { admin, cleanupFixtures, createGolfer, type Golfer } from "./ent1d-fixtures";
import { outboundViolations } from "./ent1d-app-setup";
import { lit, psql, psqlTry } from "./analysis-jobs-harness";
import { block } from "./analysis-jobs-search-path";
import {
  FORM_ANSWERS, INVITE_ALPHABET, INVITE_LENGTH, LINK_ANSWERS, P8, P8_FUNCTIONS, TRUSTED, anonClient, linkLikeLegacyAction, sessionClient, wellFormedCode,
} from "./signup-coach-link-search-path";

let golfer: Golfer;
let coach: Golfer;
let coach2: Golfer;
let coachCode = "";
let coach2Code = "";

async function codeOf(id: string): Promise<string> {
  const { data, error } = await admin.from("users").select("coach_invite_code").eq("id", id).single();
  if (error) throw new Error(error.message);
  return (data as { coach_invite_code: string | null }).coach_invite_code ?? "";
}
async function makeCoach(): Promise<Golfer> {
  const c = await createGolfer("none");
  const { error } = await admin.from("users").update({ role: "coach" }).eq("id", c.id); // the server-only role write (service_role)
  if (error) throw new Error(error.message);
  return c;
}
async function links(): Promise<{ coach_id: string; student_id: string; status: string }[]> {
  const ids = [golfer.id, coach.id, coach2.id];
  const { data, error } = await admin.from("coach_student_relationships").select("coach_id, student_id, status").in("student_id", ids).order("coach_id");
  if (error) throw new Error(error.message);
  return data as { coach_id: string; student_id: string; status: string }[];
}
const configOf = (sig: string): string[] =>
  JSON.parse(psql(`set search_path = ''; select coalesce(pg_catalog.array_to_json(proconfig)::text, '[]') from pg_catalog.pg_proc
                     where oid = pg_catalog.to_regprocedure('${sig}');`)) as string[];
const revertSql = () =>
  Object.entries(P8_FUNCTIONS).map(([sig, f]) => `alter function public.${sig} set search_path = ${f.installed === "search_path=public" ? "public" : "''"};`).join("\n");

beforeAll(async () => {
  golfer = await createGolfer("none");
  coach = await makeCoach();
  coach2 = await makeCoach();
  coachCode = await codeOf(coach.id);
  coach2Code = await codeOf(coach2.id);
});
afterAll(async () => {
  expect(await cleanupFixtures(), "fixture cleanup").toEqual([]);
  expect(outboundViolations, "no non-loopback request").toEqual([]);
});

describe("P8 settings (catalog)", () => {
  it("the four functions carry exactly the trusted path; owner postgres and their security modes are unchanged", () => {
    for (const [sig, f] of Object.entries(P8_FUNCTIONS)) {
      expect(configOf(`public.${sig}`), sig).toEqual([TRUSTED]);
      expect(psql(`select p.proowner::regrole::text || ':' || p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.${sig}'::regprocedure;`), sig)
        .toBe(`postgres:${f.definer}`);
    }
    // auth.uid() is Supabase-managed and untouched: no own setting, so it inherits the calling function's (now trusted) path
    expect(configOf("auth.uid()")).toEqual([]);
  });

  it("anon cannot execute the coach-link RPC by any route (direct, PUBLIC, inherited); the existing grants are kept", () => {
    const can = (role: string, sig: string) => psql(`select pg_catalog.has_function_privilege('${role}', 'public.${sig}', 'EXECUTE');`) === "t";
    const publicCan = (sig: string) => psql(`select exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                                                where p.oid = 'public.${sig}'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE');`) === "t";
    expect(can("anon", "link_student_to_coach(text)")).toBe(false);
    expect(publicCan("link_student_to_coach(text)")).toBe(false);
    expect(psql("select count(*) from pg_catalog.pg_auth_members where member = 'anon'::regrole;")).toBe("0");
    expect(can("authenticated", "link_student_to_coach(text)")).toBe(true);
    expect(can("service_role", "link_student_to_coach(text)")).toBe(true);
    // the signup trigger function keeps its PUBLIC revoke; the two invite-code helpers keep their default PUBLIC grant
    expect(publicCan("handle_new_user()")).toBe(false);
    expect(publicCan("auto_assign_coach_invite_code()")).toBe(true);
    expect(publicCan("generate_coach_invite_code()")).toBe(true);
  });

  it("both trigger bindings and the profile defaults are intact", () => {
    expect(psql(`select pg_catalog.pg_get_triggerdef(t.oid) from pg_catalog.pg_trigger t where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created' and t.tgenabled = 'O';`))
      .toBe("CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()");
    expect(psql(`select pg_catalog.pg_get_triggerdef(t.oid) from pg_catalog.pg_trigger t where t.tgrelid = 'public.users'::regclass and t.tgname = 'trg_auto_assign_coach_invite_code' and t.tgenabled = 'O';`))
      .toBe("CREATE TRIGGER trg_auto_assign_coach_invite_code BEFORE INSERT OR UPDATE OF role ON public.users FOR EACH ROW EXECUTE FUNCTION auto_assign_coach_invite_code()");
    expect(psql(`select pg_catalog.string_agg(a.attname || '=' || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '-'), ';' order by a.attname)
                   from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
                  where a.attrelid = 'public.users'::regclass and a.attname in ('role','subscription_tier','subscription_status');`))
      .toBe("role='golfer'::text;subscription_status='none'::text;subscription_tier='none'::text");
  });
});

describe("P8's postflight and the migration itself (always rolled back)", () => {
  it("the postflight passes, and fails closed on a reverted path, an anon, PUBLIC or inherited grant, a lost authenticated grant, a PUBLIC grant on the signup trigger function, a disabled signup trigger or a rebuilt role trigger", () => {
    const pf = block(P8, "p8_postflight");
    const clean = psqlTry(`begin;\n${pf}\nrollback;`, "postgres");
    expect(clean.code, clean.err).toBe(0);
    const cases: [string, string][] = [
      ["alter function public.link_student_to_coach(text) set search_path = public;", "P8-POST-5"],
      ["grant execute on function public.link_student_to_coach(text) to anon;", "P8-POST-6"],
      ["grant execute on function public.link_student_to_coach(text) to public;", "P8-POST-6"],
      ["grant authenticated to anon;", "P8-POST-6"], // an inherited route
      ["revoke execute on function public.link_student_to_coach(text) from authenticated;", "P8-POST-7"],
      ["grant execute on function public.handle_new_user() to public;", "P8-POST-8"],
      ["alter table auth.users disable trigger on_auth_user_created;", "P8-POST-9"],
      ["drop trigger trg_auto_assign_coach_invite_code on public.users; create trigger trg_auto_assign_coach_invite_code before insert or update on public.users for each row execute function public.auto_assign_coach_invite_code();", "P8-POST-10"],
    ];
    for (const [tamper, code] of cases) {
      const r = psqlTry(`begin;\n${tamper}\n${pf}\nrollback;`);
      expect(r.code, tamper).not.toBe(0);
      expect(r.err, tamper).toContain(code);
    }
    expect(configOf("public.link_student_to_coach(text)")).toEqual([TRUSTED]);
  });

  it("applies over the P7-baseline settings as postgres, reaching exactly the corrected state and changing nothing else", () => {
    const fp = `select 'FP:' || pg_catalog.md5(pg_catalog.string_agg(p.oid::text || ':' || pg_catalog.md5(p.prosrc) || ':' || p.proowner::text || ':' || p.prosecdef::text
                 || ':' || coalesce(p.proacl::text, '-') || ':' || p.provolatile::text, ';' order by p.oid))
                 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'auth');`;
    const before = psql(fp);
    const r = psqlTry(`begin;\n${revertSql()}\nset local session authorization postgres;\n${P8}\n
      select 'WHO:' || session_user || '/' || current_user;
      select 'CFG:' || coalesce(pg_catalog.array_to_json(proconfig)::text, '[]') from pg_catalog.pg_proc where oid = 'public.link_student_to_coach(text)'::regprocedure;
      ${fp}
      rollback;`);
    expect(r.code, r.err).toBe(0);
    const lines = r.out.split(/\r?\n/);
    expect(lines).toContain("WHO:postgres/postgres");
    expect(lines).toContain(`CFG:${JSON.stringify([TRUSTED])}`);
    expect(lines).toContain(before);
  });

  it("refuses a second run, a run outside one transaction (with or without a 3 s session lock timeout), another identity, a missing function, another owner, and a body other than the reviewed one", () => {
    const twice = psqlTry(`begin;\n${P8}\nrollback;`, "postgres");
    expect(twice.code).not.toBe(0);
    expect(twice.err).toContain("P8-PRE-4");
    const noTransaction = psqlTry(P8, "postgres");
    expect(noTransaction.code).not.toBe(0);
    expect(noTransaction.err).toContain("P8-LOCK-TIMEOUT");
    // a session that already runs with a 3 s lock timeout passes the first check; the transaction marker still stops it
    const noTransactionPreset = psqlTry(`set lock_timeout = '3s';\n${P8}`, "postgres");
    expect(noTransactionPreset.code).not.toBe(0);
    expect(noTransactionPreset.err).toContain("P8-TXN");
    const otherIdentity = psqlTry(`begin;\n${P8}\nrollback;`);
    expect(otherIdentity.code).not.toBe(0);
    expect(otherIdentity.err).toContain("P8-PRE-1");
    const missing = psqlTry(`begin;\n${revertSql()}\nalter function public.generate_coach_invite_code() rename to generate_coach_invite_code_p8_renamed;
      set local session authorization postgres;\n${P8}\nrollback;`);
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain("P8-PRE-2");
    const otherOwner = psqlTry(`begin;\n${revertSql()}\nalter function public.link_student_to_coach(text) owner to service_role;
      set local session authorization postgres;\n${P8}\nrollback;`);
    expect(otherOwner.code).not.toBe(0);
    expect(otherOwner.err).toContain("P8-PRE-3");
    const changedBody = psqlTry(`begin;\n${revertSql()}\nupdate pg_catalog.pg_proc set prosrc = prosrc || ' ' where oid = 'public.generate_coach_invite_code()'::regprocedure;
      set local session authorization postgres;\n${P8}\nrollback;`);
    expect(changedBody.code).not.toBe(0);
    expect(changedBody.err).toContain("P8-PRE-5");
    for (const sig of Object.keys(P8_FUNCTIONS)) expect(configOf(`public.${sig}`), sig).toEqual([TRUSTED]);
    expect(psql("select pg_catalog.to_regprocedure('public.generate_coach_invite_code()') is not null and pg_catalog.to_regprocedure('public.generate_coach_invite_code_p8_renamed()') is null;")).toBe("t");
    expect(psql("select p.proowner::regrole::text from pg_catalog.pg_proc p where p.oid = 'public.link_student_to_coach(text)'::regprocedure;")).toBe("postgres");
  });
});

describe("signup through local Auth (the auth.users trigger) and the coach role", () => {
  it("creates exactly one profile with the supplied name, role golfer and tier none; a coach gets a well-formed invite code", async () => {
    const email = `p8-signup-${randomUUID().slice(0, 8)}@example.test`;
    const { data, error } = await admin.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true, user_metadata: { full_name: "P8 Synthetic Golfer" } });
    expect(error).toBeNull();
    const id = data.user!.id;
    try {
      const profiles = await admin.from("users").select("id, email, full_name, role, subscription_tier, subscription_status, coach_invite_code").eq("id", id);
      expect(profiles.data).toEqual([{ id, email, full_name: "P8 Synthetic Golfer", role: "golfer", subscription_tier: "none", subscription_status: "none", coach_invite_code: null }]);
    } finally {
      await admin.auth.admin.deleteUser(id);
    }
    for (const code of [coachCode, coach2Code]) {
      expect(code).toHaveLength(INVITE_LENGTH);
      expect(code.split("").every((ch) => INVITE_ALPHABET.includes(ch))).toBe(true);
    }
    expect(coachCode).not.toBe(coach2Code);
  });
});

describe("coach link through the signed-in RPC, as the shipped caller uses it", () => {
  it("valid, again, lower-case/padded, well-formed unused, short, own code, reactivation, no user, and anon", async () => {
    const g = sessionClient(golfer.accessToken);
    expect(await links()).toEqual([]);

    const ok = await linkLikeLegacyAction(g, coachCode, golfer.accessToken);
    expect(ok).toEqual({ stage: "database", result: LINK_ANSWERS.ok });
    expect(await links()).toEqual([{ coach_id: coach.id, student_id: golfer.id, status: "active" }]);

    const again = await linkLikeLegacyAction(g, coachCode, golfer.accessToken);
    expect(again).toEqual({ stage: "database", result: LINK_ANSWERS.already });
    expect(await links()).toHaveLength(1);

    const padded = await linkLikeLegacyAction(g, `  ${coach2Code.toLowerCase()} `, golfer.accessToken);
    expect(padded).toEqual({ stage: "database", result: LINK_ANSWERS.ok });
    expect((await links()).map((l) => `${l.coach_id === coach.id ? "coach" : l.coach_id === coach2.id ? "coach2" : "?"}:${l.status}`).sort()).toEqual(["coach2:active", "coach:active"]);

    let unused = wellFormedCode();
    while (unused === coachCode || unused === coach2Code || psql(`select count(*) from public.users where coach_invite_code = ${lit(unused, "text")};`) !== "0") unused = wellFormedCode();
    const before = await links();
    const invalid = await linkLikeLegacyAction(g, unused, golfer.accessToken);
    expect(invalid).toEqual({ stage: "database", result: LINK_ANSWERS.invalid });
    const short = await linkLikeLegacyAction(g, coachCode.slice(0, 5), golfer.accessToken);
    expect(short).toEqual({ stage: "form", result: FORM_ANSWERS.length });
    expect(await links()).toEqual(before);

    const self = await linkLikeLegacyAction(sessionClient(coach.accessToken), coachCode, coach.accessToken);
    expect(self).toEqual({ stage: "database", result: LINK_ANSWERS.self });

    // a relationship transition: an inactive link is reactivated by the same code
    const { error: deact } = await admin.from("coach_student_relationships").update({ status: "inactive" }).eq("coach_id", coach.id).eq("student_id", golfer.id);
    expect(deact).toBeNull();
    const reactivated = await linkLikeLegacyAction(g, coachCode, golfer.accessToken);
    expect(reactivated).toEqual({ stage: "database", result: LINK_ANSWERS.ok });
    expect((await links()).filter((l) => l.coach_id === coach.id)).toEqual([{ coach_id: coach.id, student_id: golfer.id, status: "active" }]);

    // the database's own no-user branch: the RPC with no user JWT (the server key)
    const { data: noUser, error: noUserErr } = await admin.rpc("link_student_to_coach", { invite_code: coachCode });
    expect(noUserErr).toBeNull();
    expect(noUser).toEqual(LINK_ANSWERS.notAuthenticated);

    // anon: the ordinary PostgREST permission outcome, and nothing changes
    const snapshot = await links();
    const anon = await anonClient().rpc("link_student_to_coach", { invite_code: coachCode });
    expect(anon.data).toBeNull();
    expect(anon.error?.code).toBe("42501");
    // the same refusal in a direct SQL session acting as anon (no PostgREST in between)
    const direct = psqlTry(`begin;\nset local role anon;\nselect public.link_student_to_coach(${lit(coachCode, "text")});\nrollback;`);
    expect(direct.code).not.toBe(0);
    expect(direct.err).toContain("permission denied for function link_student_to_coach");
    expect(await links()).toEqual(snapshot);
  });

  it("a former coach's stale invite code is refused (the link requires role coach), and no relationship is created", async () => {
    const former = await makeCoach();
    const staleCode = await codeOf(former.id);
    expect(staleCode).toHaveLength(INVITE_LENGTH);
    const { error } = await admin.from("users").update({ role: "golfer" }).eq("id", former.id); // the server-only role write
    expect(error).toBeNull();
    expect(await codeOf(former.id), "the code stays on the row").toBe(staleCode);
    const answer = await linkLikeLegacyAction(sessionClient(golfer.accessToken), staleCode, golfer.accessToken);
    expect(answer).toEqual({ stage: "database", result: LINK_ANSWERS.invalid });
    const { data, error: readError } = await admin.from("coach_student_relationships").select("id").eq("coach_id", former.id);
    expect(readError).toBeNull();
    expect(data).toEqual([]);
  });
});
