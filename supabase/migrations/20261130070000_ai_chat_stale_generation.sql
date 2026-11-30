create or replace function public.begin_ai_chat_generation(
  p_document_id uuid, p_request_id uuid, p_prompt text, p_mode text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_conversation private.ai_chat_conversations%rowtype;
  v_generation private.ai_chat_generations%rowtype;
  v_today date := (timezone('utc', now()))::date;
  v_reserve integer := 1000;
  v_quota integer;
  v_rate integer;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  if p_mode not in ('auto','architecture','flowchart','text')
    or length(p_prompt) not between 1 and 4000
  then raise invalid_parameter_value; end if;

  insert into private.ai_chat_conversations(document_id, user_id)
  values (p_document_id, auth.uid())
  on conflict(document_id, user_id) do update set updated_at = now()
  returning * into v_conversation;
  select * into v_conversation from private.ai_chat_conversations
    where id = v_conversation.id for update;
  select * into v_generation from private.ai_chat_generations
    where conversation_id = v_conversation.id and request_id = p_request_id;
  if found then
    return jsonb_build_object('state', v_generation.state, 'requestId', p_request_id,
      'conversationId', v_conversation.id, 'revision', v_conversation.revision, 'duplicate', true);
  end if;

  update private.ai_chat_generations set state = 'failed', completed_at = now()
    where conversation_id = v_conversation.id and state = 'active'
      and revision = v_conversation.revision and created_at < now() - interval '3 minutes';
  if exists (select 1 from private.ai_chat_generations
      where conversation_id = v_conversation.id and state = 'active')
  then return jsonb_build_object('state', 'busy'); end if;

  insert into private.ai_chat_daily_quota(quota_date) values (v_today) on conflict do nothing;
  select reserved_neurons into v_quota from private.ai_chat_daily_quota
    where quota_date = v_today for update;
  if v_quota + v_reserve > 10000 then return jsonb_build_object('state', 'quota'); end if;

  insert into private.ai_chat_user_rate_limits(user_id, quota_date, request_count)
    values (auth.uid(), v_today, 1)
  on conflict(user_id, quota_date) do update
    set request_count = private.ai_chat_user_rate_limits.request_count + 1
  returning request_count into v_rate;
  if v_rate > 10 then return jsonb_build_object('state', 'rate'); end if;

  update private.ai_chat_daily_quota
    set reserved_neurons = reserved_neurons + v_reserve, updated_at = now()
    where quota_date = v_today;
  insert into private.ai_chat_generations(conversation_id, request_id, revision, state, reserved_neurons)
    values (v_conversation.id, p_request_id, v_conversation.revision, 'active', v_reserve)
    returning * into v_generation;
  insert into private.ai_chat_messages(conversation_id, generation_id, role, content, mode)
    values (v_conversation.id, v_generation.id, 'user', p_prompt, p_mode);
  update private.ai_chat_conversations set updated_at = now() where id = v_conversation.id;
  return jsonb_build_object('state', 'started', 'requestId', p_request_id,
    'conversationId', v_conversation.id, 'revision', v_conversation.revision);
end;
$$;
