/**
 * Single source of truth for the checked-in Supabase migration inventory.
 *
 * Before this module existed, the approved migration list was declared
 * independently in three test files. Every new migration therefore required
 * amending several hard-coded lists, and two separate gates were BLOCKED when a
 * list that had not been updated rejected a legitimate new migration.
 *
 * The data lives here; the assertions stay in the tests. In particular
 * lib/migration-history-bridge.test.ts remains the closed-world authority — it
 * still asserts exact set equality and an exact count against this list, so an
 * unexpected file on disk is still a hard failure. This module only removes the
 * duplication, never the strictness.
 *
 * Adding a migration means editing APPROVED_MIGRATIONS here (and recording a
 * canonical fingerprint in the bridge test where that applies) — one place.
 */

/** The 16 approved historical migration-history bridge files, in file order. */
export const BRIDGE_MIGRATIONS: { version: string; name: string }[] = [
  { version: "20260602035147", name: "swingproai_initial_schema" },
  { version: "20260602035215", name: "lock_down_handle_new_user" },
  { version: "20260603034557", name: "add_stripe_subscription_fields" },
  { version: "20260603163859", name: "swing_videos_upload_fields_and_storage" },
  { version: "20260604114619", name: "add_trim_points_to_swing_videos" },
  { version: "20260604164318", name: "add_role_coach_system" },
  { version: "20260605010541", name: "tier_based_analysis_routing" },
  { version: "20260605015917", name: "phase2_caddy_putting_courses" },
  { version: "20260611030421", name: "coach_hub_tables" },
  { version: "20260611185400", name: "coach_invite_codes" },
  { version: "20260611190546", name: "automated_prescriptions_session_link" },
  { version: "20260711225631", name: "create_user_clubs_table" },
  { version: "20260711231548", name: "enable_rls_swings_text_user_id" },
  { version: "20260711231750", name: "fix_swings_rls_drop_public_policy_and_dupes" },
  { version: "20260711231833", name: "enable_rls_user_bags_clean" },
  { version: "20260712143342", name: "create_rounds_table" },
];

/** Builds the on-disk filename for a bridge entry. */
export function bridgeFilename(b: { version: string; name: string }): string {
  return `${b.version}_${b.name}.sql`;
}

/** The 16 bridge filenames, in file order. */
export const BRIDGE_FILENAMES: string[] = BRIDGE_MIGRATIONS.map(bridgeFilename);

export const BASELINE_FILENAME = "20260721220000_swingproai_production_baseline.sql";
export const S1R_FILENAME = "20260725020835_equipment_intelligence_putting_foundation.sql";
export const S2_FILENAME = "20260725174239_equipment_putter_catalog_v1.sql";
export const SEC1B_FN_FILENAME = "20260729054500_pin_function_search_path.sql";
export const SEC1C_FILENAME =
  "20260730035500_revoke_anon_execute_link_student_to_coach.sql";
export const SEC1D_POL_FILENAME =
  "20260731220500_drop_weak_policies_sec1a_contract.sql";
export const SEC1F_RANGE_SESSIONS_FILENAME =
  "20260804022105_add_range_sessions_owner_policies.sql";
/** The EQ1-S2 non-putter canonical catalog data migration. Distinct from S2_FILENAME, which is the putter catalog. */
export const NON_PUTTER_CATALOG_V1_FILENAME =
  "20260820132900_equipment_non_putter_catalog_v1.sql";
/** The EQ-DESIGNATION-S1 user_equipment.club_designation schema migration. */
export const USER_CLUB_DESIGNATION_FILENAME =
  "20260824053500_equipment_user_club_designation.sql";
/** The EQ-DESIGNATION D2 equipment snapshot V2 producer migration. */
export const EQUIPMENT_SNAPSHOT_V2_FILENAME =
  "20260825023500_equipment_snapshot_v2.sql";
/** The EQ3-DB1 equipment archive lifecycle schema foundation migration. */
export const EQUIPMENT_ARCHIVE_LIFECYCLE_FILENAME =
  "20260828061225_equipment_archive_lifecycle.sql";
/** The EQ3-DB3 migration revoking Data API DELETE on public.user_equipment. */
export const EQUIPMENT_DELETE_PRIVILEGE_DB3_FILENAME =
  "20260829165031_equipment_revoke_delete_privilege.sql";
/**
 * The EQ3-S1 DB0 migration that makes the INSERT-time snapshot producer require
 * an ACTIVE (non-archived) equipment row and hold it FOR SHARE. It is the
 * database prerequisite for the Analyze saved-club selector: without it an
 * archive committed between the selector query and the swing_analysis INSERT is
 * invisible to the INSERT, so the race cannot fail closed from application code
 * alone.
 */
export const EQUIPMENT_SNAPSHOT_ACTIVE_GUARD_DB0_FILENAME =
  "20260830162046_equipment_snapshot_active_guard_eq3_s1_db0.sql";

