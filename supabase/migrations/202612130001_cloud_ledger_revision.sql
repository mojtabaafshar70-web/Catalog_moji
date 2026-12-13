-- Versioned cloud ledger synchronization for Hesabdar Abzar.
-- Additive and backward-compatible: existing RPCs and stored ledger rows remain intact.

alter table public.shop_panel_state
  add column if not exists revision bigint not null default 1;

create or replace function public.bump_shop_panel_state_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.revision := coalesce(old.revision, 0) + 1;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_shop_panel_state_revision on public.shop_panel_state;
create trigger trg_shop_panel_state_revision
before update on public.shop_panel_state
for each row execute function public.bump_shop_panel_state_revision();

create or replace function public.shop_panel_state_get_v2()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_row record;
begin
  v_actor := auth.uid();
  if v_actor is null or not exists (
    select 1 from public.profiles p
    where p.user_id = v_actor and p.is_active = true
      and p.role in ('owner', 'partner')
  ) then
    raise exception 'not authorized';
  end if;

  select s.state, s.revision, s.updated_at
    into v_row
  from public.shop_panel_state s
  where s.id = 1;

  return jsonb_build_object(
    'state', coalesce(v_row.state, '{}'::jsonb),
    'revision', coalesce(v_row.revision, 1),
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.shop_panel_state_save_v2(
  p_state jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_row record;
begin
  v_actor := auth.uid();
  if v_actor is null or not exists (
    select 1 from public.profiles p
    where p.user_id = v_actor and p.is_active = true and p.role = 'owner'
  ) then
    raise exception 'not authorized';
  end if;

  if p_state is null or jsonb_typeof(p_state) <> 'object'
     or octet_length(p_state::text) > 1500000 then
    raise exception 'invalid panel state';
  end if;

  if exists (
    select 1 from jsonb_object_keys(p_state) as t(k)
    where k not in ('entries', 'invoices', 'openingBalances', 'personBalances')
  ) then
    raise exception 'unsupported panel state key';
  end if;

  if jsonb_typeof(coalesce(p_state->'entries', '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_state->'invoices', '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_state->'personBalances', '{}'::jsonb)) <> 'object' then
    raise exception 'invalid panel state structure';
  end if;

  select s.state, s.revision, s.updated_at
    into v_row
  from public.shop_panel_state s
  where s.id = 1
  for update;

  if not found then
    raise exception 'panel state not initialized';
  end if;

  if p_expected_revision is null or p_expected_revision <> v_row.revision then
    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'state', v_row.state,
      'revision', v_row.revision,
      'updated_at', v_row.updated_at
    );
  end if;

  update public.shop_panel_state
  set state = p_state, updated_by = v_actor
  where id = 1
  returning state, revision, updated_at into v_row;

  insert into public.audit_logs(actor_user_id, action, entity_table, before_data, after_data)
  values (
    v_actor,
    'shop_panel_state_sync_v2',
    'shop_panel_state',
    coalesce((select s.state from public.shop_panel_state s where s.id = 1), '{}'::jsonb),
    jsonb_build_object('revision', v_row.revision, 'updated_at', v_row.updated_at)
  );

  return jsonb_build_object(
    'ok', true,
    'conflict', false,
    'revision', v_row.revision,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.shop_panel_state_get_v2() from public, anon;
revoke all on function public.shop_panel_state_save_v2(jsonb, bigint) from public, anon;
grant execute on function public.shop_panel_state_get_v2() to authenticated;
grant execute on function public.shop_panel_state_save_v2(jsonb, bigint) to authenticated;
