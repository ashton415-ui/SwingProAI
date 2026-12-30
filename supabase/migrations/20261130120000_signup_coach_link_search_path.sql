-- ============================================================================
-- AG-WEB-READY-10-P8 — trusted search_path for the signup and coach-link functions
-- ============================================================================
--
-- Forward-only. No earlier migration is changed.
--
-- Why
-- ---
-- A SECURITY DEFINER function, and any helper that runs inside one, must not
-- let the calling session decide what its names mean. With `search_path = ''`
-- or `search_path = public`, PostgreSQL still searches the session's temporary
-- schema FIRST for relation and type names (a schema that is not listed is
-- searched before pg_catalog; see "Writing SECURITY DEFINER Functions Safely" in
-- the PostgreSQL 17 manual). AG-WEB-READY-10-P7 fixed this for the analysis-jobs
-- functions and recorded these two postgres-owned SECURITY DEFINER paths as the
-- remaining ones:
--   - public.link_student_to_coach(text): the signed-in golfer's RPC that
--     accepts a coach's invite code (runs as postgres). Its body declares uuid,
--     text and jsonb values and calls auth.uid(), a Supabase-managed SECURITY
--     INVOKER function with no own search_path that casts to uuid and jsonb
--     without a schema; it inherits the calling function's path. A session's
--     temporary type of one of those names was used inside it, as postgres
--     (AG-WEB-READY-10-P8 probe, before this migration).
--   - public.handle_new_user(): the AFTER INSERT trigger on auth.users that
--     creates the golfer's public.users profile (runs as postgres). Its body
--     names no type, so today nothing in it resolves through the temporary
--     schema; the setting is hardening against a later edit. Its insert fires
--     trg_auto_assign_coach_invite_code (BEFORE INSERT OR UPDATE OF role on
--     public.users), so auto_assign_coach_invite_code() (SECURITY INVOKER) runs
--     inside the signup as postgres; it calls generate_coach_invite_code() only
--     for a coach row, which a signup never creates (role defaults to golfer).
--   - auto_assign_coach_invite_code() and generate_coach_invite_code(): SECURITY
--     INVOKER helpers that run with their caller's identity; the generator's
--     text values resolved through the temporary schema (probe, before this
--     migration). Role writes that make a coach are server-only (service_role).
--
-- What changes
-- ------------
-- Only the search_path setting of these four functions, to `pg_catalog, pg_temp`
-- (pg_temp listed last: searched after pg_catalog for relations and types, never
-- for functions):
--   handle_new_user()                 search_path=""     -> pg_catalog, pg_temp
--   link_student_to_coach(text)       search_path=public -> pg_catalog, pg_temp
--   auto_assign_coach_invite_code()   search_path=""     -> pg_catalog, pg_temp
--   generate_coach_invite_code()      search_path=""     -> pg_catalog, pg_temp
-- No body is rewritten: every relation and function these bodies name outside
-- pg_catalog is already schema-qualified (public.users,
-- public.coach_student_relationships, public.generate_coach_invite_code(),
-- auth.uid()); the remaining names (text, uuid, jsonb, int, upper, trim, substr,
-- floor, random, length, now, jsonb_build_object) are pg_catalog's. The preflight
-- pins each body to the reviewed text (md5), so a different body stops the
-- migration instead of running under a new path unreviewed.
-- Kept exactly: bodies, signatures, owners (postgres), security modes, every
-- existing EXECUTE grant (anon still cannot execute link_student_to_coach),
-- profile defaults, invite-code normalisation and generation, relationship
-- transitions, and both trigger bindings. auth.uid() is not changed.
--
-- Authority
-- ---------
-- Apply as postgres, the normal migration identity, which owns all four
-- functions (changing a function's settings requires its owner). If another role
-- owns one of them, the preflight stops (P8-PRE-3) and names it.
--
-- This migration contains no transaction control; the runner owns the
-- transaction. Apply it only through the migration runner, or ad hoc with
-- `psql -1 -v ON_ERROR_STOP=1`: outside one transaction the first check below
-- stops it (P8-LOCK-TIMEOUT, or P8-TXN when the session already had a 3 s lock
-- timeout), and only ON_ERROR_STOP keeps later statements from running.

set local lock_timeout = '3s';
-- transaction-local marker: it survives to the next statement only inside one transaction
select pg_catalog.set_config('swingproai.p8_txn', 'on', true);

do $lock_timeout$
begin
  if pg_catalog.current_setting('lock_timeout') <> '3s' then
    raise exception 'P8-LOCK-TIMEOUT: lock_timeout is %, expected 3s; apply this file inside one transaction.',
      pg_catalog.current_setting('lock_timeout');
  end if;
  if pg_catalog.current_setting('swingproai.p8_txn', true) is distinct from 'on' then
    raise exception 'P8-TXN: not inside one transaction; apply this file through the migration runner or psql -1 -v ON_ERROR_STOP=1.';
  end if;
end;
$lock_timeout$;

-- ── Preflight and before-snapshot ───────────────────────────────────────────
do $preflight$
declare
  -- signature, SECURITY DEFINER?, installed search_path entry, md5 of the reviewed body
  v_fns text[][] := array[
    array['handle_new_user()',               'true',  'search_path=""',     '3437816cf64e3e98f35075c8bd79689a'],
    array['link_student_to_coach(text)',     'true',  'search_path=public', '57faf54e69c968a39b45deb4433294f1'],
    array['auto_assign_coach_invite_code()', 'false', 'search_path=""',     'db609840ed87190ea460bf058c4ef326'],
    array['generate_coach_invite_code()',    'false', 'search_path=""',     'e7bfb38fdc05b7d4aa85b45b1155ed32']];
  v_pg oid := (select oid from pg_catalog.pg_roles where rolname = 'postgres');
  i int;
  f text;
  v_fn oid;
  v_snap jsonb := '{}'::jsonb;
begin
  if current_user <> 'postgres' then
    raise exception 'P8-PRE-1: apply as postgres (current_user is %).', current_user;
  end if;
  for i in 1 .. pg_catalog.array_length(v_fns, 1) loop
    f := v_fns[i][1];
    v_fn := pg_catalog.to_regprocedure('public.' || f);
    if v_fn is null then
      raise exception 'P8-PRE-2: public.% is missing.', f;
    end if;
    if not exists (select 1 from pg_catalog.pg_proc p where p.oid = v_fn and p.proowner = v_pg and p.prosecdef = (v_fns[i][2] = 'true')) then
      raise exception 'P8-PRE-3: public.% must be owned by postgres with its installed security mode (SECURITY DEFINER = %); found owner %. Only its owner can change its settings.',
        f, v_fns[i][2], (select p.proowner::regrole::text from pg_catalog.pg_proc p where p.oid = v_fn);
    end if;
    if (select pg_catalog.count(*) from pg_catalog.pg_proc p, pg_catalog.unnest(p.proconfig) c
         where p.oid = v_fn and c like 'search\_path=%') <> 1
       or not exists (select 1 from pg_catalog.pg_proc p where p.oid = v_fn and v_fns[i][3] = any(p.proconfig)) then
      raise exception 'P8-PRE-4: public.% does not carry its installed % setting; refusing to overwrite a changed setting.', f, v_fns[i][3];
    end if;
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = v_fn) <> v_fns[i][4] then
      raise exception 'P8-PRE-5: the body of public.% is not the reviewed body (md5 %); review its name qualification before changing its search_path.', f, v_fns[i][4];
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
  v_snap := v_snap || pg_catalog.jsonb_build_object('__triggers', (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.tgrelid::regclass::text, t.tgname, t.tgfoid::regprocedure::text,
                                                                       t.tgenabled, t.tgtype, t.tgattr::text, coalesce(pg_catalog.pg_get_triggerdef(t.oid), ''))
                                         order by t.tgrelid::regclass::text, t.tgname), '[]'::jsonb)
      from pg_catalog.pg_trigger t where not t.tgisinternal
       and t.tgfoid in (pg_catalog.to_regprocedure('public.handle_new_user()'), pg_catalog.to_regprocedure('public.auto_assign_coach_invite_code()'))));
  perform pg_catalog.set_config('swingproai.p8_before', v_snap::text, true);
