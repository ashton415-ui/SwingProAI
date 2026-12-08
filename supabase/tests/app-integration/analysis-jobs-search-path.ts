// AG-WEB-READY-10-P7 — the trusted search path of the analysis-jobs privileged functions (test helper; no product code).
//
// 20261129120000_analysis_jobs_search_path.sql sets `search_path = pg_catalog, pg_temp` on the 24 functions owned by
// analysis_jobs_owner and on the two ENT-1D helpers that run inside them. M1 (20261127120000) is unchanged, so its
// install-time postflight still pins `search_path=""` in AJ-POST-4; `currentM1Postflight()` is that postflight with
// only those three pinned arrays switched to P7's setting, so the suites can keep replaying every other M1 check.
// Full-swing media binding (20261206221500) grants analysis_jobs_owner column SELECT(storage_version) on
// public.swing_videos, which acquire_analysis_job reads; AJ-POST-24's swing_videos set gains exactly that one entry here
// (every other relation, column, privilege, grant option and role check is replayed unchanged; M1's bytes are unchanged).

import { readFileSync } from "node:fs";
import path from "node:path";

const MIGRATIONS = path.resolve(__dirname, "../../migrations");
export const M1 = readFileSync(path.join(MIGRATIONS, "20261127120000_analysis_jobs.sql"), "utf8");
export const P7 = readFileSync(path.join(MIGRATIONS, "20261129120000_analysis_jobs_search_path.sql"), "utf8");

export const TRUSTED = "search_path=pg_catalog, pg_temp";
export const M1_PIN = 'search_path=""';

/** The 24 functions analysis_jobs_owner owns (identity signatures as regprocedure prints them under search_path ''),
 *  whether each is SECURITY DEFINER, and M1's lock_timeout pin (null: none). */
export const OWNER_FUNCTIONS: Readonly<Record<string, { readonly definer: boolean; readonly lockTimeout: string | null }>> = {
  "analysis_metrics_values_ok(jsonb)": { definer: false, lockTimeout: null },
  "analysis_jobs_refuse_override()": { definer: false, lockTimeout: null },
  "analysis_jobs_attempt_json(public.analysis_jobs)": { definer: false, lockTimeout: null },
  "analysis_jobs_reply(text,public.analysis_jobs,public.analysis_jobs)": { definer: false, lockTimeout: null },
  "analysis_jobs_view(uuid,uuid)": { definer: false, lockTimeout: null },
  "analysis_jobs_caller()": { definer: false, lockTimeout: null },
  "analysis_jobs_usage(uuid,boolean)": { definer: false, lockTimeout: null },
  "analysis_jobs_live_slots()": { definer: false, lockTimeout: null },
  "analysis_result_ok(jsonb)": { definer: false, lockTimeout: null },
  "analysis_jobs_settle_orphan(uuid,uuid,text,text)": { definer: false, lockTimeout: null },
  "admit_analysis_job(uuid,uuid,boolean,text,jsonb)": { definer: true, lockTimeout: "5s" },
  "read_analysis_job_state(uuid)": { definer: true, lockTimeout: null },
  "read_analysis_job_states(uuid[])": { definer: true, lockTimeout: null },
  "acquire_analysis_job(text,text)": { definer: true, lockTimeout: "5s" },
  "mark_job_dispatched(uuid,uuid,text)": { definer: true, lockTimeout: "2s" },
  "heartbeat_analysis_job(uuid,uuid)": { definer: true, lockTimeout: "5s" },
  "requeue_undispatched_job(uuid,uuid,boolean)": { definer: true, lockTimeout: "5s" },
  "complete_analysis_job(uuid,uuid,jsonb)": { definer: true, lockTimeout: "5s" },
  "fail_analysis_job(uuid,uuid,text)": { definer: true, lockTimeout: "5s" },
  "mark_job_outcome_unknown(uuid,uuid)": { definer: true, lockTimeout: "5s" },
  "cancel_ineligible_job(uuid,uuid)": { definer: true, lockTimeout: "5s" },
  "classify_stalled_jobs()": { definer: true, lockTimeout: "5s" },
  "analysis_jobs_claim_guard()": { definer: true, lockTimeout: null },
  "analysis_jobs_ledger_on_delete()": { definer: true, lockTimeout: null },
};