/**
 * The EQ-S2-B2 migration that widens the equipment-provenance source-type
 * CHECK so an official manufacturer category page is a nameable class. Data
 * vocabulary only: it adds no catalog row and rewrites no existing source.
 */
export const EQUIPMENT_MODEL_SOURCE_CATEGORY_PROVENANCE_FILENAME =
  "20260903213417_equipment_model_source_category_provenance.sql";

/**
 * The EQ-S2-C migration that adds the 201-model current-market non-putter
 * catalog expansion (v2) and its 201 provenance rows. Data-only, append-only:
 * it introduces no manufacturer, restates none of the 30 non-putter v1 rows,
 * and touches no putter.
 *
 * It depends on EQUIPMENT_MODEL_SOURCE_CATEGORY_PROVENANCE_FILENAME. One of its
 * provenance rows uses the official_category_page class, which only exists once
 * that migration has widened the source-type CHECK to four values, so it proves
 * the exact deployed rule before inserting anything.
 */
export const EQUIPMENT_NON_PUTTER_CATALOG_V2_FILENAME =
  "20260905023640_equipment_non_putter_catalog_v2.sql";

/**
 * The migration that gives the canonical drill catalog an authoritative
 * mechanical family. public.drills gains drill_family (text, NOT NULL, no
 * default, CHECK full_swing | putting), and the drills that already exist are
 * classified from a frozen list of known legacy full-swing name/target_metric
 * pairs rather than from any convention. Schema and classification only: it
 * inserts no drill, seeds no putting row, and changes no policy or grant.
 */
export const DRILLS_DRILL_FAMILY_FOUNDATION_FILENAME =
  "20260912042450_drills_drill_family_foundation.sql";

/**
 * The EQ5D migration that seeds the first seven canonical putting drills into
 * public.drills. Data only and insert only: every row states drill_family
 * 'putting' explicitly, ids are deterministic UUID literals so staging and
 * production agree, and created_at is left to the database. It rewrites no
 * existing full-swing row and changes no schema, policy or grant.
 */
export const PUTTING_DRILL_CATALOG_SEED_FILENAME =
  "20260914034708_putting_drill_catalog_seed.sql";

/**
 * The EQ5F-E migration that adds public.swing_analysis.putting_score and the
 * guard protecting it. Schema and guard only: the column is nullable with no
 * default, every existing row keeps a NULL score, and nothing is backfilled.
 */
export const PUTTING_SCORE_EQ5F_E_FILENAME =
  "20260918154500_putting_score_eq5f_e.sql";

/**
 * The migration that makes analysis requests and results server-authoritative.
 * Privileges and one unique index only: it revokes anon/authenticated INSERT
 * and UPDATE on public.swing_analysis and UPDATE on public.swing_videos, and
 * enforces one analysis per swing_video_id, refusing to run if duplicates
 * already exist. It changes no policy and rewrites no row.
 */
export const ANALYSIS_REQUEST_AUTHORITY_FILENAME =
  "20260926143659_analysis_request_authority.sql";

/**
 * The migration that makes public.users billing and authorization fields
 * server-authoritative. Privileges only: it revokes anon/authenticated INSERT
 * and UPDATE on public.users with no column re-grant. It changes no policy,
 * function, trigger or column, rewrites no row, and leaves SELECT, DELETE and
 * service_role untouched.
 */
export const ENTITLEMENT_WRITE_AUTHORITY_FILENAME =
  "20260926200538_entitlement_write_authority.sql";

/**
 * SEC-COACH1: closes browser coach write authority. Privileges and policies
 * only: it revokes anon/authenticated INSERT, UPDATE and DELETE on the five
 * coach-to-golfer tables and downgrades their catch-all coach FOR ALL policies
 * to FOR SELECT with the same name and predicate. It leaves SELECT, the
 * golfer/student policies, service_role, launch_monitor_sessions and the
 * invite-code function untouched, and rewrites no row.
 */
export const SEC_COACH1_WRITE_AUTHORITY_FILENAME =
  "20260928124321_sec_coach1_coach_write_authority.sql";

/**
 * PI-0: the Practice Intelligence foundation. Four new owner-scoped tables
 * (plans, plan items, sessions, user-entered session results), one SELECT-only
 * owner policy each, browser roles limited to SELECT, and two SECURITY INVOKER
 * write functions executable only by service_role. It changes no existing
 * table, policy, grant or function and touches no drill row.
 */
export const PI0_PRACTICE_INTELLIGENCE_FOUNDATION_FILENAME =
  "20260930125813_pi0_practice_intelligence_foundation.sql";

