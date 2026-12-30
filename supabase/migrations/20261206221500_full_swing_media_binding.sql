-- Capture the version written by Supabase Storage. Existing videos stay unbound.
begin;

alter table public.swing_videos add column storage_version text
  check (storage_version is null or (length(storage_version) between 1 and 128
                                     and storage_version !~ '[^a-zA-Z0-9._-]'));

create function public.bind_swing_video_storage_version()
returns trigger language plpgsql security invoker set search_path = pg_catalog, pg_temp
as $bind$
declare
  observed text;
begin
  if tg_op = 'UPDATE' then
    if new.storage_version is distinct from old.storage_version
       or (old.storage_version is not null and
           (new.id, new.user_id, new.storage_path) is distinct from (old.id, old.user_id, old.storage_path)) then
      raise exception using errcode = 'PVM01', message = 'A finalized media binding is immutable.';
    end if;
    return new;
  end if;

  -- Only Storage's version of the current, visible object can be bound. RLS applies
  -- to this read. An ambiguous name fails closed even on a versioned bucket.
  select case when count(*) = 1 then min(o.version) end into observed
    from storage.objects o
   where o.bucket_id = 'swing-videos' and o.name = new.storage_path
     and public.ent1d_is_canonical_swing_video_key(o.name, new.user_id)
     and (to_jsonb(o)->>'archived_at') is null
     and (to_jsonb(o)->>'is_delete_marker') is distinct from 'true';

  if new.storage_version is not null and new.storage_version is distinct from observed then
    raise exception using errcode = 'PVM01', message = 'The uploaded object version changed before finalization.';
  end if;
  new.storage_version := observed;
  return new;
end;
$bind$;

revoke all on function public.bind_swing_video_storage_version() from public, anon, authenticated, service_role;
create trigger swing_videos_bind_storage_version before insert or update on public.swing_videos
  for each row execute function public.bind_swing_video_storage_version();

grant select (storage_version) on public.swing_videos to analysis_jobs_owner;

-- Replace the existing function in place, retaining its owner, ACL, hardened
-- search path and lease behavior. PostgreSQL checks function ownership via
-- inherited membership. Temporarily enable it only if the migration role needs it.
do $migration$
declare
  enable_owner boolean := not pg_has_role(current_user, 'analysis_jobs_owner', 'USAGE');
  prior_own_grant boolean;
begin
  if enable_owner then
    select exists (select 1 from pg_auth_members where roleid = 'analysis_jobs_owner'::regrole
                   and member = current_user::regrole and grantor = current_user::regrole)
      into prior_own_grant;
    execute format('grant analysis_jobs_owner to %I with inherit true granted by %I', current_user, current_user);
  end if;

