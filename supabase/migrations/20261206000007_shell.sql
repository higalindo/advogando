-- =====================================================================
-- Shell, notificações, clientes e central de suporte
--  - profiles.prefs (dicas vistas, visita, primeiros passos) e preferências de aviso
--  - push_subscriptions.device_label / last_seen_at (lista de aparelhos)
--  - notifications.kind (categoria) e "excluir a própria notificação"
--  - clients.preferred_channel e CPF/CNPJ único por escritório
--  - support_tickets / support_messages com RLS
-- Idempotente.
-- =====================================================================

-- ---------- Preferências do usuário (itens 29, 81, 62, 109, 117) ----------
alter table public.profiles add column if not exists prefs jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists digest_enabled boolean not null default true;
alter table public.profiles add column if not exists digest_hour smallint not null default 7;
alter table public.profiles add column if not exists notify_publications boolean not null default true;
alter table public.profiles add column if not exists notify_tasks boolean not null default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_digest_hour_check' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_digest_hour_check check (digest_hour between 5 and 11);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_prefs_object_check' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_prefs_object_check check (jsonb_typeof(prefs) = 'object' and octet_length(prefs::text) < 8192);
  end if;
end $$;

comment on column public.profiles.prefs is 'Preferências de interface: {tips:{<tela>:true}, tour_done, passos_ocultos, densidade}.';
comment on column public.profiles.digest_enabled is 'Resumo da manhã (prazos do dia, a confirmar, publicações novas).';
comment on column public.profiles.digest_hour is 'Hora de Brasília (5 a 11) do resumo da manhã.';
comment on column public.profiles.notify_publications is 'Aviso de publicação nova no sino e no celular.';
comment on column public.profiles.notify_tasks is 'Aviso de tarefa atribuída ou movida.';

-- ---------- Aparelhos com push ----------
alter table public.push_subscriptions add column if not exists device_label text;
alter table public.push_subscriptions add column if not exists last_seen_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'push_device_label_len' and conrelid = 'public.push_subscriptions'::regclass) then
    alter table public.push_subscriptions add constraint push_device_label_len check (device_label is null or char_length(device_label) <= 80);
  end if;
end $$;
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- ---------- Notificações: categoria e limpeza pelo dono ----------
alter table public.notifications add column if not exists kind text;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and policyname = 'notificações: dono exclui') then
    create policy "notificações: dono exclui" on public.notifications for delete to authenticated using (user_id = auth.uid());
  end if;
end $$;
create index if not exists notifications_user_unread_idx on public.notifications (user_id) where read_at is null;

-- ---------- Clientes: canal preferido (75) e documento único (76) ----------
alter table public.clients add column if not exists preferred_channel text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_preferred_channel_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_preferred_channel_check
      check (preferred_channel is null or preferred_channel in ('ligacao','whatsapp','email','nenhum'));
  end if;
end $$;

-- Índice único só se ainda não houver duplicados (senão a migração falharia); o app confere de qualquer forma.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'clients_office_document_uniq') then
    if not exists (
      select 1 from public.clients where document is not null and document <> ''
      group by office_id, document having count(*) > 1
    ) then
      create unique index clients_office_document_uniq on public.clients (office_id, document)
        where document is not null and document <> '';
    else
      raise notice 'clients: há CPF/CNPJ duplicados; índice único não criado. Resolva os duplicados e rode de novo.';
    end if;
  end if;
end $$;

-- ---------- Central de suporte (114) ----------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 140),
  category text not null default 'duvida' check (category in ('duvida','prazo','captura','cobranca','sugestao','erro')),
  status text not null default 'aberto' check (status in ('aberto','respondido','resolvido')),
  context jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object' and octet_length(context::text) < 4096),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_office_idx on public.support_tickets (office_id, last_message_at desc);
create index if not exists support_tickets_user_idx on public.support_tickets (user_id, last_message_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, last_message_at desc);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  from_staff boolean not null default false,
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_tickets from anon;
revoke all on public.support_messages from anon;
grant select, insert on public.support_tickets to authenticated;
grant select, insert on public.support_messages to authenticated;
grant all on public.support_tickets to service_role;
grant all on public.support_messages to service_role;

