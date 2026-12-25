-- Only the author may change what a message says. A mention whose @name the edit removed goes
-- with it, and no new mentions are added.
create function public.edit_document_comment_message(
  target_doc uuid,
  target_thread uuid,
  target_message uuid,
  body text,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  author uuid;
  next_revision bigint;
  next_sequence bigint;
  person record;
  rest text;
  kept uuid[] := '{}';
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;
  if body is null or length(btrim(body)) not between 1 and 5000 then
    raise exception using errcode = '22023', message = 'comment_body_invalid';
  end if;

  perform 1 from private.document_comment_threads t
  where t.id = target_thread and t.document_id = target_doc for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'comment_thread_not_found';
  end if;
  select m.author_id into author from private.document_comment_messages m
  where m.id = target_message and m.thread_id = target_thread;
  if not found then
    raise exception using errcode = 'P0002', message = 'comment_message_not_found';
  end if;
  if author is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'comment_edit_denied';
  end if;

  -- Longest name first, each using up one occurrence, so "@Anna" does not keep a mention of "Ann".
  rest := body;
  for person in
    select (item ->> 'id')::uuid as id, '@' || (item ->> 'name') as label
    from private.document_comment_messages m, jsonb_array_elements(m.mentions) item
    where m.id = target_message
    order by length(item ->> 'name') desc
  loop
    if position(person.label in rest) > 0 then
      rest := overlay(rest placing '' from position(person.label in rest) for length(person.label));
      kept := kept || person.id;
    end if;
  end loop;

  update private.document_comment_messages m
  set body = btrim(edit_document_comment_message.body),
      mentions = coalesce((
        select jsonb_agg(item order by position) from jsonb_array_elements(m.mentions)
          with ordinality as stored(item, position)
        where (item ->> 'id')::uuid = any(kept)
      ), '[]'::jsonb)
  where m.id = target_message;

  update private.document_comment_threads t set revision = t.revision + 1
  where t.id = target_thread returning t.revision into next_revision;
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
revoke all on function public.edit_document_comment_message(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.edit_document_comment_message(uuid, uuid, uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
