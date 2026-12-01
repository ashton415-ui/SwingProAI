-- ============================================================================
-- AG-WEB-READY-10-P13 — a coach creates one lesson plan for a connected golfer
-- ============================================================================
--
-- Forward-only. Adds ONE function. No table, column, row, policy, table grant or
-- existing function is changed.
--
-- Why
-- ---
-- SEC-COACH1 (20260928124321) revoked INSERT, UPDATE and DELETE on
-- public.lesson_plans (and on both relationship tables) from anon and
-- authenticated, and nothing else writes lesson_plans, so a signed-in coach could
-- not create a lesson at all (AG-WEB-READY-10-P12 observed it at runtime). This
-- function is the single, narrow path that lets a coach create one lesson for a
-- golfer who has accepted that coach's invite. The direct-write closure stays.
--
-- Contract: public.create_coach_lesson_plan(p_lesson_id uuid, p_golfer_id uuid,
--                                           p_title text, p_instructions text)
--           returns jsonb {outcome, lesson_id?}
--   * Identity. The coach is auth.uid() — never an argument. The caller must be a
--     coach in public.users.role, which browser roles cannot write (ENTITLEMENT
--     WRITE AUTHORITY, 20260926200538, revoked their INSERT/UPDATE on
--     public.users and PRICING1, 20261009202013, kept it so; role changes are
--     server-only).
--   * Eligibility. An ACTIVE public.coach_student_relationships row for
--     (coach, golfer): the golfer accepted this coach's invite through
--     link_student_to_coach. A coach_golfer_relationships entry (the legacy
--     roster) or a pending, inactive or removed invite row confers no right.
--   * Atomicity. The eligibility check and the insert run in this one call's
--     transaction, and the relationship row is locked FOR SHARE until it ends: a
--     concurrent change to that row waits, and a change committed first is seen.
--   * Validation. Title: 1..120 characters after trimming, no control characters
--     and no invisible or text-direction format characters (zero-width space,
--     word joiner, byte-order mark, LRM/RLM/ALM, bidi embeddings, overrides and
--     isolates). Instructions: 1..4000 characters after trimming (inner line
--     breaks kept), no bidi embeddings, overrides or isolates. The recipient must
--     be given and must not be the coach.
--   * One lesson per draft. p_lesson_id is the form's draft id. A repeated save of
--     the same draft (a second click, a lost reply, a retry) returns the lesson
--     already saved and never inserts a second row. The draft is looked up only
--     among the caller's OWN lessons, so whether another coach's lesson id exists
--     is never revealed to a caller who is not connected to the golfer; a draft
--     id that belongs to any other lesson is refused at insert time.
--   * Outcomes: created, already_saved, not_authenticated, not_coach,
--     not_connected, invalid_request, invalid_title, invalid_instructions,
--     conflict. Nothing about another account's lesson or relationship is returned.
--   * Hardening (the P7/P8 conventions): SECURITY DEFINER, owner postgres,
--     search_path = pg_catalog, pg_temp, every non-catalog name schema-qualified.
--   * EXECUTE: authenticated only. PUBLIC, anon and service_role are revoked
--     explicitly, because Supabase's default privileges grant new public
--     functions to all three.
--
-- Unchanged and proved by the postflight: the privileges of anon and
-- authenticated on lesson_plans, coach_student_relationships and
-- coach_golfer_relationships (no browser-role writes), every policy on those
-- tables and on public.users, and link_student_to_coach.
--
-- This migration contains no transaction control; the runner owns the
-- transaction. Apply it only through the migration runner, or ad hoc with
-- `psql -1 -v ON_ERROR_STOP=1`.

set local lock_timeout = '3s';
-- transaction-local marker: it survives to the next statement only inside one transaction
select pg_catalog.set_config('swingproai.p13_txn', 'on', true);

do $p13_txn$
begin
  if pg_catalog.current_setting('lock_timeout') <> '3s' then
    raise exception 'P13-LOCK-TIMEOUT: lock_timeout is %, expected 3s; apply this file inside one transaction.',
      pg_catalog.current_setting('lock_timeout');
  end if;
  if pg_catalog.current_setting('swingproai.p13_txn', true) is distinct from 'on' then
    raise exception 'P13-TXN: not inside one transaction; apply this file through the migration runner or psql -1 -v ON_ERROR_STOP=1.';
  end if;
