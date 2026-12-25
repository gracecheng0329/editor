-- Deleting a thread removes its messages for good. Only the person who started it
-- or the document owner may do it.
create function public.delete_document_comment_thread(
  target_doc uuid,
  target_thread uuid,
  share_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  creator uuid;
  last_revision bigint;
  next_sequence bigint;
begin
  access_role := private.document_comment_access_role(target_doc, share_token);
  if auth.uid() is null or not public.document_session_active() or access_role is null then
    raise exception using errcode = '42501', message = 'authenticated_document_access_required';
  end if;
  select t.created_by, t.revision into creator, last_revision
  from private.document_comment_threads t
  where t.id = target_thread and t.document_id = target_doc for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'comment_thread_not_found';
  end if;
  if access_role <> 'owner' and creator is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'comment_delete_denied';
  end if;

  delete from private.document_comment_threads t where t.id = target_thread;

  update public.documents set comment_sequence = comment_sequence + 1
  where id = target_doc returning comment_sequence into next_sequence;
  perform realtime.send(
    payload => jsonb_build_object('id', target_thread, 'revision', last_revision + 1, 'sequence', next_sequence),
    event => 'comment_changed',
    topic => 'document-comments:' || target_doc::text,
    private => true
  );
  return jsonb_build_object('id', target_thread);
end;
$$;
revoke all on function public.delete_document_comment_thread(uuid, uuid, text) from public, anon;
grant execute on function public.delete_document_comment_thread(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