/** The two ENT-1D SECURITY INVOKER helpers (owned by postgres) that run inside the owner's context. */
export const ENT1D_FUNCTIONS = ["ent1d_swing_analysis_execution_guard()", "ent1d_is_canonical_swing_video_key(text,uuid)"] as const;

export const WORKER_FUNCTIONS = [
  "acquire_analysis_job(text,text)", "mark_job_dispatched(uuid,uuid,text)", "heartbeat_analysis_job(uuid,uuid)",
  "requeue_undispatched_job(uuid,uuid,boolean)", "complete_analysis_job(uuid,uuid,jsonb)", "fail_analysis_job(uuid,uuid,text)",
  "mark_job_outcome_unknown(uuid,uuid)", "cancel_ineligible_job(uuid,uuid)", "classify_stalled_jobs()",
] as const;

/** The settings each changed function carries after P7 on a database where nothing was set locally. */
export function expectedConfig(sig: string): string[] {
  if ((ENT1D_FUNCTIONS as readonly string[]).includes(sig)) return [TRUSTED];
  const f = OWNER_FUNCTIONS[sig];
  if (!f) throw new Error(`not a P7 function: ${sig}`);
  return f.lockTimeout ? [TRUSTED, `lock_timeout=${f.lockTimeout}`] : [TRUSTED];
}

/** A `do $tag$ ... $tag$;` block of a migration, verbatim (exactly one). */
export function block(source: string, tag: string): string {
  const open = `do $${tag}$`;
  const close = `$${tag}$;`;
  const start = source.indexOf(open);
  const end = source.indexOf(close, start + open.length);
  if (start < 0 || end < 0 || source.indexOf(open, start + 1) >= 0) throw new Error(`block ${tag}: not exactly one`);
  return source.slice(start, end + close.length);
}

/** M1's install-time AJ-POST-24 set for public.swing_videos, and the current one after the media binding's column read. */
export const M1_SWING_VIDEOS_OWNER_READS = "else array['id:SELECT','status:SELECT','storage_path:SELECT','user_id:SELECT'] end;";
export const CURRENT_SWING_VIDEOS_OWNER_READS =
  "else array['id:SELECT','status:SELECT','storage_path:SELECT','storage_version:SELECT','user_id:SELECT'] end;";

/** M1's postflight with AJ-POST-4's three pinned `search_path=""` arrays switched to P7's setting, and AJ-POST-24's
 *  swing_videos set extended by the media binding's SELECT(storage_version) (nothing else). */
export function currentM1Postflight(): string {
  const pf = block(M1, "postflight");
  const from = pf.indexOf("foreach f in array v_definer loop");
  const to = pf.indexOf("AJ-POST-4:", from);
  if (from < 0 || to < 0) throw new Error("AJ-POST-4 not found in M1's postflight");
  const segment = pf.slice(from, to);
  const pinned = `'${M1_PIN}'`;
  const count = segment.split(pinned).length - 1;
  if (count !== 3) throw new Error(`AJ-POST-4: expected 3 pinned search_path arrays, found ${count}`);
  const withP7 = pf.slice(0, from) + segment.split(pinned).join(`'${TRUSTED}'`) + pf.slice(to);
  const reads = withP7.split(M1_SWING_VIDEOS_OWNER_READS).length - 1;
  if (reads !== 1) throw new Error(`AJ-POST-24: expected exactly one swing_videos set, found ${reads}`);
  return withP7.replace(M1_SWING_VIDEOS_OWNER_READS, CURRENT_SWING_VIDEOS_OWNER_READS);
}

/** Every changed function, as `public.<signature>`, for SQL generation. */
export const P7_FUNCTIONS: readonly string[] = [...Object.keys(OWNER_FUNCTIONS), ...ENT1D_FUNCTIONS];
