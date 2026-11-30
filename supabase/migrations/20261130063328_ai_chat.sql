create table if not exists private.ai_chat_conversations (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  cleared_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (document_id, user_id)
);

create table if not exists private.ai_chat_generations (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references private.ai_chat_conversations(id) on delete cascade,
  request_id uuid not null,
  revision bigint not null check (revision >= 0),
  state text not null check (state in ('active', 'completed', 'failed')),
  reserved_neurons integer not null check (reserved_neurons > 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (conversation_id, request_id)
);
create unique index if not exists ai_chat_one_active_generation
  on private.ai_chat_generations(conversation_id) where state = 'active';

create table if not exists private.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references private.ai_chat_conversations(id) on delete cascade,
  generation_id uuid references private.ai_chat_generations(id) on delete set null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) between 1 and 12000),
  mode text not null check (mode in ('auto', 'architecture', 'flowchart', 'text')),
  artifact jsonb,
  created_at timestamptz not null default now(),
  check ((role = 'assistant') = (artifact is not null))
);
create index if not exists ai_chat_messages_conversation_created
  on private.ai_chat_messages(conversation_id, created_at desc, id desc);

create table if not exists private.ai_chat_daily_quota (
  quota_date date primary key,
  reserved_neurons integer not null default 0 check (reserved_neurons >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists private.ai_chat_user_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_date date not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, quota_date)
);

alter table private.ai_chat_conversations enable row level security;
alter table private.ai_chat_generations enable row level security;
alter table private.ai_chat_messages enable row level security;
alter table private.ai_chat_daily_quota enable row level security;
alter table private.ai_chat_user_rate_limits enable row level security;
revoke all on table private.ai_chat_conversations, private.ai_chat_generations,
  private.ai_chat_messages, private.ai_chat_daily_quota, private.ai_chat_user_rate_limits
  from public, anon, authenticated;

-- Replace any earlier local-only AI RPC drafts while keeping their tables and data.
drop function if exists public.ai_chat_history(uuid);
drop function if exists public.begin_ai_chat_generation(uuid, uuid, text, text);
drop function if exists public.complete_ai_chat_generation(uuid, uuid, text, jsonb);
drop function if exists public.fail_ai_chat_generation(uuid, uuid);
drop function if exists public.clear_ai_chat(uuid);
drop function if exists public.mark_ai_artifact_inserted(uuid, uuid);
drop function if exists public.ai_document_editor(uuid);
drop function if exists public.ai_artifact_valid(jsonb, uuid);

