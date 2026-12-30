# Durable full-swing analysis admission and jobs: rollout notes

Status: AG-WEB-READY-10-P2-A1 local candidate. Design: AG-WEB-READY-10-P1 ADR v3.4, with the P2 work order's five corrections
and the A1 corrections (below).
These notes record how the switches work; they authorize nothing. Every hosted step (migration, deployment, worker
hosting, real inference, limits) needs its own explicit owner approval.

## What M1 adds (`supabase/migrations/20261127120000_analysis_jobs.sql`)

- Roles: `analysis_jobs_owner` (NOLOGIN; owns the tables and functions; outside the ENT-1D guard's override allow-list)
  and `analysis_worker` (NOLOGIN; granted EXECUTE on the nine worker functions only. Like every role, it can also call
  routines open to PUBLIC; see "What each worker-grant check covers" under "Trusted search path (P7)").
- Tables: `analysis_jobs` (one row per accepted attempt, unique `(analysis_id, generation)`), `analysis_admission_control`
  (exactly one row), `analysis_spend_ledger` (one row per job; no foreign keys: it survives job and account deletion).
- Functions: `admit_analysis_job` (service_role), `read_analysis_job_state(s)` (authenticated; owner from the request's
  JWT subject), the worker functions (analysis_worker), `reconcile_analysis_job` (postgres only, SECURITY INVOKER).
- Triggers: `swing_analysis_job_claim_guard` (refuses a synchronous claim on any analysis that has a job, unless the job
  holds that claim), `analysis_jobs_ledger_on_delete` (deleting a job never frees spent or held capacity).
- The postflight fails closed unless every M1 object, and every grant the owner role holds on existing tables, carries
  exactly the designed grantee/privilege set (checked with `aclexplode`), with the designed ownership, memberships,
  policies and function settings.
- M1 is followed by `20261129120000_analysis_jobs_search_path.sql` (AG-WEB-READY-10-P7, forward-only; M1 itself is
  unchanged), which gives every function that runs with the owner role's privileges a trusted search path. See "Trusted
  search path (P7)" below.

## The control row (operator statements, as postgres)

Default after M1: `execution_mode_full_swing = 'sync'`, `admissions_enabled = false`, `dispatch_enabled = false`,
`provider_mode = 'none'`, `legacy_failed_admission = false`. With these values no build changes behaviour: analyses that
have never had a job take today's synchronous path (`sync_mode`).

| Column | Meaning |
|---|---|
| `execution_mode_full_swing` | `sync` (no job: synchronous path) or `queue` (no job: a declared request creates one). An analysis that has ever had a job always goes to admission, whatever the mode. |
| `admissions_enabled` | Creating a job. Replays, complete, stalled and failed-observed answers are unaffected. |
| `dispatch_enabled` | The worker's acquire and dispatch mark. Off holds the queue; jobs and claims are kept. |
| `provider_mode` | `none` (nothing dispatches), `synthetic` (the test adapter), `real` (needs both daily limits; refused otherwise). The worker's adapter must equal it. |
| `legacy_failed_admission` | Queued admission of a failed analysis that never had a job (the `retryOfAttemptId: "legacy"` sentinel). Off pending the owner's decision. |
| `max_open_jobs_per_user`, `max_concurrent_dispatch`, `max_requeues`, `units_full_swing`, `per_user_daily_units`, `global_daily_units` | Limits in units. Numbers are owner decisions; tests use synthetic units. |

Limits are read from the surviving ledger:

- admission counts outstanding reservations (state `reserved`, any age) plus units dispatched in the last 24 h;
- the dispatch mark counts units dispatched in the last 24 h (`dispatched_at`, recorded on the ledger at the mark), so a
  backlog admitted earlier is held (`policy_hold`, a requeue that is not counted) until the window has room.

A dispatch slot (`max_concurrent_dispatch`) is occupied by a claimed job with a live undispatched lease, and by every
ledger row in state `dispatched` or `held`, whether or not its job or account still exists. A dispatched attempt keeps
its slot after its lease expires, until a known terminal outcome or an explicit reconciliation.

## Order of steps (each separately authorized)

1. **M1** (additive). No behaviour change. M1 must be applied before the application: an application without M1 answers
   every full-swing analysis request with 503 (admission cannot be decided; nothing is claimed and no provider is called).
2. **Application** with admission, the declaration header (`X-SwingProAI-Admission: 1`, not a security control), the 202
   path on every surface, the V1 upload reuse on the web upload page and the additive V1 read fields.
3. **Drain:** at least 300 s after the application deploy; retire old deployment URLs; confirm `swingmaster-web` and the
   external model callers are retired or contained. Pre-ENT-1D builds can call the provider even when a database write is
   refused, so they must not be reachable.
4. **Local, then staging fixtures:** `queue` with admissions on and dispatch off; then `provider_mode = 'synthetic'` with
   dispatch on and the synthetic consumer, on disposable fixtures only.
5. **Real worker and provider:** limits set, worker hosting and identity decided (Render is designated but unverified;
   the full service-role key is not recommended), `provider_mode = 'real'`.

## Worker identity (deferred)

Slice 1 has no long-running worker and no database driver. Tests and the local demonstration reach `analysis_worker`
with `SET ROLE` on the disposable stack. How a hosted worker reaches the role (a project-signed JWT with
`grant analysis_worker to authenticator`, or a database login over a private connection) is an owner decision that
needs security review.

Apply P7 before provisioning a direct database identity for the worker. Where the platform allows it, also keep that identity from creating
temporary objects. On Supabase, PUBLIC holds TEMP on the database (`=Tc/postgres`), so denying it to one role means
revoking it from PUBLIC and re-granting it where it is needed. M1's postflight (AJ-POST-2) also requires that
`analysis_worker` has no member other than postgres's implicit ADMIN membership, so a designated worker login needs its
own reviewed migration and test change.

## Reconcile (operator)

A job in `outcome_unknown` (the worker reported no definite answer, or the classifier found a dispatched job whose
lease expired) holds its slot and its spend until reconciled. Inside the ENT-1D operator transaction:

```sql
begin;
select set_config('swingproai.execution_guard', 'operator_override:' || txid_current(), true);
select public.reconcile_analysis_job('<job id>', 'charged');   -- or 'released' when the provider demonstrably did not run
commit;
```

It releases the analysis to `failed` (a dispatched lease is kept as the record), marks the job `reconciled` and settles
the ledger. For a held ledger row whose job is gone (account or analysis deleted after dispatch), the same call settles
the ledger row only. The function refuses to run outside the operator transaction.

Do **not** release a job-bearing analysis with the direct ENT-1D statement: the job would stay `outcome_unknown` and keep
its slot. Never run operator sessions with `session_replication_role = replica`: it skips the delete trigger and the
ledger settlement.

## Retention

Job lineage is retained: a job leaves only with its analysis or account (the `retry_of_job_id` foreign key keeps every
earlier generation a later one names, and the delete trigger refuses a direct delete of the last job of a live
analysis). Ledger rows are never deleted by M1. Retention periods for jobs, client metrics and the ledger are owner
decisions.

## Rollback

- Set `admissions_enabled = false` (new attempts stop; jobs and claims are kept) and/or `dispatch_enabled = false`.
- Setting `execution_mode_full_swing = 'sync'` affects only analyses that never had a job; analyses with a job stay in
  admission, which answers `admission_paused` while admissions are off.
- Completed reports are immutable and remain readable through the existing entitlement checks.
- Drop the trigger or tables only in a separate reviewed migration, after the tables are empty or archived.

## Deviations from ADR v3.4 (recorded for review)

- The per-function `SET swingproai.execution_guard = ''` pin is not permitted to a non-superuser migration role on
  PostgreSQL 17 ("permission denied to set parameter"). Every callable definer function instead refuses to run while an
  override marker is set (`analysis_jobs_refuse_override`); the primary control (the owner role is not on the guard's
  allow-list) is unchanged.
- The read functions take the owner from `request.jwt.claims` (the ADR's claims branch) on every stack, so no grant on
  schema `auth` is needed; a null, empty or malformed subject returns nothing.
- `admit_analysis_job` checks the video binding only when it would create a job: a completed report stays readable if
  its video later becomes unusable, and `sync_mode` reaches today's synchronous path with its own video handling
  unchanged (the ADR's sync-mode "422 for a video not uploaded" difference is not adopted).
- `mark_job_dispatched` returns a typed reason with the job, claim and generation; the worker calls the adapter only on
  `dispatched` for exactly its own job, claim and generation (P2 correction 1).
- The ledger gains `dispatched`, `dispatched_at` and `worker_claim_id`; slots and rolling limits are read from it
  (P2 corrections 2 and 3).
- Per-attempt retention of earlier generations is not supported (lineage is retained; see Retention).
- ADR §11 items 7 and 8: `lib/analysis-execution-claim.ts` (`readExecutionState`) and the result-read authority are
  unchanged; the pages and the V1 read call `read_analysis_job_state(s)` directly through
  `lib/analysis-attempt-precedence.ts` (`readGolferJobState(s)`), on the golfer's own session.
- (P2, superseded by A1) The P2 web upload page did not call V1 authorize and uploaded directly with the owner-bound
  client; A1 uses V1 authorize and its signed transfer (see "AG-WEB-READY-10-P2-A1 corrections").
- The upload identity lives in the page's memory for the current selection. A reload, or choosing the file again, is a
  new deliberate selection with its own identity (the work order: "A new intentional selection gets its own identity").
- `ent1d-mixed-version` and `ent1d-claim-guard` (ADR §11 item 13) are unchanged: their phases need a pre-guard
  database; mixed versions are covered by the new suites and a run-owned check of the pinned route.
- Additions beyond the ADR: the `not_startable` answer (an analysis status no rule covers), `analysis_jobs.worker_id`,
  `analysis_admission_control.legacy_failed_admission` (the legacy sentinel, off), the ledger's `dispatched` state,
  `dispatched_at` and `worker_claim_id`, and `lock_timeout` on admission and every worker function (5 s; 2 s on the
  dispatch mark, the one function that waits on an analysis row while holding the control row, so an admission queued
  behind it never reaches its own timeout).
- The dispatch mark also refuses an expired undispatched claim and recounts live slots under the control lock, and a
  heartbeat never revives an expired undispatched claim (an expired claim's slot may already be in use elsewhere).
- The database result bound checks key sets, types, list lengths, the summary bound and total sizes. Total sizes
  (metrics 64 KiB, result 256 KiB) are database-only limits with no matching TypeScript check; a validated answer
  above them is refused at completion and fails as `save_failed`. Whether the validator should enforce them on both
  paths is an owner decision.
- The full-swing summary bound (`MAX_EXECUTIVE_SUMMARY_CHARS`, 4000) is enforced by the shared validator, so it also
  applies to the synchronous path (ADR §5).
- Every full-swing request (also in `sync` mode) takes the control row lock briefly. An operator transaction must never
  hold that row open. A waiting dispatch mark delays admissions by at most its 2 s lock timeout.
- When acquire's video re-check fails (the video row is no longer the owner's uploaded, canonical object), the attempt
  ends as `video_unusable`, so the golfer sees the upload-again view. A changed analysis binding (owner or video id)
  stays `superseded_binding`.
- A completion retried after its first call committed answers `completed` (same claim, job succeeded).
- The postflight compares grant options too; it does not check grants held by PUBLIC on columns of `users` or
  `swing_videos` beyond the owner role's own designed set (the definer functions use fully qualified, fixed code; their
  search path is `pg_catalog, pg_temp` since P7).
- (P2) No test checked every combination of states for agreement between the admission answer and the status view.
  A1 adds the agreement matrix (sql suite) for the synchronous-claim states, the paused and startable full swing and
  putting; the states it covers agree case for case.

## AG-WEB-READY-10-P2-A1 corrections

- **Attempt identity.** Every admission answer's `attempt` is the attempt the request's own intent was accepted as: the
  initial press (no `retryOfAttemptId`, or the `legacy` sentinel once the analysis has a job) is generation 1; a Retry
  naming attempt X is X's one successor. When the status describes another attempt, the answer also carries it as
  `current` (202 bodies, 409 bodies and the completed 200 body of `POST /api/analyze-swing`). Clients show and retry
  `current ?? attempt`; a 202's `status` describes `current ?? attempt`. A repeat never creates a job: only the initial
  press of an analysis that never had a job, or a Retry naming the latest terminal attempt, can.
- **Admission and the status read agree** case for case: a live synchronous claim (heartbeat within the lease, dispatched
  or not) is `processing` and a press answers in progress; an expired claim that never dispatched, on an analysis that
  never had a job, reads as startable (`idle`, or `paused` while full-swing admissions are paused) because the next
  press takes it over; anything else that is processing without an open job reads `interrupted` and a press answers
  `stalled`. The full-swing pause applies to full swing only (a null family is pre-family full swing); putting reads
  `idle` and keeps its synchronous path whatever the full-swing switches say.
- **Unresolved dispatch.** An attempt in `outcome_unknown` is shown as "result not confirmed yet" with a status read (a
  classified holder's late result settles it once, or reconcile does); the golfer is not told it can't finish. The
  synchronous stall (no interrupted attempt) keeps its record-again guidance.
- **Unavailable status.** A status read that fails, is refused or answers nothing usable is `"unavailable"`, never "no
  work": the saved report and `/swings/<id>` say so and offer only Check status (a reload); the dashboard and Telemetry
  label the row "Status unavailable"; the V1 read answers `execution: "unavailable"` with `attempt: null` (additive; an
  `idle` execution is the confirmed absence of work and keeps the Analyze action). A stored completed report is shown as
  before. Consequence for the order of steps: an application deployed without M1 shows every unfinished swing as
  "Status unavailable" with no Analyze action (M1 first remains required).
- **Web upload through V1 authorize.** The upload page's first transfer of a selection asks `POST /api/v1/uploads/authorize`
  (the page's confirmed Bearer) and sends the clip over the signed resumable (TUS) transfer the answer names: its
  endpoint and short-lived, path-scoped signature, in the contract's 6 MiB chunks, with no Authorization header, no
  cookie and no redirect followed. The page accepts only the endpoint its own project URL implies, the caller's own key,
  this upload id and content type, and no upsert; the transfer address must stay on the endpoint's origin and path. The
  signature lives in page memory for the selection only. A repeat asks V1 finalize first; a transfer left part-way is
  resumed from the server's offset while its signature is usable; a key Storage refuses to sign (already stored) is
  decided by finalize. One upload id per selection, the finalize body (display name, trim, MIME) and the native
  finalize request are unchanged.
- **Local seam.** `SWINGPROAI_LOCAL_LOOPBACK_UPLOAD_ENDPOINT=1` (server-only) lets authorize hand a disposable local
  stack's own loopback endpoint (`http://127.0.0.1:<port>/storage/v1/upload/resumable/sign`) to the page, and only when
  `NEXT_PUBLIC_SUPABASE_URL` is exactly `http://127.0.0.1:<port>`. It changes nothing for a hosted project and is never
  set on a hosted deployment.
- **Storage behaviour of the signed transfer (local storage-api v1.72.1; hosted unverified).** A signature is refused
  for any other key (another golfer's folder or another upload id). Within its lifetime (7200 s), however, the same
  signature could create a second transfer for a key that was already stored and replace its bytes, and of two
  transfers to one key the last to complete is stored. The page always sends the selection's identical bytes, and
  authorize refuses to sign a stored key (finalize then decides), so the stored clip is the selection's clip; but a
  golfer can replace their own finalized object within the lifetime, which adds to the existing time-of-check note
  (finalize proves size and type once): the hosted worker must re-check size and type at download (see below).
- **Custom domain (owner decision).** The hosted endpoint rule is unchanged: authorize derives
  `https://<ref>.storage.supabase.co/...` from a `*.supabase.co` project URL and answers 500 otherwise. The web upload now
  depends on it (P2's direct upload did not), so a custom Supabase domain would stop every web upload until the rule
  supports it. The hosted signed transfer (direct Storage host, cross-origin) is verified only on the local stack.

## Hosted-worker preconditions (not met by slice 1; each needs its own decision)

- **Full-swing media binding.** Apply the media-binding migration before starting a build that reads `storage_version`.
  Retire workers and synchronous handlers that predate the check before enabling real dispatch. Finalization captures
  the private Storage object's version. Both full-swing paths compare it with Storage info and use the matching strong
  ETag on the signed download, then verify the response tag, byte count and Storage version after the body arrives. Configure the worker's `storage` option with
  its approved scoped client. Existing completed reports stay readable. A historical upload without a binding requires a
  fresh upload for real inference. Verify these behaviors on the destination's actual Storage implementation before rollout.
- **Long loads:** the worker sends no heartbeat between acquire and the dispatch mark, so a video load longer than the
  900 s lease is fenced at the mark, and a takeover does not count toward `max_requeues`. Heartbeat during the load or
  bound its time, and count takeovers, before a hosted worker runs.
- **Mark lock timeout:** a dispatch mark that fails with SQLSTATE 55P03 (lock timeout) did not commit; slice 1's worker
  reports it as `dispatch_uncertain` and the live claim keeps its slot until its lease expires (with a cap of 1 the queue
  waits up to 900 s). Treat 55P03 as not committed and requeue.
- **Deletion during a dispatch:** a cascade delete locks the analysis before the job (the reverse of the holder writes;
  PostgreSQL's deadlock detector aborts one side). A heartbeat after the job is deleted returns false and the worker
  aborts the adapter without reporting, so the held ledger row waits for reconcile.
- **Worker identity, Storage identity and the download-before-permission order** (the worker downloads the video before
  asking for dispatch permission) are decided with the hosted worker.

## Trusted search path (P7)

`supabase/migrations/20261129120000_analysis_jobs_search_path.sql` is forward-only. M1 stays byte-identical, and so
does M1's install-time postflight.

- **Trusted lookup order.** P7 sets `search_path = pg_catalog, pg_temp` so the database checks its catalog first.
- **Which functions.**
  - All 24 functions owned by `analysis_jobs_owner`: the 14 SECURITY DEFINER entry points, and the 10 helpers they
    call, whose own `search_path = ''` would otherwise apply inside the definer's context.
  - The two ENT-1D helpers that run inside that context: `ent1d_swing_analysis_execution_guard()`, the BEFORE INSERT
    OR UPDATE trigger on `swing_analysis`, and `ent1d_is_canonical_swing_video_key(text, uuid)`.
  - Not changed:
    - `reconcile_analysis_job` (operator-only SECURITY INVOKER, owned by postgres);
    - the other `swing_analysis` triggers, which fire on INSERT or on columns the owner role cannot update.
- **What else changes.** Nothing. Every body, signature, owner, security mode, grant, membership, trigger binding and
  every other setting is kept. That includes M1's 5 s lock timeouts, the dispatch mark's 2 s, and any setting added
  locally.
- **Authority.** Apply through the normal migration runner, in one transaction. What the file does with that authority:
  - postgres grants itself SET on `analysis_jobs_owner` (`with set true, inherit false`);
  - it changes the 24 functions as that role (`SET LOCAL ROLE`), switches back (`RESET ROLE`) and revokes the grant,
    the same way M1 handled ownership;
  - it changes the two ENT-1D functions, which it owns, directly.
- **Prerequisites, exactly as the preflight checks them** (any one missing stops the file and changes nothing):
  1. `current_user` is `postgres` (P7-PRE-1).
  2. M1 is applied (P7-PRE-2), and the 24 functions are owned by `analysis_jobs_owner` with M1's security modes while
     the two ENT-1D helpers are owned by postgres as SECURITY INVOKER (P7-PRE-3).
  3. Each of the 26 still carries exactly one `search_path` entry, `search_path=""` (P7-PRE-4); a second run therefore
     stops here.
  4. postgres holds a **direct** membership in `analysis_jobs_owner` with ADMIN OPTION (P7-PRE-5): a `pg_auth_members`
     row with role analysis_jobs_owner, member postgres, `admin_option` true. ADMIN held only through another role does
     not count.
     - PostgreSQL 16 and later record that row when a non-superuser with CREATEROLE creates the role, as postgres does in
       M1 on Supabase. The local runs observed it with grantor `supabase_admin`, the bootstrap superuser.
     - If it is missing, a superuser or another direct holder of that ADMIN OPTION must first run
       `GRANT analysis_jobs_owner TO postgres WITH ADMIN TRUE`; on hosted Supabase that means the platform.
     - P7-PRE-5's message also suggests applying the file "as a role that may SET ROLE analysis_jobs_owner". That
       cannot pass, because P7-PRE-1 requires postgres.
  5. One transaction (P7-LOCK-TIMEOUT). Apply it only through the migration runner, which stops on the first error. An
     ad hoc psql session must use `-1 -v ON_ERROR_STOP=1`; otherwise a failed run could leave the ENT-1D helpers
     corrected and the owner's functions unchanged.
- **Checks.**
  - The preflight (P7-PRE-1..5) checks the identity, the transaction, M1's installed owners, security modes and
    settings, and the ADMIN OPTION. It refuses a function whose search path was already changed.
  - The preservation block (P7-POST-1..5) compares a before-snapshot: owners, security modes, bodies, grants, the other
    settings, the memberships and the trigger bindings.
  - The postflight (P7-POST-6..10) checks the corrected state:
    - all 24 owner functions are corrected;
    - both ENT-1D helpers are corrected;
    - reconcile is untouched;
    - the worker's grants in schema `public` (P7-POST-9): among the functions there that PUBLIC cannot execute, the
      worker can execute exactly the nine, and all nine remain executable. A function PUBLIC can execute is skipped
      entirely, even when the worker also holds a grant of its own;
    - neither role has gained a membership, and postgres keeps no SET or INHERIT.
- **What each worker-grant check covers.** They overlap, but none alone is the whole boundary:

  | Check | Covers | Does not cover |
  |---|---|---|
  | M1 AJ-POST-8/9 | The M1 functions: which API roles and the worker can execute them (PUBLIC and inherited included, through `has_function_privilege`) | Functions outside M1 |
  | M1 AJ-POST-26 | Explicit ACL entries naming `analysis_worker` on any table, column or function, in every schema: only the nine functions | Privileges the worker reaches through PUBLIC or an inherited role |
  | P7-POST-9 | Schema `public`: the functions PUBLIC cannot execute | Any function PUBLIC can execute (skipped even when the worker also holds its own grant), other schemas |
  | The test `analysis-jobs.search-path.integration.test.ts` (P8) | The routines the worker can call by name in the schemas it may use (USAGE), PUBLIC and inherited privileges included, with built-in routines (`pg_catalog`, `information_schema`, extension members) separated from application routines. SECURITY DEFINER routines among them, built-in or application, must be exactly the nine, each granted to the worker directly. An application routine reachable only through PUBLIC must be SECURITY INVOKER, so it runs with the worker's own privileges. No operator or cast may run a SECURITY DEFINER routine the worker can execute. The worker may create objects in no schema and must inherit from no role | Built-in SECURITY INVOKER routines are only counted (they run with the worker's own privileges). Trigger and event-trigger functions fire without an EXECUTE check, as part of the statement that fires them. The database TEMP privilege, which every role holds through PUBLIC, is not checked; it is why the definer routines carry a trusted search path. Definer routines in schemas the worker cannot use are not asserted (none on a fresh install). Schema USAGE is checked only when a name is looked up, so such a routine could still run for the worker through a view, a column default, a check or domain constraint, a policy, an index expression, aggregate support, type I/O or an operator estimator; of those paths only operators and casts are asserted |
- **Replaying M1's postflight.** After P7, M1's own postflight no longer matches the live settings, because AJ-POST-4
  pins `search_path=""`. The tests replay it with P7's settings substituted
  (`supabase/tests/app-integration/analysis-jobs-search-path.ts`).
- **Order and rollback.**
  - Apply P7 together with M1, in the same release step, wherever M1 is applied. M1's definer functions are already
    reachable by service_role (admission) and authenticated (the status reads).
  - Apply it in any case before any direct database identity for the worker exists.
  - There is no rollback step. A migration that restored `search_path = ''` would re-open the finding.
- **Keep the bodies fully qualified.** Use schema-qualified application objects in future edits to privileged routines.
- **Not covered by P7; covered by P8.** postgres-owned SECURITY DEFINER functions outside analysis jobs had the same
  path pattern:
  - `handle_new_user()` (`search_path=""`), with the invite-code helpers `auto_assign_coach_invite_code()` and
    `generate_coach_invite_code()` (`search_path=""`);
  - `link_student_to_coach(text)` (`search_path=public`).

  `supabase/migrations/20261130120000_signup_coach_link_search_path.sql` (AG-WEB-READY-10-P8) sets
  `search_path = pg_catalog, pg_temp` on all four:
  - Authority: postgres owns them, so no role switch or membership is needed. Apply it as postgres through the
    migration runner, after P7, in one transaction. An ad hoc psql session must use `-1 -v ON_ERROR_STOP=1`.
  - It refuses (with the runner, or psql with ON_ERROR_STOP, before changing anything):
    - a run outside one transaction (P8-LOCK-TIMEOUT; P8-TXN when the session already had a 3 s lock timeout);
    - another identity (P8-PRE-1);
    - a missing function (P8-PRE-2);
    - another owner or security mode (P8-PRE-3);
    - a search path other than the installed one, so a second run stops here (P8-PRE-4);
    - a body other than the reviewed one, pinned by md5 (P8-PRE-5). A hosted body that differs even slightly stops the
      file before any change; compare the md5s in the file with the target first.
  - It keeps every grant and both trigger bindings: P8-POST-1 rechecks the identity, P8-POST-2 that the before-snapshot
    exists, and P8-POST-3/4 compare it with the result. Its postflight checks:
    - the trusted path on all four (P8-POST-5);
    - that anon cannot execute `link_student_to_coach` directly, through PUBLIC or through an inherited role (P8-POST-6);
    - that authenticated and service_role still can (P8-POST-7);
    - that PUBLIC cannot execute `handle_new_user` (P8-POST-8);
    - the exact trigger bindings (P8-POST-9/10).
  - `auth.uid()`, which the coach link calls, is Supabase-managed and unchanged. It sets no path of its own, so it
    inherits the caller's.
  - What the change protects:
    - the coach link and its use of the database's built-in types;
    - the invite-code generator (SECURITY INVOKER: it runs with the identity of the role write that makes a coach).
    - `handle_new_user()`'s body names no type, so for the signup path the setting is hardening against a later edit.
  - Not changed and recorded for a separate decision: `handle_new_user()` keeps the explicit anon/authenticated EXECUTE
    that Supabase's default privileges gave it. It cannot be called directly (it returns `trigger`), and trigger firing
    does not check EXECUTE.
