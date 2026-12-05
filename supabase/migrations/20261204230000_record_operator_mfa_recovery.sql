-- Title: Record operator MFA recovery
-- P2-01e. Service-only intents survive an uncertain Auth admin response.

create table public.operator_mfa_recoveries (
  operation_id uuid primary key,
  operator_id uuid not null references auth.users (id) on delete restrict,
  target_id uuid not null references auth.users (id) on delete restrict,
  verification_reference text not null check (verification_reference ~ '^[A-Za-z0-9_-]{6,80}$'),
  request_email text not null check (char_length(request_email) between 3 and 320),
  request_digest text not null check (request_digest ~ '^[0-9a-f]{64}$'),
  original_factor_ids uuid[] not null check (cardinality(original_factor_ids) between 1 and 2),
  identity_attested_at timestamptz not null default clock_timestamp(),
  state text not null check (state in ('pending', 'uncertain', 'complete')),
  claim_id uuid not null,
  claim_until timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  notice_sent_at timestamptz
);

create unique index operator_mfa_one_active_target
  on public.operator_mfa_recoveries (target_id)
  where state <> 'complete';

alter table public.operator_mfa_recoveries enable row level security;
revoke all on public.operator_mfa_recoveries from public, anon, authenticated, service_role;

create function public.claim_operator_mfa_recovery(
  p_operation uuid, p_operator uuid, p_target uuid, p_reference text, p_email text,
  p_digest text,
  p_factor_ids uuid[]
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.operator_mfa_recoveries%rowtype;
  v_inserted integer;
begin
  if p_operation is null or p_operator is null or p_target is null
    or p_operator = p_target
    or p_reference !~ '^[A-Za-z0-9_-]{6,80}$'
    or p_email is null or char_length(p_email) not between 3 and 320
    or p_digest !~ '^[0-9a-f]{64}$'
    or cardinality(p_factor_ids) not between 1 and 2
  then
    raise exception 'invalid_recovery_intent' using errcode = '22023';
  end if;

  insert into public.operator_mfa_recoveries (
    operation_id, operator_id, target_id, verification_reference, request_email,
    request_digest, original_factor_ids, state, claim_id, claim_until
  ) values (
    p_operation, p_operator, p_target, p_reference, p_email,
    p_digest, p_factor_ids, 'pending', gen_random_uuid(), clock_timestamp() + interval '5 minutes'
  ) on conflict (operation_id) do nothing;
  get diagnostics v_inserted = row_count;

  select * into v_row from public.operator_mfa_recoveries
    where operation_id = p_operation for update;
  if not found then raise exception 'recovery_intent_missing' using errcode = 'P0002'; end if;
  if v_row.operator_id <> p_operator or v_row.target_id <> p_target
    or v_row.verification_reference <> p_reference or v_row.request_email <> p_email
    or v_row.request_digest <> p_digest
  then
    raise exception 'recovery_operation_conflict' using errcode = '23505';
  end if;
  if v_row.state = 'complete' then
    return jsonb_build_object('state', 'complete');
  end if;
  if v_inserted = 1 then
    return jsonb_build_object('state', 'claimed', 'claim', v_row.claim_id,
      'factor_ids', v_row.original_factor_ids);
  end if;
  if v_row.claim_until > clock_timestamp() then
    return jsonb_build_object('state', 'busy');
  end if;
  update public.operator_mfa_recoveries
    set claim_id = gen_random_uuid(), claim_until = clock_timestamp() + interval '5 minutes',
        state = 'pending', updated_at = clock_timestamp()
    where operation_id = p_operation
    returning * into v_row;
  return jsonb_build_object('state', 'claimed', 'claim', v_row.claim_id,
    'factor_ids', v_row.original_factor_ids);
end;
$$;

create function public.finish_operator_mfa_recovery(
  p_operation uuid, p_claim uuid, p_state text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_state text;
begin
  if p_state not in ('uncertain', 'complete') then
    raise exception 'invalid_recovery_state' using errcode = '22023';
  end if;
  update public.operator_mfa_recoveries
    set state = p_state, claim_until = clock_timestamp(), updated_at = clock_timestamp(),
        completed_at = case when p_state = 'complete' then clock_timestamp() else null end
    where operation_id = p_operation and claim_id = p_claim and state <> 'complete'
    returning state into v_state;
  if v_state is null then
    raise exception 'stale_recovery_claim' using errcode = '42501';
  end if;
  return v_state;
end;
$$;

create function public.read_operator_mfa_recovery(p_operation uuid, p_operator uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'operation_id', r.operation_id, 'operator_id', r.operator_id,
    'target_id', r.target_id, 'verification_reference', r.verification_reference,
    'request_email', r.request_email,
    'request_digest', r.request_digest, 'original_factor_ids', r.original_factor_ids,
    'identity_attested_at', r.identity_attested_at,
    'state', r.state,
    'created_at', r.created_at, 'completed_at', r.completed_at,
    'notice_sent_at', r.notice_sent_at
  )
  from public.operator_mfa_recoveries r
  where r.operation_id = p_operation and r.operator_id = p_operator;
$$;

create function public.read_latest_operator_mfa_recovery(p_target uuid, p_operator uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.read_operator_mfa_recovery(r.operation_id, p_operator)
  from public.operator_mfa_recoveries r
  where r.target_id = p_target and r.operator_id = p_operator
  order by (r.state <> 'complete') desc, r.created_at desc
  limit 1;
$$;

create function public.operator_mfa_session_count(p_target uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from auth.sessions where user_id = p_target;
$$;

-- The disposable Auth version downgrades sessions when an admin deletes a
-- verified factor. Remove their session rows as well, so old refresh tokens
-- and JWT session IDs cannot regain workspace access after a later enrollment.
create function public.revoke_operator_mfa_sessions(p_target uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  delete from auth.sessions where user_id = p_target;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create function public.mark_operator_mfa_notice(p_operation uuid, p_operator uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_found boolean;
begin
  update public.operator_mfa_recoveries
    set notice_sent_at = coalesce(notice_sent_at, clock_timestamp()),
        updated_at = clock_timestamp()
    where operation_id = p_operation and operator_id = p_operator and state = 'complete'
    returning true into v_found;
  return coalesce(v_found, false);
end;
$$;

-- Security operation metadata follows the accepted 90-day log window.
create function public.purge_operator_mfa_recoveries()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  delete from public.operator_mfa_recoveries
    where state = 'complete'
      and completed_at < clock_timestamp() - interval '90 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.claim_operator_mfa_recovery(uuid,uuid,uuid,text,text,text,uuid[]),
  public.finish_operator_mfa_recovery(uuid,uuid,text),
  public.read_operator_mfa_recovery(uuid,uuid),
  public.read_latest_operator_mfa_recovery(uuid,uuid),
  public.operator_mfa_session_count(uuid),
  public.revoke_operator_mfa_sessions(uuid),
  public.mark_operator_mfa_notice(uuid,uuid),
  public.purge_operator_mfa_recoveries() from public, anon, authenticated, service_role;
grant execute on function public.claim_operator_mfa_recovery(uuid,uuid,uuid,text,text,text,uuid[]),
  public.finish_operator_mfa_recovery(uuid,uuid,text),
  public.read_operator_mfa_recovery(uuid,uuid),
  public.read_latest_operator_mfa_recovery(uuid,uuid),
  public.operator_mfa_session_count(uuid),
  public.revoke_operator_mfa_sessions(uuid),
  public.mark_operator_mfa_notice(uuid,uuid),
  public.purge_operator_mfa_recoveries() to service_role;
