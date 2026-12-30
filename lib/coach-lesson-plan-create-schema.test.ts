import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  APPROVED_MIGRATIONS,
  COACH_LESSON_PLAN_CREATE_P13_FILENAME,
  SEC_COACH1_WRITE_AUTHORITY_FILENAME,
  migrationsAuthoredBefore,
  sortsAfterAll,
} from "@/lib/migration-inventory";

// AG-WEB-READY-10-P13 — static contract of migration 20261201120000_coach_lesson_plan_create.sql: one new SECURITY DEFINER
// function with the trusted search path, the coach taken from auth.uid(), the coach role and an ACTIVE accepted invite
// required, the invite row locked FOR SHARE, one lesson per draft id, EXECUTE for authenticated only, and no change to any
// table, column, policy or table grant (SEC-COACH1's closure stays). The runtime behaviour is exercised against a real local
// stack by the run's database checks. Layer: static (the migration text).

const DIR = path.join(process.cwd(), "supabase", "migrations");
const RAW = readFileSync(path.join(DIR, COACH_LESSON_PLAN_CREATE_P13_FILENAME), "utf8").replace(/\r\n/g, "\n");
const NO_COMMENTS = RAW.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").toLowerCase();
const BODY = (() => {
  const m = /as \$function\$([\s\S]*?)\$function\$;/.exec(NO_COMMENTS);
  if (!m) throw new Error("function body not found");
  return m[1];
})();
const OUTSIDE_BODY = NO_COMMENTS.replace(BODY, "");

describe("P13 migration — identity and inventory", () => {
  it("is the only migration named for create_coach_lesson_plan, and it is registered exactly once, after every earlier migration", () => {
    expect(readdirSync(DIR).filter((f) => f.includes("coach_lesson_plan_create"))).toEqual([COACH_LESSON_PLAN_CREATE_P13_FILENAME]);
    expect(APPROVED_MIGRATIONS.filter((f) => f === COACH_LESSON_PLAN_CREATE_P13_FILENAME)).toHaveLength(1);
    expect(sortsAfterAll(COACH_LESSON_PLAN_CREATE_P13_FILENAME, migrationsAuthoredBefore(COACH_LESSON_PLAN_CREATE_P13_FILENAME))).toBe(true);
    expect(migrationsAuthoredBefore(COACH_LESSON_PLAN_CREATE_P13_FILENAME)).toContain(SEC_COACH1_WRITE_AUTHORITY_FILENAME);
  });
  it("leaves transaction control to the runner and proves one transaction (lock_timeout and a local marker)", () => {
    expect(NO_COMMENTS).not.toMatch(/^\s*(begin|commit|rollback)\s*;/m);
    expect(NO_COMMENTS).toContain("set local lock_timeout = '3s';");
    expect(NO_COMMENTS).toContain("pg_catalog.set_config('swingproai.p13_txn', 'on', true)");
    expect(RAW).toContain("P13-TXN");
  });
});

describe("P13 migration — exactly one new function, hardened", () => {
  it("creates one function with the reviewed signature and nothing else", () => {
    expect(NO_COMMENTS.match(/create (or replace )?function/g)).toHaveLength(1);
    expect(NO_COMMENTS).toContain("create function public.create_coach_lesson_plan(p_lesson_id uuid, p_golfer_id uuid, p_title text, p_instructions text)\nreturns jsonb");
    expect(NO_COMMENTS).not.toMatch(/create or replace/);
  });
  it("is SECURITY DEFINER with search_path = pg_catalog, pg_temp", () => {
    const head = NO_COMMENTS.slice(NO_COMMENTS.indexOf("create function"), NO_COMMENTS.indexOf("as $function$"));
    expect(head).toMatch(/\bsecurity definer\b/);
    expect(head).toContain("set search_path = pg_catalog, pg_temp");
    expect(head).toMatch(/\blanguage plpgsql\b/);
  });
  it("schema-qualifies every relation and the identity function it uses", () => {
    for (const rel of ["users", "lesson_plans", "coach_student_relationships"]) {
      const bare = new RegExp(`(?<![.\\w])${rel}\\b`, "g");
      expect(BODY.replace(new RegExp(`public\\.${rel}\\b`, "g"), "").match(bare)).toBeNull();
    }
    expect(BODY).toContain("auth.uid()");
    expect(BODY).not.toMatch(/(?<![.\w])uid\(\)/);
  });
});

