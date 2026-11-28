alter table private.document_versions
  drop constraint document_versions_kind_check;
alter table private.document_versions
  add constraint document_versions_kind_check
  check (kind in ('automatic', 'milestone', 'pre-restore'));
alter table private.document_versions alter column created_by drop not null;
alter table private.document_versions
  drop constraint document_versions_created_by_fkey;
alter table private.document_versions
  add constraint document_versions_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

create unique index document_versions_automatic_revision
  on private.document_versions(document_id, generation, revision)
  where kind = 'automatic';
create index document_versions_kind_created
  on private.document_versions(document_id, kind, created_at, id);

create table private.document_version_tombstones (
  document_id uuid not null references public.documents(id) on delete cascade,
  version_id uuid not null,
  deleted_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (document_id, version_id)
);
alter table private.document_version_tombstones enable row level security;
revoke all on private.document_version_tombstones from public, anon, authenticated;

create table private.document_canvas_generation_index (
  document_id uuid primary key references public.documents(id) on delete cascade,
  generation bigint not null check (generation >= 0),
  operation_id uuid not null unique,
  updated_at timestamptz not null default now()
);
alter table private.document_canvas_generation_index enable row level security;
revoke all on private.document_canvas_generation_index from public, anon, authenticated;

create function public.store_document_snapshot(
  target_key_id text,
  payload_text text,
  signature_hex text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb;
  signing_secret text;
  target_id uuid;
  target_document uuid;
  target_creator uuid;
  target_created_at timestamptz;
  target_generation bigint;
  target_revision bigint;
  target_kind text;
  target_name text;
  existing private.document_versions%rowtype;
  inserted_count integer;
  duplicate boolean := false;
  service_call boolean := auth.role() = 'service_role';
begin
  if target_key_id is null or target_key_id not in ('local', 'acceptance', 'production')
    or signature_hex is null or signature_hex !~ '^[0-9a-f]{64}$'
    or payload_text is null then
    raise insufficient_privilege;
  end if;
  select secret into signing_secret
    from private.document_version_signing_keys where key_id = target_key_id;
  if signing_secret is null or encode(
    extensions.hmac(convert_to(payload_text, 'UTF8'), convert_to(signing_secret, 'UTF8'), 'sha256'),
    'hex'
  ) <> signature_hex then
    raise insufficient_privilege;
  end if;

  payload := payload_text::jsonb;
  if jsonb_typeof(payload) <> 'object'
    or (select count(*) from jsonb_object_keys(payload)) <> 11
    or not (payload ?& array['id','documentId','kind','name','createdBy','createdAt','schema','sdkVersion','generation','revision','snapshot'])
    or jsonb_typeof(payload->'snapshot') is distinct from 'object'
    or jsonb_typeof(payload->'schema') is distinct from 'object'
    or payload->'schema' is distinct from payload->'snapshot'->'schema'
    or payload->>'sdkVersion' <> '5.5.2'
    or jsonb_typeof(payload->'generation') <> 'number'
    or jsonb_typeof(payload->'revision') <> 'number'
    or (payload->>'generation') !~ '^[0-9]+$'
    or (payload->>'revision') !~ '^[0-9]+$' then
    raise invalid_parameter_value;
  end if;

  target_kind := payload->>'kind';
  target_name := payload->>'name';
  if target_kind not in ('automatic', 'milestone', 'pre-restore')
    or (target_kind = 'automatic' and target_name <> '自動快照')
    or (target_kind = 'milestone' and length(btrim(target_name)) not between 1 and 120)
    or (target_kind = 'pre-restore' and target_name <> '還原前快照') then
    raise invalid_parameter_value;
  end if;

  target_id := (payload->>'id')::uuid;
  target_document := (payload->>'documentId')::uuid;
  target_creator := nullif(payload->>'createdBy', '')::uuid;
  target_created_at := (payload->>'createdAt')::timestamptz;
  target_generation := (payload->>'generation')::bigint;
  target_revision := (payload->>'revision')::bigint;
  if target_generation < 0 or target_revision < 0 then
    raise invalid_parameter_value;
  end if;

  if service_call then
    if target_kind = 'automatic' and target_creator is not null then
      raise insufficient_privilege;
    end if;
    if target_kind = 'pre-restore' and not exists (
      select 1 from public.documents d
      where d.id = target_document and d.owner_id = target_creator
    ) then
      raise insufficient_privilege;
    end if;
    if target_kind = 'milestone' then raise insufficient_privilege; end if;
  else
    if target_kind = 'automatic'
      or target_creator is distinct from auth.uid()
      or not public.document_session_active()
      or not exists (
        select 1 from public.documents d where d.id = target_document and (
          d.owner_id = auth.uid() or (
            target_kind = 'milestone' and exists (
              select 1 from private.document_editors e
              where e.document_id = d.id and e.user_id = auth.uid()
            )
          )
        )
      ) then
      raise insufficient_privilege;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_document::text, 0));
  insert into private.document_versions(
    id, document_id, kind, name, created_by, created_at,
    schema_json, sdk_version, generation, revision, snapshot_json
  ) values (
    target_id, target_document, target_kind, target_name, target_creator,
    target_created_at, payload->'schema', payload->>'sdkVersion',
    target_generation, target_revision, payload->'snapshot'
  ) on conflict (id) do nothing;
  get diagnostics inserted_count = row_count;

  if inserted_count = 0 then
    select * into existing from private.document_versions where id = target_id;
    if not found
      or existing.document_id is distinct from target_document
      or existing.kind is distinct from target_kind
      or existing.name is distinct from target_name
      or existing.created_by is distinct from target_creator
      or existing.created_at is distinct from target_created_at
      or existing.schema_json is distinct from payload->'schema'
      or existing.sdk_version is distinct from payload->>'sdkVersion'
      or existing.generation is distinct from target_generation
      or existing.revision is distinct from target_revision
      or existing.snapshot_json is distinct from payload->'snapshot' then
      raise exception using errcode = 'P0001', message = 'VERSION_OPERATION_CONFLICT';
    end if;
    duplicate := true;
  else
    if (target_kind = 'automatic' and (
          select count(*) from private.document_versions
          where document_id = target_document and kind = 'automatic'
        ) > 100)
      or (target_kind = 'milestone' and (
          select count(*) from private.document_versions
          where document_id = target_document and kind = 'milestone'
        ) > 50)
      or (target_kind = 'pre-restore' and (
          select count(*) from private.document_versions
          where document_id = target_document and kind = 'pre-restore'
        ) > 50) then
      delete from private.document_versions where id = target_id;
      raise exception using errcode = 'P0001', message = 'VERSION_LIMIT';
    end if;
  end if;

  return jsonb_build_object(
    'id', target_id, 'documentId', target_document, 'kind', target_kind,
    'name', target_name, 'createdBy', target_creator, 'createdAt', target_created_at,
    'schema', payload->'schema', 'sdkVersion', payload->>'sdkVersion',
    'generation', target_generation, 'revision', target_revision,
    'snapshot', payload->'snapshot', 'duplicate', duplicate
  );
