-- ============================================================================
-- AG-WEB-READY-10-P7 — trusted search_path for the analysis-jobs privileged path
-- ============================================================================
--
-- Forward-only correction to M1 (20261127120000_analysis_jobs.sql, unchanged).
--
-- Why
-- ---
-- M1's functions pin `search_path = ''`. With that setting PostgreSQL still
-- searches the session's temporary schema FIRST for relation and type names
-- (a schema that is not listed is searched before pg_catalog; see "Writing
-- SECURITY DEFINER Functions Safely" in the PostgreSQL 17 manual). The bodies
-- name built-in types without a schema (uuid, text, jsonb, ...). A session that
-- can create temporary objects and execute one of these functions could shadow
-- such a type with a temporary domain whose CHECK runs its own code, and that
-- code would run with the role the function runs as (analysis_jobs_owner, which
-- owns the job tables and the spend ledger). AG-WEB-READY-10-P6 confirmed this
-- on a disposable stack for a direct database login holding TEMP.
--
-- What changes
-- ------------
-- Only the search_path setting, to `pg_catalog, pg_temp` (pg_temp listed last:
-- searched after pg_catalog for relations and types, never for functions), on
-- every function that can run with analysis_jobs_owner's privileges and pins
-- its own path:
--   - all 24 functions owned by analysis_jobs_owner: the 14 SECURITY DEFINER
--     entry points (admission, the two status reads, the nine worker
--     functions, the two triggers) and the 10 SECURITY INVOKER helpers they
--     call (a helper's own `search_path = ''` would re-open the issue inside
--     the definer's context);
--   - the two ENT-1D SECURITY INVOKER functions that run inside that context:
--     ent1d_swing_analysis_execution_guard() (BEFORE INSERT OR UPDATE trigger
--     on swing_analysis, fired by the definers' updates) and
--     ent1d_is_canonical_swing_video_key(text, uuid) (called by admission and
--     acquire).
-- Unchanged on purpose:
--   - reconcile_analysis_job(uuid, text): SECURITY INVOKER, owned by postgres,
--     executable only by postgres inside the ENT-1D operator transaction; it
--     never runs as another role;
--   - the other swing_analysis triggers (apply_swing_analysis_equipment_snapshot
--     fires on INSERT; guard_swing_analysis_equipment_immutability and
--     guard_swing_analysis_putting_score fire on UPDATE OF columns the owner
--     role cannot update), so they never run in that context.
-- Every other setting (M1's 5 s lock_timeout, the dispatch mark's 2 s, and any
-- existing local setting), every body, signature, owner, security mode, grant,
-- membership and trigger binding is preserved; the checks below fail closed
-- otherwise. The code is fully schema-qualified, so the resolved objects are
-- the same as before for every name pg_temp does not shadow.
--
-- Authority (the M1 convention)
-- -----------------------------
-- Apply as postgres, the normal migration identity. Changing a function's
-- settings requires its owner. The 24 owned by analysis_jobs_owner are changed
-- as that role: postgres grants itself SET on analysis_jobs_owner (it holds
-- the implicit ADMIN OPTION from creating the role in M1), switches to it with
-- SET LOCAL ROLE, changes them, switches back and revokes the grant, exactly as
-- M1 handled ownership. The two ENT-1D functions are owned by postgres. If
-- postgres lacks that ADMIN OPTION the preflight stops with P7-PRE-5.
--
-- This migration contains no transaction control; the runner owns the
-- transaction.

set local lock_timeout = '3s';

do $lock_timeout$
begin
  if pg_catalog.current_setting('lock_timeout') <> '3s' then
    raise exception 'P7-LOCK-TIMEOUT: lock_timeout is %, expected 3s; apply this file inside one transaction.',
      pg_catalog.current_setting('lock_timeout');
  end if;
end;
$lock_timeout$;

-- ── Preflight and before-snapshot ───────────────────────────────────────────
do $preflight$
declare
  v_owner_fns text[] := array[
    'analysis_metrics_values_ok(jsonb)', 'analysis_jobs_refuse_override()', 'analysis_jobs_attempt_json(public.analysis_jobs)',
    'analysis_jobs_reply(text,public.analysis_jobs,public.analysis_jobs)', 'analysis_jobs_view(uuid,uuid)', 'analysis_jobs_caller()',
    'analysis_jobs_usage(uuid,boolean)', 'analysis_jobs_live_slots()', 'analysis_result_ok(jsonb)',
    'analysis_jobs_settle_orphan(uuid,uuid,text,text)', 'admit_analysis_job(uuid,uuid,boolean,text,jsonb)',
    'read_analysis_job_state(uuid)', 'read_analysis_job_states(uuid[])', 'acquire_analysis_job(text,text)',
    'mark_job_dispatched(uuid,uuid,text)', 'heartbeat_analysis_job(uuid,uuid)', 'requeue_undispatched_job(uuid,uuid,boolean)',
    'complete_analysis_job(uuid,uuid,jsonb)', 'fail_analysis_job(uuid,uuid,text)', 'mark_job_outcome_unknown(uuid,uuid)',
    'cancel_ineligible_job(uuid,uuid)', 'classify_stalled_jobs()', 'analysis_jobs_claim_guard()', 'analysis_jobs_ledger_on_delete()'];
  v_definer text[] := array[
    'admit_analysis_job(uuid,uuid,boolean,text,jsonb)', 'read_analysis_job_state(uuid)', 'read_analysis_job_states(uuid[])',
    'acquire_analysis_job(text,text)', 'mark_job_dispatched(uuid,uuid,text)', 'heartbeat_analysis_job(uuid,uuid)',
    'requeue_undispatched_job(uuid,uuid,boolean)', 'complete_analysis_job(uuid,uuid,jsonb)', 'fail_analysis_job(uuid,uuid,text)',
    'mark_job_outcome_unknown(uuid,uuid)', 'cancel_ineligible_job(uuid,uuid)', 'classify_stalled_jobs()',
    'analysis_jobs_claim_guard()', 'analysis_jobs_ledger_on_delete()'];
  v_ent1d text[] := array['ent1d_swing_analysis_execution_guard()', 'ent1d_is_canonical_swing_video_key(text,uuid)'];
  v_owner oid := (select oid from pg_catalog.pg_roles where rolname = 'analysis_jobs_owner');
  v_pg oid := (select oid from pg_catalog.pg_roles where rolname = 'postgres');
  f text;
  v_fn oid;
  v_snap jsonb := '{}'::jsonb;
begin
  if current_user <> 'postgres' then
    raise exception 'P7-PRE-1: apply as postgres (current_user is %).', current_user;
  end if;
  if v_owner is null or pg_catalog.to_regclass('public.analysis_jobs') is null then
    raise exception 'P7-PRE-2: M1 (20261127120000_analysis_jobs) is not applied.';
  end if;
  foreach f in array v_owner_fns || v_ent1d loop
    v_fn := pg_catalog.to_regprocedure('public.' || f);
    if v_fn is null then
      raise exception 'P7-PRE-2: public.% is missing.', f;
    end if;
    if not exists (select 1 from pg_catalog.pg_proc p where p.oid = v_fn
                    and p.proowner = case when f = any(v_ent1d) then v_pg else v_owner end
                    and p.prosecdef = (f = any(v_definer))) then
      raise exception 'P7-PRE-3: public.% does not have the owner and security mode M1/ENT-1D installed.', f;
    end if;
    if (select pg_catalog.count(*) from pg_catalog.pg_proc p, pg_catalog.unnest(p.proconfig) c
         where p.oid = v_fn and c like 'search\_path=%') <> 1
       or not exists (select 1 from pg_catalog.pg_proc p where p.oid = v_fn and 'search_path=""' = any(p.proconfig)) then
      raise exception 'P7-PRE-4: public.% does not carry the installed search_path="" setting; refusing to overwrite a changed setting.', f;
    end if;
    v_snap := v_snap || pg_catalog.jsonb_build_object(f, (
      select pg_catalog.jsonb_build_object(
               'owner', p.proowner::regrole::text, 'secdef', p.prosecdef, 'volatile', p.provolatile, 'strict', p.proisstrict,
               'leakproof', p.proleakproof, 'parallel', p.proparallel, 'rettype', p.prorettype::regtype::text,
               'retset', p.proretset, 'args', pg_catalog.pg_get_function_identity_arguments(p.oid), 'lang', p.prolang,
               'src', pg_catalog.md5(p.prosrc), 'acl', coalesce(p.proacl::text, 'default'),
               'other_settings', coalesce((select pg_catalog.jsonb_agg(c order by c) from pg_catalog.unnest(p.proconfig) c
                                            where c not like 'search\_path=%'), '[]'::jsonb))
        from pg_catalog.pg_proc p where p.oid = v_fn));
  end loop;
  if not exists (select 1 from pg_catalog.pg_auth_members m where m.roleid = v_owner and m.member = v_pg and m.admin_option) then
    raise exception 'P7-PRE-5: postgres holds no ADMIN OPTION on analysis_jobs_owner, so it cannot change the owner''s functions. '
                    'Prerequisite: a role with ADMIN OPTION on analysis_jobs_owner must grant it to postgres (or apply this file as a role that may SET ROLE analysis_jobs_owner).';
  end if;
  v_snap := v_snap || pg_catalog.jsonb_build_object('__memberships', (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(m.roleid::regrole::text, m.member::regrole::text, m.grantor::regrole::text,
                                                                       m.admin_option, m.inherit_option, m.set_option) order by 1, 2, 3), '[]'::jsonb)
      from pg_catalog.pg_auth_members m
     where m.roleid in (v_owner, (select oid from pg_catalog.pg_roles where rolname = 'analysis_worker'))
        or m.member in (v_owner, (select oid from pg_catalog.pg_roles where rolname = 'analysis_worker'))));
  v_snap := v_snap || pg_catalog.jsonb_build_object('__triggers', (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.tgrelid::regclass::text, t.tgname, t.tgfoid::regprocedure::text,
                                                                       t.tgenabled, t.tgtype) order by 1, 2), '[]'::jsonb)
      from pg_catalog.pg_trigger t where not t.tgisinternal
       and t.tgrelid in ('public.swing_analysis'::regclass, 'public.analysis_jobs'::regclass, 'public.analysis_spend_ledger'::regclass,
                         'public.analysis_admission_control'::regclass)));
  perform pg_catalog.set_config('swingproai.p7_before', v_snap::text, true);