/**
 * PRICING-1: the billing checkout guard. One new private table
 * (billing_checkout_guard: durable trial history and the single in-flight
 * checkout claim) with RLS enabled, no policy and no browser privilege; a
 * partial unique index on public.users.stripe_subscription_id; and six
 * SECURITY INVOKER billing functions executable only by service_role. It adds
 * no column, changes no existing grant or policy and rewrites no row.
 */
export const PRICING1_BILLING_CHECKOUT_GUARD_FILENAME =
  "20261009020646_pricing1_billing_checkout_guard.sql";

/**
 * PRICING-1: public.users browser-role privilege hardening. Revokes DELETE,
 * TRUNCATE, REFERENCES, TRIGGER and (PostgreSQL 17) MAINTAIN on public.users
 * from anon and authenticated, leaving both with SELECT only under the
 * existing RLS read policies. service_role, PUBLIC, policies, rows and the
 * billing guard objects are untouched.
 */
export const PRICING1_HARDEN_PUBLIC_USERS_PRIVILEGES_FILENAME =
  "20261009202013_pricing1_harden_public_users_privileges.sql";

/**
 * ENT-1D (1 of 4): the analysis execution lease. Four nullable columns on
 * public.swing_analysis (processing_claim_id, processing_started_at,
 * processing_heartbeat_at, provider_dispatched_at), a coherence CHECK, and a
 * backfill marking already-processing rows as dispatched (never re-run
 * automatically). Additive; no privilege, policy, trigger or function.
 */
export const ENT1D_ANALYSIS_EXECUTION_LEASE_FILENAME =
  "20261026120000_ent1d_analysis_execution_lease.sql";

/**
 * ENT-1D (1b of 4): the execution claim proof column. A nullable uuid on
 * public.swing_analysis that the claim holder sets on each write, a BEFORE
 * trigger that consumes it (never stored) and a CHECK that it is null at rest.
 * Inert: enforces nothing. Applied before the application that writes it.
 */
export const ENT1D_CLAIM_PROOF_COLUMN_FILENAME =
  "20261026120050_ent1d_claim_proof_column.sql";

/**
 * ENT-1D (2 of 4): analysis result privileges. Browser roles lose every
 * privilege on public.swing_analysis except authenticated SELECT on the
 * identity and core-summary columns; PUBLIC and anon lose every privilege on
 * public.swing_videos and authenticated keeps SELECT and INSERT there.
 * service_role, policies, columns and rows are untouched. Applied only after
 * the ENT-1C/ENT-1D application is deployed.
 */
export const ENT1D_ANALYSIS_RESULT_PRIVILEGES_FILENAME =
  "20261026120100_ent1d_analysis_result_privileges.sql";

/**
 * ENT-1D (3 of 4): the execution claim guard (R1b, option C). Replaces the
 * consuming guard body with the enforcing claim contract: status-only claims
 * and unproved writes to a claimed row are refused. Applied only after the
 * proof-writing application is deployed and older instances are drained.
 */
export const ENT1D_EXECUTION_CLAIM_GUARD_FILENAME =
  "20261027120000_ent1d_execution_claim_guard.sql";

/**
 * ENT-1D (4 of 4): the swing video source guard. New or changed swing_videos
 * rows must name a canonical key in the owner's folder and record video_url
 * equal to it. Historical rows are unchanged; no data is rewritten.
 */
export const ENT1D_SWING_VIDEO_SOURCE_GUARD_FILENAME =
  "20261027120100_ent1d_swing_video_source_guard.sql";

/**
 * AG-WEB-READY-10-P2 (M1): durable full-swing analysis admission and jobs. New roles analysis_jobs_owner and
 * analysis_worker; tables analysis_jobs, analysis_admission_control and analysis_spend_ledger; admission, read, worker
 * and operator functions; a job-claim trigger on swing_analysis that is inert until a job exists. Additive: the
 * control row defaults to the synchronous mode with every switch off, so no build changes behaviour.
 */
export const ANALYSIS_JOBS_P2_FILENAME =
  "20261127120000_analysis_jobs.sql";

/**
 * AG-WEB-READY-10-P7: a trusted search path (`pg_catalog, pg_temp`) on the 24 functions owned by analysis_jobs_owner and
 * the two ENT-1D helpers that run inside them. Settings only; M1 is unchanged. (Registered by AG-WEB-READY-10-P8: P7
 * shipped the file without this entry, which made every closed-world inventory check fail.)
 */
export const ANALYSIS_JOBS_SEARCH_PATH_P7_FILENAME =
  "20261129120000_analysis_jobs_search_path.sql";

/**
 * AG-WEB-READY-10-P8: a trusted search path (`pg_catalog, pg_temp`) on the signup trigger function handle_new_user(), the
 * coach-link RPC link_student_to_coach(text) and the two invite-code helpers. Settings only; bodies, owners, grants and
 * trigger bindings are unchanged.
 */
