create or replace function private.read_document_versions_internal(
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
    where t.document_id = target_doc and t.version_id = $2 and t.expires_at > now()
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

revoke all on function private.read_document_versions_internal(uuid,uuid,text) from public;
grant execute on function private.read_document_versions_internal(uuid,uuid,text) to anon, authenticated;