create function public.ai_document_editor(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.document_session_active() and exists (
    select 1 from public.documents d where d.id = p_document_id and (
      d.owner_id = auth.uid() or exists (
        select 1 from private.document_editors e
        where e.document_id = d.id and e.user_id = auth.uid()
      )
    )
  );
$$;
revoke all on function public.ai_document_editor(uuid) from public, anon, authenticated;

create function public.ai_artifact_valid(p_artifact jsonb, p_request_id uuid) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
declare
  node jsonb;
  edge jsonb;
  node_ids text[] := array[]::text[];
  node_id text;
  edge_from text;
  edge_to text;
  shape_kind text;
  node_kind text;
begin
  if jsonb_typeof(p_artifact) is distinct from 'object'
    or length(p_artifact::text) > 30000
    or p_artifact->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_artifact->>'sourceRequestId' <> p_request_id::text
    or p_artifact->>'status' <> 'ready'
  then return false; end if;
  if p_artifact->>'kind' = 'text' then
    return jsonb_typeof(p_artifact->'text') = 'string'
      and length(p_artifact->>'text') between 1 and 12000;
  end if;
  if p_artifact->>'kind' is distinct from 'diagram'
    or jsonb_typeof(p_artifact->'diagram') is distinct from 'object'
    or jsonb_typeof(p_artifact->'diagram'->'nodes') is distinct from 'array'
    or jsonb_typeof(p_artifact->'diagram'->'edges') is distinct from 'array'
    or jsonb_array_length(p_artifact->'diagram'->'nodes') not between 1 and 30
    or jsonb_array_length(p_artifact->'diagram'->'edges') > 60
  then return false; end if;
  for node in select value from jsonb_array_elements(p_artifact->'diagram'->'nodes') loop
    node_id := node->>'id';
    node_kind := node->>'kind';
    shape_kind := node->>'shape';
    if jsonb_typeof(node) is distinct from 'object'
      or node_id is null
      or node_id !~ '^[A-Za-z0-9_-]{1,64}$'
      or node_id = any(node_ids)
      or jsonb_typeof(node->'label') is distinct from 'string'
      or length(node->>'label') not between 1 and 160
      or (node ? 'description' and (jsonb_typeof(node->'description') is distinct from 'string' or length(node->>'description') > 500))
      or jsonb_typeof(node->'x') is distinct from 'number'
      or jsonb_typeof(node->'y') is distinct from 'number'
      or (node->>'x') !~ '^-?[0-9]+(\.[0-9]+)?$'
      or (node->>'y') !~ '^-?[0-9]+(\.[0-9]+)?$'
      or abs((node->>'x')::numeric) > 10000
      or abs((node->>'y')::numeric) > 10000
      or (node_kind is not null and node_kind not in ('client','service','database','storage','queue','external','group','generic'))
      or (shape_kind is not null and shape_kind not in ('rectangle','rounded','ellipse','diamond'))
    then return false; end if;
    node_ids := array_append(node_ids, node_id);
  end loop;
  for edge in select value from jsonb_array_elements(p_artifact->'diagram'->'edges') loop
    edge_from := edge->>'from';
    edge_to := edge->>'to';
    if jsonb_typeof(edge) is distinct from 'object'
      or jsonb_typeof(edge->'from') is distinct from 'string'
      or jsonb_typeof(edge->'to') is distinct from 'string'
      or edge_from is null or edge_to is null
      or edge_from = edge_to or not edge_from = any(node_ids) or not edge_to = any(node_ids)
      or (edge ? 'label' and (jsonb_typeof(edge->'label') is distinct from 'string' or length(edge->>'label') > 160))
    then return false; end if;
  end loop;
  return true;
exception when others then
  return false;
end;
$$;
revoke all on function public.ai_artifact_valid(jsonb, uuid) from public, anon, authenticated;

create function public.ai_chat_history(p_document_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  select jsonb_build_object(
    'conversation', jsonb_build_object('id', c.id, 'documentId', c.document_id, 'updatedAt', c.updated_at),
    'messages', coalesce((
      select jsonb_agg(row_data order by created_at, id) from (
        select m.created_at, m.id, jsonb_strip_nulls(jsonb_build_object(
          'id', m.id, 'role', m.role, 'content', m.content, 'mode', m.mode,
          'createdAt', m.created_at, 'artifact', m.artifact, 'requestId', g.request_id
        )) as row_data
        from private.ai_chat_messages m
        left join private.ai_chat_generations g on g.id = m.generation_id
        where m.conversation_id = c.id
        order by m.created_at desc, m.id desc limit 20
      ) recent
    ), '[]'::jsonb)
  ) into result
  from private.ai_chat_conversations c
  where c.document_id = p_document_id and c.user_id = auth.uid();
  return coalesce(result, jsonb_build_object('conversation', null, 'messages', '[]'::jsonb));
end;
$$;

create function public.begin_ai_chat_generation(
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

create function public.complete_ai_chat_generation(
  p_document_id uuid, p_request_id uuid, p_response_text text, p_response_artifact jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_generation private.ai_chat_generations%rowtype;
  v_conversation private.ai_chat_conversations%rowtype;
  v_message_id uuid;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  if length(p_response_text) not between 1 and 12000
    or not public.ai_artifact_valid(p_response_artifact, p_request_id)
  then raise invalid_parameter_value; end if;
  select c.* into v_conversation from private.ai_chat_conversations c
    where c.document_id = p_document_id and c.user_id = auth.uid() for update;
  if not found then raise no_data_found; end if;
  select * into v_generation from private.ai_chat_generations
    where conversation_id = v_conversation.id and request_id = p_request_id for update;
  if not found or v_generation.state <> 'active'
    or v_generation.revision <> v_conversation.revision
  then raise no_data_found; end if;

  update private.ai_chat_generations set state = 'completed', completed_at = now()
    where id = v_generation.id;
  insert into private.ai_chat_messages(conversation_id, generation_id, role, content, mode, artifact)
    select v_conversation.id, v_generation.id, 'assistant', p_response_text, u.mode, p_response_artifact
    from private.ai_chat_messages u where u.generation_id = v_generation.id and u.role = 'user'
    returning id into v_message_id;
  update private.ai_chat_conversations set updated_at = now() where id = v_conversation.id;
  return jsonb_build_object('messageId', v_message_id);
end;
$$;

create function public.fail_ai_chat_generation(p_document_id uuid, p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_conversation private.ai_chat_conversations%rowtype;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  select * into v_conversation from private.ai_chat_conversations
    where document_id = p_document_id and user_id = auth.uid() for update;
  if found then
    update private.ai_chat_generations set state = 'failed', completed_at = now()
      where conversation_id = v_conversation.id and request_id = p_request_id
        and state = 'active' and revision = v_conversation.revision;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.clear_ai_chat(p_document_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_conversation private.ai_chat_conversations%rowtype;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  select * into v_conversation from private.ai_chat_conversations
    where document_id = p_document_id and user_id = auth.uid() for update;
  if found then
    update private.ai_chat_conversations
      set revision = revision + 1, cleared_at = now(), updated_at = now()
      where id = v_conversation.id;
    delete from private.ai_chat_messages where conversation_id = v_conversation.id;
    delete from private.ai_chat_generations where conversation_id = v_conversation.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.mark_ai_artifact_inserted(p_document_id uuid, p_artifact_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_artifact jsonb;
begin
  if not public.ai_document_editor(p_document_id) then raise no_data_found; end if;
  update private.ai_chat_messages m
    set artifact = jsonb_set(m.artifact, '{status}', '"inserted"'::jsonb)
  from private.ai_chat_conversations c
  where m.conversation_id = c.id and c.document_id = p_document_id and c.user_id = auth.uid()
    and m.role = 'assistant' and m.artifact->>'id' = p_artifact_id::text
    and m.artifact->>'status' in ('ready', 'inserted')
  returning m.artifact into v_artifact;
  if v_artifact is null then raise no_data_found; end if;
  return v_artifact;
end;
$$;

revoke all on function public.ai_chat_history(uuid),
  public.begin_ai_chat_generation(uuid, uuid, text, text),
  public.complete_ai_chat_generation(uuid, uuid, text, jsonb),
  public.fail_ai_chat_generation(uuid, uuid),
  public.clear_ai_chat(uuid),
  public.mark_ai_artifact_inserted(uuid, uuid) from public, anon;
grant execute on function public.ai_chat_history(uuid),
  public.begin_ai_chat_generation(uuid, uuid, text, text),
  public.complete_ai_chat_generation(uuid, uuid, text, jsonb),
  public.fail_ai_chat_generation(uuid, uuid),
  public.clear_ai_chat(uuid),
  public.mark_ai_artifact_inserted(uuid, uuid) to authenticated;