end;
$p13_txn$;

-- ── Preflight and before-snapshot ───────────────────────────────────────────
do $p13_preflight$
declare
  v_tables text[] := array['public.lesson_plans', 'public.coach_student_relationships', 'public.coach_golfer_relationships'];
  v_t text;
  v_role text;
  v_priv text;
  v_snap jsonb;
begin
  if current_user <> 'postgres' then
    raise exception 'P13-PRE-1: apply as postgres (current_user is %).', current_user;
  end if;
  if exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'create_coach_lesson_plan') then
    raise exception 'P13-PRE-2: public.create_coach_lesson_plan already exists; this migration only creates it.';
  end if;
  -- the columns the function reads and writes
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute a
       where not a.attisdropped and a.attnum > 0
         and ((a.attrelid = 'public.lesson_plans'::regclass and a.attname in ('id', 'coach_id', 'golfer_id', 'title', 'description', 'status'))
           or (a.attrelid = 'public.coach_student_relationships'::regclass and a.attname in ('coach_id', 'student_id', 'status'))
           or (a.attrelid = 'public.users'::regclass and a.attname in ('id', 'role')))) <> 11 then
    raise exception 'P13-PRE-3: lesson_plans, coach_student_relationships or users lacks a column this function uses.';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.lesson_plans'::regclass and c.contype = 'p'
                    and c.conkey = array[(select a.attnum from pg_catalog.pg_attribute a where a.attrelid = 'public.lesson_plans'::regclass and a.attname = 'id')]) then
    raise exception 'P13-PRE-4: lesson_plans.id is not the primary key (one lesson per draft depends on it).';
  end if;
  -- SEC-COACH1's direct-write closure is the starting state and must hold
  foreach v_t in array v_tables loop
    foreach v_role in array array['anon', 'authenticated'] loop
      foreach v_priv in array array['INSERT', 'UPDATE', 'DELETE'] loop
        if pg_catalog.has_table_privilege(v_role, v_t, v_priv) then
          raise exception 'P13-PRE-5: % holds % on % (SEC-COACH1 closure not in force); refusing.', v_role, v_priv, v_t;
        end if;
      end loop;
      if pg_catalog.has_any_column_privilege(v_role, v_t, 'INSERT') or pg_catalog.has_any_column_privilege(v_role, v_t, 'UPDATE') then
        raise exception 'P13-PRE-6: % holds a column-level write on %; refusing.', v_role, v_t;
      end if;
    end loop;
  end loop;
  -- before-snapshot: table ACLs and every policy on the three tables and public.users
  v_snap := pg_catalog.jsonb_build_object(
    'acl', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(c.oid::regclass::text, coalesce(c.relacl::text, 'default'))
                                        order by c.oid::regclass::text)
              from pg_catalog.pg_class c
             where c.oid in ('public.lesson_plans'::regclass, 'public.coach_student_relationships'::regclass,
                             'public.coach_golfer_relationships'::regclass, 'public.users'::regclass)),
    'policies', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(pol.polrelid::regclass::text, pol.polname, pol.polcmd::text,
                                                                                  pol.polpermissive, pol.polroles::text,
                                                                                  coalesce(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), ''),
                                                                                  coalesce(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), ''))
                                                 order by pol.polrelid::regclass::text, pol.polname), '[]'::jsonb)
                   from pg_catalog.pg_policy pol
                  where pol.polrelid in ('public.lesson_plans'::regclass, 'public.coach_student_relationships'::regclass,
                                         'public.coach_golfer_relationships'::regclass, 'public.users'::regclass)),
    'link', (select pg_catalog.jsonb_build_array(pg_catalog.md5(p.prosrc), coalesce(p.proacl::text, 'default'), p.prosecdef,
                                                 coalesce(p.proconfig::text, ''), p.proowner::regrole::text)
               from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.link_student_to_coach(text)')));
  perform pg_catalog.set_config('swingproai.p13_before', v_snap::text, true);
end;
$p13_preflight$;

-- ── The function ────────────────────────────────────────────────────────────
create function public.create_coach_lesson_plan(p_lesson_id uuid, p_golfer_id uuid, p_title text, p_instructions text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_coach uuid := auth.uid();
  v_title text := pg_catalog.btrim(p_title, E' \t\r\n');
  v_instructions text := pg_catalog.btrim(p_instructions, E' \t\r\n');
  v_saved_coach uuid;
  v_saved_golfer uuid;
  v_saved_title text;
  v_saved_instructions text;
  v_id uuid;
begin
  if v_coach is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_authenticated');
  end if;
  if p_lesson_id is null or p_golfer_id is null or p_golfer_id = v_coach then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  -- the coach role, from server-controlled data
  if not exists (select 1 from public.users u where u.id = v_coach and u.role = 'coach') then
    return pg_catalog.jsonb_build_object('outcome', 'not_coach');
  end if;
  if v_title is null or pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 120 or v_title ~ '[[:cntrl:]]'
     or v_title ~ '[\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_title');
  end if;
  if v_instructions is null or pg_catalog.char_length(v_instructions) < 1 or pg_catalog.char_length(v_instructions) > 4000
     or v_instructions ~ '[\u202a-\u202e\u2066-\u2069]' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_instructions');
  end if;

  -- one lesson per draft: a repeated save of the same draft returns the lesson already saved (only this coach's own lessons
  -- are looked at, so nothing about another coach's lessons is revealed here)
  select l.coach_id, l.golfer_id, l.title, l.description
    into v_saved_coach, v_saved_golfer, v_saved_title, v_saved_instructions
    from public.lesson_plans l
   where l.id = p_lesson_id
     and l.coach_id = v_coach;
  if found then
    if v_saved_golfer = p_golfer_id and v_saved_title = v_title
       and v_saved_instructions is not distinct from v_instructions then
      return pg_catalog.jsonb_build_object('outcome', 'already_saved', 'lesson_id', p_lesson_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome', 'conflict');
  end if;

  -- eligibility: this coach's accepted invite with this golfer, active now; held until this transaction ends
  perform 1
     from public.coach_student_relationships r
    where r.coach_id = v_coach
      and r.student_id = p_golfer_id
      and r.status = 'active'
      for share;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_connected');
  end if;

  insert into public.lesson_plans (id, coach_id, golfer_id, title, description, status)
  values (p_lesson_id, v_coach, p_golfer_id, v_title, v_instructions, 'active')
  on conflict (id) do nothing
  returning id into v_id;

  if v_id is null then
    -- the draft id is taken: by this coach's concurrent save of the same draft (already saved), or by another lesson (conflict)
    select l.coach_id, l.golfer_id, l.title, l.description
      into v_saved_coach, v_saved_golfer, v_saved_title, v_saved_instructions
      from public.lesson_plans l
     where l.id = p_lesson_id
       and l.coach_id = v_coach;
    if found and v_saved_golfer = p_golfer_id and v_saved_title = v_title
       and v_saved_instructions is not distinct from v_instructions then
      return pg_catalog.jsonb_build_object('outcome', 'already_saved', 'lesson_id', p_lesson_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome', 'conflict');
  end if;

  return pg_catalog.jsonb_build_object('outcome', 'created', 'lesson_id', v_id);
end;
$function$;

comment on function public.create_coach_lesson_plan(uuid, uuid, text, text) is
  'AG-WEB-READY-10-P13: a signed-in coach (auth.uid(), role coach) creates one lesson plan for a golfer with an ACTIVE accepted invite (coach_student_relationships). One lesson per draft id. EXECUTE: authenticated only.';

-- ── Execution: the signed-in app role only ──────────────────────────────────
revoke all on function public.create_coach_lesson_plan(uuid, uuid, text, text) from public;
revoke all on function public.create_coach_lesson_plan(uuid, uuid, text, text) from anon, service_role;
grant execute on function public.create_coach_lesson_plan(uuid, uuid, text, text) to authenticated;

-- ── Postflight (fails closed) ───────────────────────────────────────────────
do $p13_postflight$
declare
  v_fn oid := pg_catalog.to_regprocedure('public.create_coach_lesson_plan(uuid,uuid,text,text)');
  v_before jsonb := nullif(pg_catalog.current_setting('swingproai.p13_before', true), '')::jsonb;
  v_now jsonb;
  v_t text;
  v_role text;
  v_priv text;
begin
  if current_user <> 'postgres' then
    raise exception 'P13-POST-1: current_user is % (expected postgres).', current_user;
  end if;
  if v_before is null then
    raise exception 'P13-POST-2: the before-snapshot is missing; apply the whole file in one transaction.';
  end if;
  if v_fn is null or (select pg_catalog.count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'create_coach_lesson_plan') <> 1 then
    raise exception 'P13-POST-3: public.create_coach_lesson_plan(uuid, uuid, text, text) must exist exactly once.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = v_fn and p.prosecdef and p.proowner = (select r.oid from pg_catalog.pg_roles r where r.rolname = 'postgres')
                    and p.provolatile = 'v' and p.prorettype = 'jsonb'::regtype and not p.proretset
                    and p.proconfig = array['search_path=pg_catalog, pg_temp']
                    and p.prolang = (select l.oid from pg_catalog.pg_language l where l.lanname = 'plpgsql')) then
    raise exception 'P13-POST-4: the function is not SECURITY DEFINER, owned by postgres, volatile, returning jsonb, with exactly search_path=pg_catalog, pg_temp.';
  end if;
  -- EXECUTE: authenticated only (has_function_privilege also counts PUBLIC and inherited grants)
  if not pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') then
    raise exception 'P13-POST-5: authenticated cannot execute create_coach_lesson_plan.';
  end if;
  if pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE') or pg_catalog.has_function_privilege('service_role', v_fn, 'EXECUTE')
     or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                 where p.oid = v_fn and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'P13-POST-6: PUBLIC, anon or service_role (directly or inherited) can execute create_coach_lesson_plan.';
  end if;
  if (select pg_catalog.array_agg(a.grantee::regrole::text order by a.grantee::regrole::text)
        from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
       where p.oid = v_fn and a.privilege_type = 'EXECUTE') is distinct from array['authenticated', 'postgres'] then
    raise exception 'P13-POST-7: EXECUTE grantees are not exactly the owner and authenticated.';
  end if;
  -- SEC-COACH1's direct-write closure still holds
  foreach v_t in array array['public.lesson_plans', 'public.coach_student_relationships', 'public.coach_golfer_relationships'] loop
    foreach v_role in array array['anon', 'authenticated'] loop
      foreach v_priv in array array['INSERT', 'UPDATE', 'DELETE'] loop
        if pg_catalog.has_table_privilege(v_role, v_t, v_priv) then
          raise exception 'P13-POST-8: % holds % on %.', v_role, v_priv, v_t;
        end if;
      end loop;
      if pg_catalog.has_any_column_privilege(v_role, v_t, 'INSERT') or pg_catalog.has_any_column_privilege(v_role, v_t, 'UPDATE') then
        raise exception 'P13-POST-8: % holds a column-level write on %.', v_role, v_t;
      end if;
    end loop;
  end loop;
  -- table ACLs, policies and the invite function are exactly as before
  v_now := pg_catalog.jsonb_build_object(
    'acl', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(c.oid::regclass::text, coalesce(c.relacl::text, 'default'))
                                        order by c.oid::regclass::text)
              from pg_catalog.pg_class c
             where c.oid in ('public.lesson_plans'::regclass, 'public.coach_student_relationships'::regclass,
                             'public.coach_golfer_relationships'::regclass, 'public.users'::regclass)),
    'policies', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(pol.polrelid::regclass::text, pol.polname, pol.polcmd::text,
                                                                                  pol.polpermissive, pol.polroles::text,
                                                                                  coalesce(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), ''),
                                                                                  coalesce(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), ''))
                                                 order by pol.polrelid::regclass::text, pol.polname), '[]'::jsonb)
                   from pg_catalog.pg_policy pol
                  where pol.polrelid in ('public.lesson_plans'::regclass, 'public.coach_student_relationships'::regclass,
                                         'public.coach_golfer_relationships'::regclass, 'public.users'::regclass)),
    'link', (select pg_catalog.jsonb_build_array(pg_catalog.md5(p.prosrc), coalesce(p.proacl::text, 'default'), p.prosecdef,
                                                 coalesce(p.proconfig::text, ''), p.proowner::regrole::text)
               from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.link_student_to_coach(text)')));
  if v_now is distinct from v_before then
    raise exception 'P13-POST-9: a table ACL, a policy or link_student_to_coach changed (before %, after %).', v_before, v_now;
  end if;
  perform pg_catalog.set_config('swingproai.p13_before', '', true);
  raise notice 'P13: create_coach_lesson_plan created; applied by session_user %, current_user %.', session_user, current_user;
end;
$p13_postflight$;