end;
$preflight$;

-- ── The change ──────────────────────────────────────────────────────────────
grant analysis_jobs_owner to postgres with set true, inherit false;
set local role analysis_jobs_owner;

alter function public.analysis_metrics_values_ok(jsonb) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_refuse_override() set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_attempt_json(public.analysis_jobs) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_reply(text, public.analysis_jobs, public.analysis_jobs) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_view(uuid, uuid) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_caller() set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_usage(uuid, boolean) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_live_slots() set search_path = pg_catalog, pg_temp;
alter function public.analysis_result_ok(jsonb) set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_settle_orphan(uuid, uuid, text, text) set search_path = pg_catalog, pg_temp;
alter function public.admit_analysis_job(uuid, uuid, boolean, text, jsonb) set search_path = pg_catalog, pg_temp;
alter function public.read_analysis_job_state(uuid) set search_path = pg_catalog, pg_temp;
alter function public.read_analysis_job_states(uuid[]) set search_path = pg_catalog, pg_temp;
alter function public.acquire_analysis_job(text, text) set search_path = pg_catalog, pg_temp;
alter function public.mark_job_dispatched(uuid, uuid, text) set search_path = pg_catalog, pg_temp;
alter function public.heartbeat_analysis_job(uuid, uuid) set search_path = pg_catalog, pg_temp;
alter function public.requeue_undispatched_job(uuid, uuid, boolean) set search_path = pg_catalog, pg_temp;
alter function public.complete_analysis_job(uuid, uuid, jsonb) set search_path = pg_catalog, pg_temp;
alter function public.fail_analysis_job(uuid, uuid, text) set search_path = pg_catalog, pg_temp;
alter function public.mark_job_outcome_unknown(uuid, uuid) set search_path = pg_catalog, pg_temp;
alter function public.cancel_ineligible_job(uuid, uuid) set search_path = pg_catalog, pg_temp;
alter function public.classify_stalled_jobs() set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_claim_guard() set search_path = pg_catalog, pg_temp;
alter function public.analysis_jobs_ledger_on_delete() set search_path = pg_catalog, pg_temp;