describe("P13 migration — the authority checks in the function body", () => {
  it("takes the coach from auth.uid(), never from an argument", () => {
    expect(BODY).toMatch(/v_coach uuid := auth\.uid\(\);/);
    expect(BODY).toContain("insert into public.lesson_plans (id, coach_id, golfer_id, title, description, status)");
    expect(BODY).toContain("values (p_lesson_id, v_coach, p_golfer_id, v_title, v_instructions, 'active')");
  });
  it("requires the coach role from public.users", () => {
    expect(BODY).toContain("from public.users u where u.id = v_coach and u.role = 'coach'");
  });
  it("requires an ACTIVE accepted invite for (coach, golfer), locked FOR SHARE, before inserting", () => {
    const check = BODY.indexOf("from public.coach_student_relationships r");
    const insert = BODY.indexOf("insert into public.lesson_plans");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(insert);
    const clause = BODY.slice(check, insert);
    expect(clause).toContain("r.coach_id = v_coach");
    expect(clause).toContain("r.student_id = p_golfer_id");
    expect(clause).toContain("r.status = 'active'");
    expect(clause).toContain("for share");
    expect(clause).toContain("'not_connected'");
  });
  it("never grants a lesson right from the legacy roster", () => {
    expect(BODY).not.toContain("coach_golfer_relationships");
  });
  it("saves at most one lesson per draft id", () => {
    expect(BODY).toContain("on conflict (id) do nothing");
    expect(BODY.match(/'already_saved'/g)?.length).toBe(2);
  });
  it("looks a draft up only among the caller's own lessons (never reveals whether another coach's lesson id exists)", () => {
    expect(BODY.match(/where l\.id = p_lesson_id\s+and l\.coach_id = v_coach;/g)?.length).toBe(2);
    expect(BODY).not.toMatch(/where l\.id = p_lesson_id;/);
  });
  it("validates the recipient, title and instructions with the form's limits", () => {
    expect(BODY).toContain("p_golfer_id = v_coach");
    expect(BODY).toContain("pg_catalog.char_length(v_title) > 120");
    expect(BODY).toContain("v_title ~ '[[:cntrl:]]'");
    expect(BODY).toContain("v_title ~ '[\\u061c\\u180e\\u200b\\u200e\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]'");
    expect(BODY).toContain("pg_catalog.char_length(v_instructions) > 4000");
    expect(BODY).toContain("v_instructions ~ '[\\u202a-\\u202e\\u2066-\\u2069]'");
  });
  it("is ASCII apart from typographic punctuation and comment rules (no invisible characters in the source)", () => {
    const odd = Array.from(RAW).filter((c) => c.charCodeAt(0) > 0x7e && !"—·–’“”…─".includes(c));
    expect(odd).toEqual([]);
  });
  it("no P13 source file carries a literal invisible, format, control, unassigned, private-use or line-separator character (escapes only)", () => {
    const files = [
      "supabase/migrations/20261201120000_coach_lesson_plan_create.sql", "lib/coach-lesson-copy.ts", "lib/coach-lesson-create.ts", "lib/coach-roster.ts",
      "lib/coach-lesson-create.test.ts", "lib/coach-roster.test.ts", "lib/coach-lesson-pages.test.tsx", "lib/coach-lesson-plan-create-schema.test.ts",
      "app/(dashboard)/coach/page.tsx", "app/(dashboard)/coach/golfers/page.tsx", "app/(dashboard)/coach/lesson-plans/page.tsx",
      "app/(dashboard)/coach/lesson-plans/new/page.tsx", "app/(dashboard)/coach/lesson-plans/new/LessonPlanForm.tsx", "app/(dashboard)/coach/lesson-plans/new/actions.ts",
      "supabase/tests/app-integration/coach-lesson-plan-create.integration.test.ts",
      // AG-WEB-READY-10-P13-A1
      "lib/coach-lesson-unknown-delivery.test.ts", "supabase/tests/app-integration/coach-roster-paging.integration.test.ts",
    ];
    // (the constructor form: the repository's TypeScript target predates regex-literal flags). P13-A1: unassigned and
    // private-use code points too (P13's roster sort key had carried a literal U+FFFF), every default-ignorable code point
    // (joiners, variation selectors, fillers) and the blank-drawn symbols the roster's name comparison treats as spaces.
    const blanks = [0x115f, 0x1160, 0x2800, 0x3164, 0xffa0].map((cp) => String.fromCharCode(cp)).join("");
    const hidden = new RegExp(`(?![\\t\\n\\r])[\\p{Cf}\\p{Cc}\\p{Cn}\\p{Co}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}${blanks}]`, "u");
    for (const f of files) {
      const lines = readFileSync(path.join(process.cwd(), ...f.split("/")), "utf8").split("\n");
      expect(lines.map((l, i) => (hidden.test(l) ? i + 1 : 0)).filter(Boolean), f).toEqual([]);
    }
  });
  it("answers only the documented outcomes", () => {
    const outcomes = Array.from(new Set(Array.from(BODY.matchAll(/'outcome', '([a-z_]+)'/g), (m) => m[1]))).sort();
    expect(outcomes).toEqual(["already_saved", "conflict", "created", "invalid_instructions", "invalid_request", "invalid_title", "not_authenticated", "not_coach", "not_connected"]);
  });
});

