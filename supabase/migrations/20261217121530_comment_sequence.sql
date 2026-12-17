-- A per-document sequence lets clients detect a missed comment_changed hint.
-- Every broadcast bumps it exactly once and carries the new value.
alter table public.documents add column comment_sequence bigint not null default 0;

create or replace function public.create_document_comment_thread(
  target_doc uuid,
  anchor jsonb,
  body text,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  actor_name text;
  new_message_id uuid;
  new_thread_id uuid;
  anchor_type text;
  object_id text;
  offset_x numeric;
  offset_y numeric;
  world_x numeric;
  world_y numeric;
  next_sequence bigint;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;
  if length(btrim(body)) not between 1 and 5000 then
    raise exception using errcode = '22023', message = 'comment_body_invalid';
  end if;
  if jsonb_typeof(anchor) <> 'object' then
    raise exception using errcode = '22023', message = 'comment_anchor_invalid';
  end if;

  anchor_type := anchor ->> 'type';
  if anchor_type = 'object' then
    object_id := anchor ->> 'objectId';
    offset_x := (anchor #>> '{offset,x}')::numeric;
    offset_y := (anchor #>> '{offset,y}')::numeric;
    world_x := (anchor #>> '{world,x}')::numeric;
    world_y := (anchor #>> '{world,y}')::numeric;
    if object_id is null or length(object_id) not between 1 and 256 then
      raise exception using errcode = '22023', message = 'comment_anchor_invalid';
    end if;
  elsif anchor_type = 'world' then
    world_x := (anchor ->> 'x')::numeric;
    world_y := (anchor ->> 'y')::numeric;
  else
    raise exception using errcode = '22023', message = 'comment_anchor_invalid';
  end if;

  if greatest(abs(world_x), abs(world_y), abs(coalesce(offset_x, 0)), abs(coalesce(offset_y, 0))) > 100000000 then
    raise exception using errcode = '22023', message = 'comment_anchor_invalid';
  end if;

  select left(coalesce(
    nullif(u.raw_user_meta_data ->> 'full_name', ''),
    nullif(u.raw_user_meta_data ->> 'name', ''),
    nullif(u.raw_user_meta_data ->> 'user_name', ''),
    nullif(u.raw_user_meta_data ->> 'preferred_username', ''),
    'GitHub 使用者'
  ), 80) into actor_name
  from auth.users u where u.id = auth.uid();

  insert into private.document_comment_threads(
    document_id, anchor_type, object_id, offset_x, offset_y,
    last_world_x, last_world_y, object_exists, created_by
  ) values (
    target_doc, anchor_type, object_id, offset_x, offset_y,
    world_x, world_y, case when anchor_type = 'object' then true else null end, auth.uid()
  ) returning id into new_thread_id;

  insert into private.document_comment_messages(thread_id, author_id, author_name, body)
  values (new_thread_id, auth.uid(), coalesce(actor_name, 'GitHub 使用者'), btrim(body)) returning id into new_message_id;

  update public.documents set comment_sequence = comment_sequence + 1
  where id = target_doc returning comment_sequence into next_sequence;
  perform realtime.send(
    payload => jsonb_build_object('id', new_thread_id, 'revision', 1, 'sequence', next_sequence),
    event => 'comment_changed',
    topic => 'document-comments:' || target_doc::text,
    private => true
  );
  return jsonb_build_object('id', new_thread_id, 'revision', 1, 'messageId', new_message_id);
end;
$$;
revoke all on function public.create_document_comment_thread(uuid, jsonb, text, text) from public;
grant execute on function public.create_document_comment_thread(uuid, jsonb, text, text) to authenticated;

create or replace function public.reply_document_comment_thread(
  target_doc uuid,
  target_thread uuid,
  body text,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  actor_name text;
  new_message_id uuid;
  next_revision bigint;
  next_sequence bigint;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;
  if length(btrim(body)) not between 1 and 5000 then
    raise exception using errcode = '22023', message = 'comment_body_invalid';
  end if;

  select left(coalesce(
    nullif(u.raw_user_meta_data ->> 'full_name', ''),
    nullif(u.raw_user_meta_data ->> 'name', ''),
    nullif(u.raw_user_meta_data ->> 'user_name', ''),
    nullif(u.raw_user_meta_data ->> 'preferred_username', ''),
    'GitHub 使用者'
  ), 80) into actor_name
  from auth.users u where u.id = auth.uid();

  update private.document_comment_threads t
  set revision = t.revision + 1
  where t.id = target_thread and t.document_id = target_doc
  returning revision into next_revision;
  if next_revision is null then
    raise exception using errcode = 'P0002', message = 'comment_thread_not_found';
  end if;

  insert into private.document_comment_messages(thread_id, author_id, author_name, body)
  values (target_thread, auth.uid(), coalesce(actor_name, 'GitHub 使用者'), btrim(body)) returning id into new_message_id;

  update public.documents set comment_sequence = comment_sequence + 1
  where id = target_doc returning comment_sequence into next_sequence;
  perform realtime.send(
    payload => jsonb_build_object('id', target_thread, 'revision', next_revision, 'sequence', next_sequence),
    event => 'comment_changed',
    topic => 'document-comments:' || target_doc::text,
    private => true
  );
  return jsonb_build_object('id', target_thread, 'revision', next_revision, 'messageId', new_message_id);
end;
$$;
revoke all on function public.reply_document_comment_thread(uuid, uuid, text, text) from public;
grant execute on function public.reply_document_comment_thread(uuid, uuid, text, text) to authenticated;

create or replace function public.update_document_comment_anchors(
  target_doc uuid,
  updates jsonb,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  item jsonb;
  thread_id uuid;
  wanted_exists boolean;
  previous_exists boolean;
  world_x numeric;
  world_y numeric;
  next_revision bigint;
  next_sequence bigint;
  changed boolean;
  changed_count integer := 0;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;
  if updates is null or jsonb_typeof(updates) <> 'array' then
    raise exception using errcode = '22023', message = 'comment_anchors_invalid';
  end if;
  if jsonb_array_length(updates) > 100 then
    raise exception using errcode = '22023', message = 'comment_anchors_invalid';
  end if;

  for item in select value from jsonb_array_elements(updates) loop
    thread_id := (item ->> 'threadId')::uuid;
    wanted_exists := (item ->> 'exists')::boolean;
    world_x := (item ->> 'worldX')::numeric;
    world_y := (item ->> 'worldY')::numeric;
    if greatest(abs(world_x), abs(world_y)) > 100000000 then
      raise exception using errcode = '22023', message = 'comment_anchors_invalid';
    end if;

    select t.object_exists into previous_exists
    from private.document_comment_threads t
    where t.id = thread_id and t.document_id = target_doc and t.anchor_type = 'object'
    for update;
    if not found then
      continue;
    end if;
    changed := previous_exists is distinct from wanted_exists;

    update private.document_comment_threads t
    set last_world_x = world_x,
        last_world_y = world_y,
        object_exists = wanted_exists,
        revision = t.revision + case when changed then 1 else 0 end
    where t.id = thread_id and t.document_id = target_doc and t.anchor_type = 'object'
    returning revision into next_revision;

    changed_count := changed_count + 1;
    if changed then
      update public.documents set comment_sequence = comment_sequence + 1
      where id = target_doc returning comment_sequence into next_sequence;
      perform realtime.send(
        payload => jsonb_build_object('id', thread_id, 'revision', next_revision, 'sequence', next_sequence),
        event => 'comment_changed',
        topic => 'document-comments:' || target_doc::text,
        private => true
      );
    end if;
  end loop;

  return jsonb_build_object('updated', changed_count);
end;
$$;
revoke all on function public.update_document_comment_anchors(uuid, jsonb, text) from public;
grant execute on function public.update_document_comment_anchors(uuid, jsonb, text) to anon, authenticated;

create or replace function public.set_document_comment_status(target_doc uuid,target_thread uuid,next_status text,share_token text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare access_role text; creator uuid; next_revision bigint; next_sequence bigint;
begin
  access_role := private.document_comment_access_role(target_doc,share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode='42501', message='authenticated_document_access_required';
  end if;
  if next_status is null or next_status not in ('open','resolved') then
    raise exception using errcode='22023', message='comment_status_invalid';
  end if;
  select created_by into creator from private.document_comment_threads
    where id = target_thread and document_id = target_doc for update;
  if not found then raise exception using errcode='P0002', message='comment_thread_not_found'; end if;
  if access_role = 'viewer' and creator is distinct from auth.uid() then
    raise exception using errcode='42501', message='comment_status_denied';
  end if;
  update private.document_comment_threads t set status = next_status,
    resolved_by = case when next_status='resolved' then auth.uid() else null end,
    resolved_at = case when next_status='resolved' then now() else null end,
    revision = t.revision + 1
    where id = target_thread and status <> next_status returning revision into next_revision;
  if next_revision is not null then
    update public.documents set comment_sequence = comment_sequence + 1
      where id = target_doc returning comment_sequence into next_sequence;
    perform realtime.send(jsonb_build_object('id',target_thread,'revision',next_revision,'sequence',next_sequence),
      'comment_changed','document-comments:'||target_doc::text,true);
  end if;
  return jsonb_build_object('id',target_thread,'status',next_status);
end;
$$;
revoke all on function public.set_document_comment_status(uuid,uuid,text,text) from public,anon;
grant execute on function public.set_document_comment_status(uuid,uuid,text,text) to authenticated;

create or replace function public.get_document_comment_sequence(target_doc uuid, share_token text default null)
returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  access_role text;
  result bigint;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if access_role is null then
    raise exception using errcode = '42501', message = 'document_access_denied';
  end if;
  select d.comment_sequence into result from public.documents d where d.id = target_doc;
  return coalesce(result, 0);
end;
$$;
revoke all on function public.get_document_comment_sequence(uuid, text) from public;
grant execute on function public.get_document_comment_sequence(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