reset role;

alter function public.ent1d_swing_analysis_execution_guard() set search_path = pg_catalog, pg_temp;
alter function public.ent1d_is_canonical_swing_video_key(text, uuid) set search_path = pg_catalog, pg_temp;

revoke analysis_jobs_owner from postgres;

-- ── Preservation (fails closed): only search_path changed ───────────────────
do $p7_preserved$
declare
  v_before jsonb := nullif(pg_catalog.current_setting('swingproai.p7_before', true), '')::jsonb;
  v_owner oid := (select oid from pg_catalog.pg_roles where rolname = 'analysis_jobs_owner');
  v_worker oid := (select oid from pg_catalog.pg_roles where rolname = 'analysis_worker');
  f text;
  v_now jsonb;
begin
  if current_user <> 'postgres' then
    raise exception 'P7-POST-1: the session did not return to postgres (current_user is %).', current_user;
  end if;
  if v_before is null then
    raise exception 'P7-POST-2: the before-snapshot is missing; apply the whole file in one transaction.';
  end if;
  for f in select k from pg_catalog.jsonb_object_keys(v_before) k where k not like '\_\_%' loop
    v_now := (select pg_catalog.jsonb_build_object(
                       'owner', p.proowner::regrole::text, 'secdef', p.prosecdef, 'volatile', p.provolatile, 'strict', p.proisstrict,
                       'leakproof', p.proleakproof, 'parallel', p.proparallel, 'rettype', p.prorettype::regtype::text,
                       'retset', p.proretset, 'args', pg_catalog.pg_get_function_identity_arguments(p.oid), 'lang', p.prolang,
                       'src', pg_catalog.md5(p.prosrc), 'acl', coalesce(p.proacl::text, 'default'),
                       'other_settings', coalesce((select pg_catalog.jsonb_agg(c order by c) from pg_catalog.unnest(p.proconfig) c
                                                    where c not like 'search\_path=%'), '[]'::jsonb))
                from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.' || f));
    if v_now is distinct from v_before -> f then
      raise exception 'P7-POST-3: public.% changed beyond its search_path (before %, after %).', f, v_before -> f, v_now;
    end if;
  end loop;
  if (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(m.roleid::regrole::text, m.member::regrole::text, m.grantor::regrole::text,
                                                                         m.admin_option, m.inherit_option, m.set_option) order by 1, 2, 3), '[]'::jsonb)
        from pg_catalog.pg_auth_members m
       where m.roleid in (v_owner, v_worker) or m.member in (v_owner, v_worker)) is distinct from v_before -> '__memberships' then
    raise exception 'P7-POST-4: the memberships of analysis_jobs_owner or analysis_worker changed (the temporary grant was not removed?).';
  end if;
  if (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.tgrelid::regclass::text, t.tgname, t.tgfoid::regprocedure::text,
                                                                         t.tgenabled, t.tgtype) order by 1, 2), '[]'::jsonb)
        from pg_catalog.pg_trigger t where not t.tgisinternal
         and t.tgrelid in ('public.swing_analysis'::regclass, 'public.analysis_jobs'::regclass, 'public.analysis_spend_ledger'::regclass,
                           'public.analysis_admission_control'::regclass)) is distinct from v_before -> '__triggers' then
    raise exception 'P7-POST-5: a trigger on the job tables or swing_analysis changed.';
  end if;
  perform pg_catalog.set_config('swingproai.p7_before', '', true);