export const SIGNUP_COACH_LINK_SEARCH_PATH_P8_FILENAME =
  "20261130120000_signup_coach_link_search_path.sql";

/**
 * AG-WEB-READY-10-P13: the one authorized lesson write. public.create_coach_lesson_plan(uuid, uuid, text, text), SECURITY
 * DEFINER with the trusted search path: a signed-in coach creates one lesson plan for a golfer who has an ACTIVE accepted
 * invite (coach_student_relationships), one lesson per draft id. EXECUTE for authenticated only. No table, policy or table
 * grant changes: SEC-COACH1's direct-write closure stays in force.
 */
export const COACH_LESSON_PLAN_CREATE_P13_FILENAME =
  "20261201120000_coach_lesson_plan_create.sql";

/**
 * Full-swing media binding: public.swing_videos.storage_version records the Supabase Storage version of the finalized object
 * (a BEFORE INSERT OR UPDATE trigger binds the visible version and keeps it immutable); analysis_jobs_owner gains column
 * SELECT(storage_version) only; acquire_analysis_job is replaced in place (owner, ACL and settings kept) to hand the bound
 * version to the worker. Existing rows stay unbound.
 */
export const FULL_SWING_MEDIA_BINDING_FILENAME =
  "20261206221500_full_swing_media_binding.sql";

/**
 * Every approved checked-in migration filename, in timestamp order.
 * This is the closed-world set: anything on disk that is not listed here is a
 * failure, and anything listed here that is missing from disk is a failure.
 */
export const APPROVED_MIGRATIONS: string[] = [
  ...BRIDGE_FILENAMES,
  BASELINE_FILENAME,
  S1R_FILENAME,
  S2_FILENAME,
  SEC1B_FN_FILENAME,
  SEC1C_FILENAME,
  SEC1D_POL_FILENAME,
  SEC1F_RANGE_SESSIONS_FILENAME,
  NON_PUTTER_CATALOG_V1_FILENAME,
  USER_CLUB_DESIGNATION_FILENAME,
  EQUIPMENT_SNAPSHOT_V2_FILENAME,
  EQUIPMENT_ARCHIVE_LIFECYCLE_FILENAME,
  EQUIPMENT_DELETE_PRIVILEGE_DB3_FILENAME,
  EQUIPMENT_SNAPSHOT_ACTIVE_GUARD_DB0_FILENAME,
  EQUIPMENT_MODEL_SOURCE_CATEGORY_PROVENANCE_FILENAME,
  EQUIPMENT_NON_PUTTER_CATALOG_V2_FILENAME,
  DRILLS_DRILL_FAMILY_FOUNDATION_FILENAME,
  PUTTING_DRILL_CATALOG_SEED_FILENAME,
  PUTTING_SCORE_EQ5F_E_FILENAME,
  ANALYSIS_REQUEST_AUTHORITY_FILENAME,
  ENTITLEMENT_WRITE_AUTHORITY_FILENAME,
  SEC_COACH1_WRITE_AUTHORITY_FILENAME,
  PI0_PRACTICE_INTELLIGENCE_FOUNDATION_FILENAME,
  PRICING1_BILLING_CHECKOUT_GUARD_FILENAME,
  PRICING1_HARDEN_PUBLIC_USERS_PRIVILEGES_FILENAME,
  ENT1D_ANALYSIS_EXECUTION_LEASE_FILENAME,
  ENT1D_CLAIM_PROOF_COLUMN_FILENAME,
  ENT1D_ANALYSIS_RESULT_PRIVILEGES_FILENAME,
  ENT1D_EXECUTION_CLAIM_GUARD_FILENAME,
  ENT1D_SWING_VIDEO_SOURCE_GUARD_FILENAME,
  ANALYSIS_JOBS_P2_FILENAME,
  ANALYSIS_JOBS_SEARCH_PATH_P7_FILENAME,
  SIGNUP_COACH_LINK_SEARCH_PATH_P8_FILENAME,
  COACH_LESSON_PLAN_CREATE_P13_FILENAME,
  FULL_SWING_MEDIA_BINDING_FILENAME,
];

/** The exact number of approved checked-in migrations. */
export const EXPECTED_MIGRATION_COUNT = APPROVED_MIGRATIONS.length;

/**
 * The approved migrations that already existed when `filename` was authored —
 * that is, every approved migration sorting strictly before it.
 *
 * Tests use this instead of "is the newest migration on disk". A per-migration
 * test should assert its own historical contract (it came after everything that
 * existed at the time) rather than a claim that silently expires the moment a
 * later migration is added.
 */
export function migrationsAuthoredBefore(filename: string): string[] {
  return APPROVED_MIGRATIONS.filter((m) => m < filename);
}

/** True when `filename` sorts strictly after every entry in `others`. */
export function sortsAfterAll(filename: string, others: string[]): boolean {
  return others.every((other) => filename > other);
}