create or replace function public.acquire_analysis_job(p_worker text, p_adapter text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '5s'
as $fn$
declare
  c public.analysis_admission_control;
  j public.analysis_jobs;
  a record;
  v_video record;
  v_claim uuid;
  v_lease constant interval := interval '900 seconds';
  v_kind text;
  v_takeover boolean;
  v_ids uuid[];
  v_id uuid;
begin
  perform public.analysis_jobs_refuse_override();
  select * into c from public.analysis_admission_control where id for update;
  if not found or not c.dispatch_enabled or c.provider_mode = 'none' or p_adapter is distinct from c.provider_mode
     or p_worker is null or pg_catalog.char_length(p_worker) not between 1 and 64 then
    return null;
  end if;
  if public.analysis_jobs_live_slots() >= c.max_concurrent_dispatch then
    return null;
  end if;
  -- Candidates, locked and skipped-if-locked: expired undispatched claims first
  -- (takeover; this bounds a dead worker's delay), then due queued jobs.
  v_ids := array(select jj.id from public.analysis_jobs jj join public.swing_analysis s on s.id = jj.analysis_id
                  where jj.state = 'claimed' and s.status = 'processing' and s.processing_claim_id = jj.worker_claim_id
                    and s.provider_dispatched_at is null and s.processing_heartbeat_at <= pg_catalog.now() - v_lease
                  order by jj.claimed_at limit 5 for no key update of jj skip locked);
  v_ids := v_ids || array(select jj.id from public.analysis_jobs jj
                           where jj.state = 'queued' and jj.available_at <= pg_catalog.now()
                           order by jj.available_at, jj.created_at limit 10 for no key update skip locked);
  foreach v_id in array v_ids loop
    select * into j from public.analysis_jobs where id = v_id;
    select s.id, s.user_id, s.swing_video_id, s.status, s.processing_claim_id, s.processing_heartbeat_at, s.provider_dispatched_at
      into a from public.swing_analysis s where s.id = j.analysis_id for update skip locked;
    if not found then
      continue;  -- locked by someone else: skipped, never superseded
    end if;
    v_kind := null;
    v_takeover := false;
    if exists (select 1 from public.analysis_jobs x where x.analysis_id = j.analysis_id and x.generation > j.generation) then
      v_kind := 'superseded_state';
    elsif a.user_id is distinct from j.user_id or a.swing_video_id is distinct from j.video_id then
      v_kind := 'superseded_binding';
    elsif a.status in ('pending','failed') and j.state = 'queued' then
      null;
    elsif a.status = 'processing' and a.processing_claim_id is not null and a.provider_dispatched_at is null
          and a.processing_heartbeat_at <= pg_catalog.now() - v_lease
          and (j.state = 'queued' or a.processing_claim_id = j.worker_claim_id) then
      v_takeover := true;
    elsif a.status = 'processing' and a.processing_claim_id is not null and a.provider_dispatched_at is null then
      continue;  -- a live undispatched claim: not now
    else
      v_kind := 'superseded_state';  -- complete, dispatched elsewhere, lease-less or unknown
    end if;
    if v_kind is null then
      -- the path handed to the worker is the owner's uploaded, canonical object, re-checked now
      select vd.storage_path, vd.storage_version, vd.status into v_video from public.swing_videos vd where vd.id = j.video_id and vd.user_id = j.user_id;
      if not found or v_video.status is distinct from 'uploaded'
         or not public.ent1d_is_canonical_swing_video_key(v_video.storage_path, j.user_id) then
        v_kind := 'video_unusable';  -- the golfer is asked to upload again (a Retry would answer video_not_ready)
      end if;
    end if;
    if v_kind is not null then
      update public.analysis_jobs set state = 'superseded', failure_kind = v_kind, worker_claim_id = null,
             finished_at = pg_catalog.now()
       where id = j.id;
      update public.analysis_spend_ledger set state = 'released', reason = v_kind, settled_at = pg_catalog.now()
       where job_id = j.id and state = 'reserved';
      continue;
    end if;
    v_claim := pg_catalog.gen_random_uuid();
    update public.analysis_jobs set state = 'claimed', worker_claim_id = v_claim, worker_id = p_worker, claimed_at = pg_catalog.now()
     where id = j.id;
    update public.swing_analysis
       set status = 'processing', processing_claim_id = v_claim, processing_started_at = pg_catalog.now(),
           processing_heartbeat_at = pg_catalog.now(), provider_dispatched_at = null
     where id = j.analysis_id;
    return pg_catalog.jsonb_build_object(
      'jobId', j.id, 'analysisId', j.analysis_id, 'userId', j.user_id, 'videoId', j.video_id,
      'generation', j.generation, 'claimId', v_claim, 'recovered', v_takeover,
      'storagePath', v_video.storage_path, 'storageVersion', v_video.storage_version, 'clientMetrics', j.client_metrics);
  end loop;
  return null;
end;
$fn$;

  if enable_owner then
    if prior_own_grant then
      execute format('revoke inherit option for analysis_jobs_owner from %I granted by %I', current_user, current_user);
    else
      execute format('revoke analysis_jobs_owner from %I granted by %I', current_user, current_user);
    end if;
  end if;
end;
$migration$;

commit;