end;
$p7_preserved$;

-- ── Postflight (fails closed): the corrected state ──────────────────────────
do $p7_postflight$
declare
  v_owner oid := (select oid from pg_catalog.pg_roles where rolname = 'analysis_jobs_owner');
  v_worker oid := (select oid from pg_catalog.pg_roles where rolname = 'analysis_worker');
  v_pg oid := (select oid from pg_catalog.pg_roles where rolname = 'postgres');
  v_worker_fns text[] := array[
    'acquire_analysis_job(text,text)', 'mark_job_dispatched(uuid,uuid,text)', 'heartbeat_analysis_job(uuid,uuid)',
    'requeue_undispatched_job(uuid,uuid,boolean)', 'complete_analysis_job(uuid,uuid,jsonb)', 'fail_analysis_job(uuid,uuid,text)',
    'mark_job_outcome_unknown(uuid,uuid)', 'cancel_ineligible_job(uuid,uuid)', 'classify_stalled_jobs()'];
  v_count bigint;
  v_bad text;
begin
  -- every function analysis_jobs_owner owns runs with the trusted path, and there are exactly 24
  select pg_catalog.count(*), pg_catalog.string_agg(p.oid::regprocedure::text, ', ') filter (
           where (select pg_catalog.count(*) from pg_catalog.unnest(p.proconfig) c where c like 'search\_path=%') <> 1
              or not ('search_path=pg_catalog, pg_temp' = any(coalesce(p.proconfig, '{}'))))
    into v_count, v_bad
    from pg_catalog.pg_proc p where p.proowner = v_owner;
  if v_count <> 24 or v_bad is not null then
    raise exception 'P7-POST-6: analysis_jobs_owner owns % functions (expected 24); without the trusted search_path: %.', v_count, coalesce(v_bad, 'none');
  end if;
  if exists (select 1 from pg_catalog.pg_proc p
              where p.oid in (pg_catalog.to_regprocedure('public.ent1d_swing_analysis_execution_guard()'),
                              pg_catalog.to_regprocedure('public.ent1d_is_canonical_swing_video_key(text,uuid)'))
                and (p.proowner <> v_pg or p.prosecdef
                     or (select pg_catalog.count(*) from pg_catalog.unnest(p.proconfig) c where c like 'search\_path=%') <> 1
                     or not ('search_path=pg_catalog, pg_temp' = any(coalesce(p.proconfig, '{}'))))) then
    raise exception 'P7-POST-7: the two ENT-1D helpers must be owned by postgres, SECURITY INVOKER, with search_path=pg_catalog, pg_temp.';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.reconcile_analysis_job(uuid,text)')
                and (p.proowner <> v_pg or p.prosecdef or not ('search_path=""' = any(coalesce(p.proconfig, '{}'))))) then
    raise exception 'P7-POST-8: reconcile_analysis_job must be untouched (postgres, SECURITY INVOKER, search_path="").';
  end if;
  -- the worker's grant boundary: exactly the nine worker functions, nothing inherited, no other membership
  select pg_catalog.string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and pg_catalog.has_function_privilege(v_worker, p.oid, 'EXECUTE')
     and not exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')
     and p.oid <> all(array(select pg_catalog.to_regprocedure('public.' || f) from pg_catalog.unnest(v_worker_fns) f));
  if v_bad is not null then
    raise exception 'P7-POST-9: analysis_worker can execute functions outside its nine: %.', v_bad;
  end if;
  if (select pg_catalog.count(*) from pg_catalog.unnest(v_worker_fns) f
       where not pg_catalog.has_function_privilege(v_worker, pg_catalog.to_regprocedure('public.' || f), 'EXECUTE')) <> 0 then
    raise exception 'P7-POST-9: analysis_worker lost a worker function.';
  end if;
  if exists (select 1 from pg_catalog.pg_auth_members m where m.member in (v_owner, v_worker))
     or exists (select 1 from pg_catalog.pg_auth_members m where m.roleid = v_owner and m.member = v_pg and (m.set_option or m.inherit_option)) then
    raise exception 'P7-POST-10: analysis_jobs_owner/analysis_worker gained a membership, or postgres kept SET/INHERIT on analysis_jobs_owner.';
  end if;
  raise notice 'P7: trusted search_path on 26 functions; applied by session_user %, current_user %.', session_user, current_user;
end;
$p7_postflight$;