describe("P13 migration — execution and the preserved boundary", () => {
  it("revokes PUBLIC, anon and service_role and grants EXECUTE to authenticated only", () => {
    expect(OUTSIDE_BODY).toContain("revoke all on function public.create_coach_lesson_plan(uuid, uuid, text, text) from public;");
    expect(OUTSIDE_BODY).toContain("revoke all on function public.create_coach_lesson_plan(uuid, uuid, text, text) from anon, service_role;");
    const grants = OUTSIDE_BODY.match(/^\s*grant\b[^;]*;/gm) ?? [];
    expect(grants.map((g) => g.trim())).toEqual(["grant execute on function public.create_coach_lesson_plan(uuid, uuid, text, text) to authenticated;"]);
  });
  it("changes no table, column, row outside the function, policy, trigger or table grant", () => {
    expect(OUTSIDE_BODY).not.toMatch(/\b(alter|create|drop) (table|policy|trigger|view|index)\b/);
    expect(OUTSIDE_BODY).not.toMatch(/\b(insert into|update public\.|delete from)\b/);
    expect(OUTSIDE_BODY).not.toMatch(/\bgrant [^;]* on (table )?public\./);
    expect(OUTSIDE_BODY).not.toMatch(/\brevoke [^;]* on (table )?public\.(lesson_plans|coach_student_relationships|coach_golfer_relationships|users)\b/);
  });
  it("preflight and postflight fail closed with stable identifiers", () => {
    for (const id of ["P13-PRE-1", "P13-PRE-2", "P13-PRE-3", "P13-PRE-4", "P13-PRE-5", "P13-PRE-6",
                      "P13-POST-1", "P13-POST-2", "P13-POST-3", "P13-POST-4", "P13-POST-5", "P13-POST-6", "P13-POST-7", "P13-POST-8", "P13-POST-9"]) {
      expect(RAW).toContain(id);
    }
  });
  it("the postflight proves the closure on the three tables and the unchanged policies, table ACLs and invite function", () => {
    const post = NO_COMMENTS.slice(NO_COMMENTS.indexOf("$p13_postflight$"));
    expect(post).toContain("has_function_privilege('anon', v_fn, 'execute')");
    expect(post).toContain("has_function_privilege('service_role', v_fn, 'execute')");
    expect(post).toContain("array['public.lesson_plans', 'public.coach_student_relationships', 'public.coach_golfer_relationships']");
    expect(post).toContain("has_any_column_privilege(v_role, v_t, 'insert')");
    expect(post).toContain("has_any_column_privilege(v_role, v_t, 'update')");
    expect(post).toContain("pg_catalog.pg_policy");
    expect(post).toContain("link_student_to_coach(text)");
  });
});