end;
$preflight$;

-- ── The change (postgres owns all four) ─────────────────────────────────────
alter function public.handle_new_user() set search_path = pg_catalog, pg_temp;
alter function public.link_student_to_coach(text) set search_path = pg_catalog, pg_temp;
alter function public.auto_assign_coach_invite_code() set search_path = pg_catalog, pg_temp;
alter function public.generate_coach_invite_code() set search_path = pg_catalog, pg_temp;

-- ── Preservation (fails closed): only search_path changed ───────────────────
do $p8_preserved$
declare
  v_before jsonb := nullif(pg_catalog.current_setting('swingproai.p8_before', true), '')::jsonb;
  f text;
  v_now jsonb;
begin
  if current_user <> 'postgres' then
    raise exception 'P8-POST-1: current_user is % (expected postgres).', current_user;
  end if;
  if v_before is null then
    raise exception 'P8-POST-2: the before-snapshot is missing; apply the whole file in one transaction.';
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
      raise exception 'P8-POST-3: public.% changed beyond its search_path (before %, after %).', f, v_before -> f, v_now;
    end if;
  end loop;
  if (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.tgrelid::regclass::text, t.tgname, t.tgfoid::regprocedure::text,
                                                                         t.tgenabled, t.tgtype, t.tgattr::text, coalesce(pg_catalog.pg_get_triggerdef(t.oid), ''))
                                           order by t.tgrelid::regclass::text, t.tgname), '[]'::jsonb)
        from pg_catalog.pg_trigger t where not t.tgisinternal
         and t.tgfoid in (pg_catalog.to_regprocedure('public.handle_new_user()'), pg_catalog.to_regprocedure('public.auto_assign_coach_invite_code()')))
     is distinct from v_before -> '__triggers' then
    raise exception 'P8-POST-4: a trigger binding of handle_new_user or auto_assign_coach_invite_code changed.';
  end if;
  perform pg_catalog.set_config('swingproai.p8_before', '', true);
