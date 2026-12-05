-- =====================================================================
-- Correções da revisão: modo leitura também no banco e telefone só com dígitos.
-- Idempotente. Não cria tabela nova; nada para anon.
-- =====================================================================

-- ---------- Acesso do escritório (mesma regra de officeHasAccess em src/lib/auth.ts) ----------
-- Já corrigido em 20261204000003_functions.sql; repetido aqui para garantir a regra
-- mesmo em bancos onde aquela migração foi aplicada numa versão antiga.
create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offices f where f.id = o and (
    f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now())
  ));
$$;
revoke all on function public.office_has_access(uuid) from public, anon;
grant execute on function public.office_has_access(uuid) to authenticated, service_role;

-- ---------- Modo leitura no banco ----------
-- As server actions já recusam escrita com o escritório bloqueado (ctxWithAccess), mas as políticas
-- de UPDATE/DELETE do init só conferiam is_member: com a chave anon + sessão dava para editar pela API.
-- Políticas RESTRICTIVE somam (AND) com as permissivas existentes e com as que outras migrações criarem,
-- sem substituí-las. O service role (crons, webhooks, robô do DJEN) ignora RLS e não é afetado.
-- Tabelas de dados do trabalho (as antigas e as das migrações 20261206*). Ficam de fora, de propósito:
-- offices/office_members/office_invites/office_roles/member_permissions (gestão da equipe e cobrança),
-- subscriptions/payments (assinatura precisa funcionar justamente no modo leitura), notifications,
-- push_subscriptions, support_tickets/support_messages (o cliente bloqueado precisa falar com o suporte)
-- e calendar_feeds (revogar um link de agenda vazado tem de continuar possível).
-- Tabela que ainda não existe, ou sem coluna office_id, é pulada; rode de novo depois das outras migrações.
do $$
declare
  t text;
begin
  foreach t in array array[
    'oabs','clients','processes','publications','deadlines','events','tasks','financial_entries',
    'fin_contracts','fin_expenses','fin_levantamentos','fin_payments','fin_contacts','fin_settings',
    'task_labels','checklist_templates','board_settings','process_parties','process_movements','import_batches'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'office_id') then
      continue;
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (insert)') then
      execute format(
        'create policy %I on public.%I as restrictive for insert to authenticated with check (public.office_has_access(office_id))',
        t || ': escrita exige acesso (insert)', t);
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (update)') then
      execute format(
        'create policy %I on public.%I as restrictive for update to authenticated using (public.office_has_access(office_id)) with check (public.office_has_access(office_id))',
        t || ': escrita exige acesso (update)', t);
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': escrita exige acesso (delete)') then
      execute format(
        'create policy %I on public.%I as restrictive for delete to authenticated using (public.office_has_access(office_id))',
        t || ': escrita exige acesso (delete)', t);
    end if;
  end loop;
end $$;

-- ---------- Telefone de cliente só com dígitos ----------
-- createClientAction/updateClientAction passaram a gravar só dígitos; normaliza o legado
-- (clients.search_text é coluna gerada e se recalcula sozinha).
update public.clients
   set phone = nullif(regexp_replace(phone, '\D', '', 'g'), '')
 where phone is not null and phone ~ '\D';

-- ---------- Vínculos só dentro do mesmo escritório (multi-tenant no banco) ----------
-- As FKs (process_id, client_id, deadline_id, publication_id) não olham o escritório, e a API pública
-- (chave anon + sessão) aceita qualquer uuid. Sem isto, um membro poderia ligar a sua tarefa/prazo/
-- lançamento a um processo ou cliente de OUTRO escritório (e gatilhos definer, como as partes vindas
-- da publicação, gravariam no escritório alheio). Confere só quando o vínculo ou o office_id mudam.
create or replace function public.guard_same_office_refs()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_office uuid := (j->>'office_id')::uuid;
  mudou_office boolean := tg_op = 'INSERT' or (o->>'office_id') is distinct from (j->>'office_id');
begin
  if j ? 'process_id' and j->>'process_id' is not null
     and (mudou_office or (o->>'process_id') is distinct from (j->>'process_id'))
     and not exists (select 1 from public.processes x where x.id = (j->>'process_id')::uuid and x.office_id = v_office) then
    raise exception 'Processo não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'client_id' and j->>'client_id' is not null
     and (mudou_office or (o->>'client_id') is distinct from (j->>'client_id'))
     and not exists (select 1 from public.clients x where x.id = (j->>'client_id')::uuid and x.office_id = v_office) then
    raise exception 'Cliente não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'deadline_id' and j->>'deadline_id' is not null
     and (mudou_office or (o->>'deadline_id') is distinct from (j->>'deadline_id'))
     and not exists (select 1 from public.deadlines x where x.id = (j->>'deadline_id')::uuid and x.office_id = v_office) then
    raise exception 'Prazo não pertence ao escritório.' using errcode = '42501';
  end if;
  if j ? 'publication_id' and j->>'publication_id' is not null
     and (mudou_office or (o->>'publication_id') is distinct from (j->>'publication_id'))
     and not exists (select 1 from public.publications x where x.id = (j->>'publication_id')::uuid and x.office_id = v_office) then
    raise exception 'Publicação não pertence ao escritório.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_same_office_refs() from public, anon, authenticated;

-- Nome com "zz_" para rodar depois dos gatilhos que preenchem office_id (ex.: process_parties_office).
do $$
declare
  t text;
begin
  foreach t in array array[
    'processes','publications','deadlines','events','tasks','financial_entries',
    'fin_contracts','fin_expenses','fin_levantamentos','process_parties'
  ] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'office_id') then
      continue;
    end if;
    execute format('drop trigger if exists zz_same_office_refs on public.%I', t);
    execute format('create trigger zz_same_office_refs before insert or update on public.%I
                      for each row execute function public.guard_same_office_refs()', t);
  end loop;
end $$;