-- Quem vê o chamado: quem abriu, sócios do escritório e admin da plataforma.
create or replace function public.can_see_ticket(t uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.support_tickets s
    where s.id = t and (
      (s.user_id = auth.uid() and public.is_member(s.office_id))
      or public.is_office_admin(s.office_id)
      or public.is_platform_admin()
    )
  );
$$;
revoke all on function public.can_see_ticket(uuid) from public, anon;
grant execute on function public.can_see_ticket(uuid) to authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_tickets' and policyname = 'suporte: ver chamados') then
    create policy "suporte: ver chamados" on public.support_tickets for select to authenticated
      using ((user_id = auth.uid() and public.is_member(office_id)) or public.is_office_admin(office_id) or public.is_platform_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_tickets' and policyname = 'suporte: abrir chamado') then
    create policy "suporte: abrir chamado" on public.support_tickets for insert to authenticated
      with check (user_id = auth.uid() and public.is_member(office_id) and status = 'aberto');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_messages' and policyname = 'suporte: ver mensagens') then
    create policy "suporte: ver mensagens" on public.support_messages for select to authenticated
      using (public.can_see_ticket(ticket_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'support_messages' and policyname = 'suporte: escrever mensagem') then
    create policy "suporte: escrever mensagem" on public.support_messages for insert to authenticated
      with check (author_id = auth.uid() and not from_staff and public.can_see_ticket(ticket_id));
  end if;
end $$;

-- "Resposta nova não vista" por quem abriu (badge da Ajuda some quando a pessoa abre o chamado).
alter table public.support_tickets add column if not exists user_unread boolean not null default false;
create index if not exists support_tickets_unread_idx on public.support_tickets (user_id) where user_unread;

-- Anexos da mensagem: [{ "path": "<office>/<ticket>/<arquivo>", "name": "print.png", "size": 12345, "mime": "image/png" }]
alter table public.support_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'support_messages_attachments_check' and conrelid = 'public.support_messages'::regclass) then
    alter table public.support_messages add constraint support_messages_attachments_check
      check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5 and octet_length(attachments::text) < 4096);
  end if;
end $$;

-- Nova mensagem atualiza o chamado: do cliente reabre; da equipe marca "respondido" e "não visto".
create or replace function public.support_message_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.support_tickets
     set last_message_at = new.created_at,
         status = case when new.from_staff then 'respondido' else 'aberto' end,
         user_unread = new.from_staff
   where id = new.ticket_id;
  return new;
end $$;
revoke all on function public.support_message_touch() from public, anon, authenticated;

drop trigger if exists support_messages_touch on public.support_messages;
create trigger support_messages_touch after insert on public.support_messages
  for each row execute function public.support_message_touch();

-- Anexos dos chamados: bucket privado. Sem políticas em storage.objects de propósito:
-- envio e leitura só pelo servidor (/app/ajuda/suporte/anexo), que confere o chamado e devolve URL assinada.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('suporte-anexos', 'suporte-anexos', false, 4194304,
        array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- ---------- profiles.prefs: gravação atômica (sem perder chave gravada por outra tela ao mesmo tempo) ----------
-- Sem security definer: vale o RLS "perfil: editar o próprio". p_tip marca uma dica como vista sem reescrever as outras.
create or replace function public.profile_prefs_merge(p_patch jsonb default '{}'::jsonb, p_tip text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare v jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'prefs inválidas' using errcode = '22023';
  end if;
  update public.profiles p
     set prefs = case
           when p_tip is null then coalesce(p.prefs, '{}'::jsonb) || p_patch
           else coalesce(p.prefs, '{}'::jsonb) || p_patch
                || jsonb_build_object('tips', coalesce(p.prefs->'tips', '{}'::jsonb) || jsonb_build_object(left(p_tip, 30), true))
         end
   where p.id = auth.uid()
  returning p.prefs into v;
  return v;
end $$;
revoke all on function public.profile_prefs_merge(jsonb, text) from public, anon;
grant execute on function public.profile_prefs_merge(jsonb, text) to authenticated;