end;
$p8_preserved$;

-- ── Postflight (fails closed): the corrected state and the access contract ──
do $p8_postflight$
declare
  v_link oid := pg_catalog.to_regprocedure('public.link_student_to_coach(text)');
  v_signup oid := pg_catalog.to_regprocedure('public.handle_new_user()');
  v_auto oid := pg_catalog.to_regprocedure('public.auto_assign_coach_invite_code()');
  v_gen oid := pg_catalog.to_regprocedure('public.generate_coach_invite_code()');
  v_bad text;
begin
  select pg_catalog.string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_catalog.pg_proc p
   where p.oid in (v_link, v_signup, v_auto, v_gen)
     and ((select pg_catalog.count(*) from pg_catalog.unnest(p.proconfig) c where c like 'search\_path=%') <> 1
          or not ('search_path=pg_catalog, pg_temp' = any(coalesce(p.proconfig, '{}'))));
  if v_bad is not null or (select pg_catalog.count(*) from pg_catalog.pg_proc p where p.oid in (v_link, v_signup, v_auto, v_gen)) <> 4 then
    raise exception 'P8-POST-5: without the trusted search_path: %.', coalesce(v_bad, 'a function is missing');
  end if;
  -- the coach-link RPC: signed-in golfers (and the server) only. has_function_privilege counts PUBLIC grants and
  -- every role anon inherits from, so this also refuses an inherited or PUBLIC route.
  if pg_catalog.has_function_privilege('anon', v_link, 'EXECUTE')
     or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                 where p.oid = v_link and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'P8-POST-6: anon (directly, through PUBLIC or through an inherited role) can execute link_student_to_coach.';
  end if;
  if not pg_catalog.has_function_privilege('authenticated', v_link, 'EXECUTE') or not pg_catalog.has_function_privilege('service_role', v_link, 'EXECUTE') then
    raise exception 'P8-POST-7: authenticated and service_role must still execute link_student_to_coach.';
  end if;
  -- the signup trigger function keeps its PUBLIC revoke (it only ever runs as the auth.users trigger)
  if exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
              where p.oid = v_signup and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'P8-POST-8: PUBLIC can execute handle_new_user.';
  end if;
  -- both trigger bindings: signup AFTER INSERT row trigger on auth.users; invite code BEFORE INSERT OR UPDATE OF role on public.users
  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created' and t.tgfoid = v_signup and t.tgenabled = 'O'
                    and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 0 and (t.tgtype & 4) = 4 and (t.tgtype & 8) = 0 and (t.tgtype & 16) = 0) then
    raise exception 'P8-POST-9: on_auth_user_created is not the enabled AFTER INSERT row trigger calling handle_new_user.';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'public.users'::regclass and t.tgname = 'trg_auto_assign_coach_invite_code' and t.tgfoid = v_auto and t.tgenabled = 'O'
                    and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 8) = 0 and (t.tgtype & 16) = 16
                    and t.tgattr::text = (select a.attnum::text from pg_catalog.pg_attribute a where a.attrelid = 'public.users'::regclass and a.attname = 'role')) then
    raise exception 'P8-POST-10: trg_auto_assign_coach_invite_code is not the enabled BEFORE INSERT OR UPDATE OF role row trigger calling auto_assign_coach_invite_code.';
  end if;
  raise notice 'P8: trusted search_path on 4 functions; applied by session_user %, current_user %.', session_user, current_user;
end;
$p8_postflight$;
