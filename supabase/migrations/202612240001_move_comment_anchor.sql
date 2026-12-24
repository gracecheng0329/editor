-- Dragging a comment pin re-anchors its thread. Same authority as resolving it:
-- owner and editor may move any thread, a viewer only the threads they created.
create function public.move_document_comment_thread(
  target_doc uuid,
  target_thread uuid,
  anchor jsonb,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  creator uuid;
  next_type text;
  next_object text;
  next_offset_x numeric;
  next_offset_y numeric;
  world_x numeric;
  world_y numeric;
  next_revision bigint;
  next_sequence bigint;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;

  next_type := anchor ->> 'type';
  if next_type = 'object' then
    next_object := anchor ->> 'objectId';
    next_offset_x := (anchor #>> '{offset,x}')::numeric;
    next_offset_y := (anchor #>> '{offset,y}')::numeric;
    world_x := (anchor #>> '{world,x}')::numeric;
    world_y := (anchor #>> '{world,y}')::numeric;
    if next_object is null or length(next_object) not between 1 and 256
      or next_offset_x is null or next_offset_y is null then
      raise exception using errcode = '22023', message = 'comment_anchor_invalid';
    end if;
  elsif next_type = 'world' then
    world_x := (anchor ->> 'x')::numeric;
    world_y := (anchor ->> 'y')::numeric;
  else
    raise exception using errcode = '22023', message = 'comment_anchor_invalid';
  end if;
  if world_x is null or world_y is null
    or greatest(abs(world_x), abs(world_y), abs(coalesce(next_offset_x, 0)), abs(coalesce(next_offset_y, 0))) > 100000000 then
    raise exception using errcode = '22023', message = 'comment_anchor_invalid';
  end if;

  select t.created_by into creator from private.document_comment_threads t
  where t.id = target_thread and t.document_id = target_doc for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'comment_thread_not_found';
  end if;
  if access_role = 'viewer' and creator is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'comment_move_denied';
  end if;

  update private.document_comment_threads t
  set anchor_type = next_type,
      object_id = next_object,
      offset_x = next_offset_x,
      offset_y = next_offset_y,
      last_world_x = world_x,
      last_world_y = world_y,
      object_exists = case when next_type = 'object' then true else null end,
      revision = t.revision + 1
  where t.id = target_thread
  returning t.revision into next_revision;

  update public.documents set comment_sequence = comment_sequence + 1
  where id = target_doc returning comment_sequence into next_sequence;
  perform realtime.send(
    payload => jsonb_build_object('id', target_thread, 'revision', next_revision, 'sequence', next_sequence),
    event => 'comment_changed',
    topic => 'document-comments:' || target_doc::text,
    private => true
  );
  return jsonb_build_object('id', target_thread, 'revision', next_revision);
end;
$$;
revoke all on function public.move_document_comment_thread(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.move_document_comment_thread(uuid, uuid, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