end;
$$;
revoke all on function public.store_document_snapshot(text,text,text) from public, anon, authenticated;
grant execute on function public.store_document_snapshot(text,text,text) to authenticated, service_role;

drop function public.read_document_versions(uuid,uuid,text);
drop function private.read_document_versions_internal(uuid,uuid,text);
create function private.read_document_versions_internal(
  target_doc uuid,
  version_id uuid default null,
  share_token text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  allowed boolean;
  result jsonb;
begin
  select (
    public.document_session_active() and exists (
      select 1 from public.documents d where d.id = target_doc and (
        d.owner_id = auth.uid() or exists (
          select 1 from private.document_editors e
          where e.document_id = d.id and e.user_id = auth.uid()
        )
      )
    )
  ) or (
    share_token ~ '^[A-Za-z0-9_-]{43}$' and exists (
      select 1 from private.document_shares s
      where s.document_id = target_doc
        and s.token_hash = sha256(convert_to(share_token, 'UTF8'))
    )
  ) into allowed;
  if not coalesce(allowed, false) then raise no_data_found; end if;

  if version_id is null then
    select jsonb_build_object('versions', coalesce(jsonb_agg(
      jsonb_build_object(
        'id', v.id, 'documentId', v.document_id, 'kind', v.kind, 'name', v.name,
        'createdBy', v.created_by, 'createdAt', v.created_at, 'sdkVersion', v.sdk_version,
        'generation', v.generation, 'revision', v.revision
      ) order by v.created_at desc, v.id
    ), '[]'::jsonb)) into result
    from private.document_versions v
    where v.document_id = target_doc
      and not (
        (v.kind = 'automatic' and v.created_at <= now() - interval '30 days') or
        (v.kind = 'pre-restore' and v.created_at <= now() - interval '30 days')
      );
    return result;
  end if;

  select jsonb_build_object(
    'id', v.id, 'documentId', v.document_id, 'kind', v.kind, 'name', v.name,
    'createdBy', v.created_by, 'createdAt', v.created_at, 'schema', v.schema_json,
    'sdkVersion', v.sdk_version, 'generation', v.generation, 'revision', v.revision,
    'snapshot', v.snapshot_json
  ) into result
  from private.document_versions v
  where v.document_id = target_doc and v.id = version_id
    and not (
      (v.kind = 'automatic' and v.created_at <= now() - interval '30 days') or
      (v.kind = 'pre-restore' and v.created_at <= now() - interval '30 days')
    );
  if result is not null then return result; end if;

  if exists (
    select 1 from private.document_version_tombstones t
    where t.document_id = target_doc and t.version_id = version_id and t.expires_at > now()
  ) or exists (
    select 1 from private.document_versions v
    where v.document_id = target_doc and v.id = version_id
      and v.kind in ('automatic', 'pre-restore')
      and v.created_at <= now() - interval '30 days'
  ) then
    return jsonb_build_object('error', 'VERSION_GONE');
  end if;
  return jsonb_build_object('error', 'VERSION_NOT_FOUND');
end;
$$;
revoke all on function private.read_document_versions_internal(uuid,uuid,text) from public, anon, authenticated;
create function public.read_document_versions(
  target_doc uuid,
  version_id uuid default null,
  share_token text default null
) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.read_document_versions_internal(target_doc, version_id, share_token);
$$;
revoke all on function public.read_document_versions(uuid,uuid,text) from public;
grant usage on schema private to anon, authenticated;
grant execute on function private.read_document_versions_internal(uuid,uuid,text) to anon, authenticated;
grant execute on function public.read_document_versions(uuid,uuid,text) to anon, authenticated;

create function public.prune_document_versions(target_doc uuid, version_ids uuid[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  removed uuid[];
begin
  if auth.role() <> 'service_role' or target_doc is null then raise insufficient_privilege; end if;
  delete from private.document_version_tombstones where expires_at <= now();
  insert into private.document_version_tombstones(document_id, version_id, deleted_at, expires_at)
  select v.document_id, v.id, now(), now() + interval '30 days'
  from private.document_versions v
  where v.document_id = target_doc and v.id = any(version_ids)
    and v.kind in ('automatic', 'pre-restore')
  on conflict (document_id, version_id) do update
    set deleted_at = excluded.deleted_at, expires_at = excluded.expires_at;
  delete from private.document_versions v
  where v.document_id = target_doc and v.id = any(version_ids)
    and v.kind in ('automatic', 'pre-restore');
  select coalesce(array_agg(version_id), '{}') into removed
  from private.document_version_tombstones
  where document_id = target_doc and version_id = any(version_ids);
  return jsonb_build_object('removed', removed);
end;
$$;
revoke all on function public.prune_document_versions(uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.prune_document_versions(uuid,uuid[]) to service_role;

create function public.record_document_canvas_generation(
  target_doc uuid,
  target_operation uuid,
  target_generation bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  existing_generation bigint;
  existing_operation uuid;
begin
  if auth.role() <> 'service_role' or target_doc is null or target_operation is null
    or target_generation < 0 then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_doc::text, 1));
  select generation, operation_id into existing_generation, existing_operation
  from private.document_canvas_generation_index where document_id = target_doc for update;
  if not found then
    insert into private.document_canvas_generation_index(document_id, generation, operation_id)
    values (target_doc, target_generation, target_operation);
    existing_generation := target_generation;
    existing_operation := target_operation;
  elsif existing_generation > target_generation then
    return jsonb_build_object(
      'documentId', target_doc,
      'generation', existing_generation,
      'operationId', existing_operation
    );
  elsif existing_generation = target_generation and existing_operation <> target_operation then
    raise exception using errcode = 'P0001', message = 'GENERATION_INDEX_CONFLICT';
  elsif existing_generation < target_generation then
    update private.document_canvas_generation_index
    set generation = target_generation, operation_id = target_operation, updated_at = now()
    where document_id = target_doc;
  end if;
  return jsonb_build_object('documentId', target_doc, 'generation', target_generation, 'operationId', target_operation);
end;
$$;
revoke all on function public.record_document_canvas_generation(uuid,uuid,bigint) from public, anon, authenticated;
grant execute on function public.record_document_canvas_generation(uuid,uuid,bigint) to service_role;
