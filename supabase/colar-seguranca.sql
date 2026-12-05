-- Advogando: migrações de segurança de 07/12/2026 (rodar uma vez no SQL Editor; pode rodar de novo sem problema)

-- =====================================================================
-- Segurança (auditoria 2026-12 e testes E2E)
--  P0-2  hit_rate_limit e demais SECURITY DEFINER sem EXECUTE para PUBLIC/anon
--  P0-3  fin_expenses.receipt_path só aponta para arquivo da própria despesa; usuário não grava a coluna
--  P1-1  has_perm(): permissões por função no banco (espelho de src/lib/permissions.ts) nas escritas sensíveis
--  P1-13 buckets privados, com limite de tamanho e tipos de arquivo
--  P2-1  admin da plataforma sem bypass no banco pelo JWT (só a service role muda colunas protegidas)
--  P2-8  oabs: o usuário só muda "active" (o resto é pelo servidor)
--  P2-9  payments.raw não é legível pelo usuário
--  P2-10 calendar_feeds: revogação definitiva; só revoked_at é gravável
--  P2-11 grants estreitos: tabelas só do servidor fechadas para authenticated e anon
--  E2E-03 clients.document normalizado (só dígitos/letras, sem máscara) + índice único
--  E2E-06 usuário bloqueado (profiles.is_blocked) não passa nas funções de pertencimento do RLS
-- Idempotente: pode rodar de novo. A service role (servidor, crons, webhooks) ignora RLS e não é afetada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Auxiliares
-- ---------------------------------------------------------------------

-- E2E-06: usuário logado e não bloqueado. Sem sessão (auth.uid() nulo) devolve true: as outras
-- condições (is_member etc.) já negam; assim o SQL Editor e a service role não são afetados.
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

-- Quem está gravando é um usuário final (JWT de usuário ou chave anon), e não a service role nem o SQL Editor.
-- Papel anon/authenticated conta como usuário final mesmo sem "sub" no JWT (não abre as travas de coluna).
create or replace function public.is_end_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.role(), '') <> 'service_role'
     and (auth.uid() is not null or coalesce(auth.role(), '') in ('anon', 'authenticated'));
$$;

-- ---------------------------------------------------------------------
-- 1. E2E-06: funções de pertencimento negam usuário bloqueado
-- ---------------------------------------------------------------------
create or replace function public.is_member(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m where m.office_id = o and m.user_id = auth.uid())
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

create or replace function public.is_office_admin(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid() and m.role in ('owner','admin'))
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;

create or replace function public.can_finance(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.office_members m
                 where m.office_id = o and m.user_id = auth.uid()
                   and (m.role in ('owner','admin') or m.can_finance))
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked);
$$;
-- is_platform_admin() já confere is_blocked (init).

-- Perfil: colegas do escritório só para quem não está bloqueado (o próprio perfil continua legível:
-- requireUser() lê is_blocked com a sessão do usuário para mandar a pessoa para a tela de bloqueio).
drop policy if exists "perfil: ler o próprio" on public.profiles;
create policy "perfil: ler o próprio" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_platform_admin()
         or (public.is_active_user()
             and exists (select 1 from public.office_members a join public.office_members b on a.office_id = b.office_id
                         where a.user_id = auth.uid() and b.user_id = profiles.id)));

-- Tabelas do próprio usuário (sem office_id no filtro): bloqueado não lê nem grava.
do $$
declare t text;
begin
  foreach t in array array['notifications','push_subscriptions','calendar_feeds','support_tickets','support_messages'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || ': usuário ativo', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.is_active_user()) with check (public.is_active_user())',
                   t || ': usuário ativo', t);
  end loop;
end $$;

-- Começar do zero: mesma função, agora também nega titular bloqueado.
create or replace function public.reset_office_areas(p_office uuid, p_areas text[], p_refetch boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  n int;
  m int;
  t text;
begin
  if not exists (
    select 1 from public.office_members om
     where om.office_id = p_office and om.user_id = auth.uid() and om.role = 'owner'
  ) or not public.is_active_user() then
    raise exception 'Só o titular pode apagar dados do escritório.' using errcode = '42501';
  end if;

  if 'financeiro' = any(p_areas) then
    delete from public.financial_entries where office_id = p_office;
    get diagnostics n = row_count;
    foreach t in array array['fin_levantamentos', 'fin_expenses', 'fin_contracts'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('financeiro', n);
  end if;
  if 'tarefas' = any(p_areas) then
    delete from public.tasks where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('tarefas', n);
  end if;
  if 'agenda' = any(p_areas) then
    delete from public.events where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('agenda', n);
  end if;
  if 'prazos' = any(p_areas) then
    delete from public.deadlines where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('prazos', n);
  end if;
  if 'publicacoes' = any(p_areas) then
    delete from public.publications where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('publicacoes', n);
    if p_refetch then
      update public.oabs set first_backfill_done = false, synced_until = null where office_id = p_office;
      if exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'oabs' and column_name = 'djen_stuck_day') then
        execute 'update public.oabs set djen_stuck_day = null, djen_stuck_runs = 0, djen_stuck_page = null,
                        djen_dias_pulados = ''{}''::date[] where office_id = $1' using p_office;
      end if;
    end if;
  end if;
  if 'processos' = any(p_areas) then
    delete from public.processes where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('processos', n);
  end if;
  if 'clientes' = any(p_areas) then
    delete from public.clients where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('clientes', n);
  end if;

  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  values (p_office, auth.uid(), 'office.reset', 'office', p_office::text, jsonb_build_object('areas', p_areas, 'apagados', v));
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 2. P1-1: permissões por função no banco
--    Espelho de src/lib/permissions.ts (FUNCOES_PADRAO, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, resolvePerms).
--    Mudou a lista no TypeScript? Atualize perm_preset() aqui também.
-- ---------------------------------------------------------------------
create or replace function public.perm_preset(p_key text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select case p_key
    when 'socio' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar',
      'processo.criar','processo.editar','processo.excluir','cliente.ver','cliente.editar','cliente.excluir',
      'agenda.editar','tarefa.editar','tarefa.excluir','fin.ver','fin.lancar','fin.baixar','fin.excluir',
      'equipe.ver','equipe.convidar','equipe.gerenciar','funcoes.editar','oab.gerenciar','captura.buscar',
      'ia.configurar','preferencias.editar','plano.ver','plano.gerenciar','auditoria.ver','dados.exportar','dados.importar']
    when 'advogado' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar',
      'processo.criar','processo.editar','cliente.ver','cliente.editar',
      'agenda.editar','tarefa.editar','tarefa.excluir','fin.ver','equipe.ver','captura.buscar','plano.ver']
    when 'estagiario' then array[
      'pub.ver','pub.triar','prazo.lancar','processo.criar','processo.editar','cliente.ver',
      'agenda.editar','tarefa.editar','equipe.ver','captura.buscar']
    when 'secretaria' then array[
      'pub.ver','processo.criar','processo.editar','cliente.ver','cliente.editar',
      'agenda.editar','tarefa.editar','fin.ver','fin.lancar','equipe.ver','captura.buscar']
    when 'financeiro' then array[
      'pub.ver','cliente.ver','cliente.editar','fin.ver','fin.lancar','fin.baixar','fin.excluir',
      'equipe.ver','captura.buscar','plano.ver']
    else null
  end;
$$;

-- A pessoa logada tem a permissão p_perm no escritório p_office?
--  titular: tudo; sócio (admin): tudo menos dados.zerar; membro: função (office_roles ou padrão) + exceções,
--  nunca as permissões só de sócio/titular. Bloqueado ou fora do escritório: false.
create or replace function public.has_perm(p_office uuid, p_perm text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_key text;
  v_perms text[];
  v_allowed boolean;
begin
  if v_uid is null or p_office is null or p_perm is null then return false; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_blocked) then return false; end if;

  select m.role, m.function_key into v_role, v_key
    from public.office_members m where m.office_id = p_office and m.user_id = v_uid;
  if not found then return false; end if;

  if v_role = 'owner' then return true; end if;
  if p_perm = 'dados.zerar' then return false; end if;               -- OWNER_ONLY_PERMS
  if v_role = 'admin' then return true; end if;
  if p_perm in ('equipe.gerenciar', 'funcoes.editar', 'plano.gerenciar') then return false; end if;  -- ADMIN_ONLY_PERMS

  v_key := coalesce(nullif(v_key, ''), 'advogado');
  select r.perms into v_perms from public.office_roles r where r.office_id = p_office and r.key = v_key;
  if not found then
    v_perms := coalesce(public.perm_preset(v_key), public.perm_preset('advogado'));
  end if;

  select mp.allowed into v_allowed from public.member_permissions mp
   where mp.office_id = p_office and mp.user_id = v_uid and mp.perm = p_perm;
  if found then return coalesce(v_allowed, false); end if;

  return p_perm = any(coalesce(v_perms, '{}'::text[]));
end $$;

revoke all on function public.perm_preset(text) from public, anon;
grant execute on function public.perm_preset(text) to authenticated, service_role;

-- ---------- 2a. Financeiro ----------
-- As políticas permissivas (can_finance) continuam; estas são RESTRICTIVE (somam com AND).
--  ler: fin.ver | inserir/editar: fin.lancar ou fin.baixar (o app grava título+baixa nas duas ações)
--  excluir: fin.excluir; fin.baixar também desfaz baixa; quem lançou pode apagar o que gravou há
--  menos de 15 minutos (desfazer de ação que falhou no meio, ex.: contrato sem parcelas).
do $$
declare
  t text;
  v_del text;
begin
  foreach t in array array['financial_entries','fin_contracts','fin_expenses','fin_levantamentos','fin_payments','fin_contacts'] loop
    if to_regclass('public.' || t) is null then continue; end if;

    execute format('drop policy if exists %I on public.%I', t || ': função permite ler', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.has_perm(office_id, ''fin.ver'') or public.is_platform_admin())',
                   t || ': função permite ler', t);

    execute format('drop policy if exists %I on public.%I', t || ': função permite lançar', t);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))',
                   t || ': função permite lançar', t);

    execute format('drop policy if exists %I on public.%I', t || ': função permite editar', t);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar'')) with check (public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))',
                   t || ': função permite editar', t);

    v_del := case t
      when 'fin_contacts' then 'public.has_perm(office_id, ''fin.excluir'')'
      when 'fin_payments' then 'public.has_perm(office_id, ''fin.excluir'') or public.has_perm(office_id, ''fin.baixar'')'
                            || ' or (public.has_perm(office_id, ''fin.lancar'') and created_by = auth.uid() and created_at > now() - interval ''15 minutes'')'
      else 'public.has_perm(office_id, ''fin.excluir'')'
           || ' or ((public.has_perm(office_id, ''fin.lancar'') or public.has_perm(office_id, ''fin.baixar''))'
           || ' and created_by = auth.uid() and created_at > now() - interval ''15 minutes'')'
    end;
    execute format('drop policy if exists %I on public.%I', t || ': função permite excluir', t);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (%s)',
                   t || ': função permite excluir', t, v_del);
  end loop;
end $$;

-- ---------- 2b. Exclusões do trabalho ----------
drop policy if exists "clients: função permite excluir" on public.clients;
create policy "clients: função permite excluir" on public.clients as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'cliente.excluir')
         -- desfazer do cadastro de processo com cliente novo (cliente criado agora pela mesma pessoa)
         or (created_by = auth.uid() and created_at > now() - interval '15 minutes'));

drop policy if exists "processes: função permite excluir" on public.processes;
create policy "processes: função permite excluir" on public.processes as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'processo.excluir'));

drop policy if exists "process_parties: função permite excluir" on public.process_parties;
create policy "process_parties: função permite excluir" on public.process_parties as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'processo.editar'));

drop policy if exists "tasks: função permite excluir" on public.tasks;
create policy "tasks: função permite excluir" on public.tasks as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'tarefa.excluir')
         -- tarefas abertas de um prazo descartado são removidas junto com o descarte (discardDeadline)
         or (deadline_id is not null
             and exists (select 1 from public.deadlines d
                          where d.id = tasks.deadline_id and d.office_id = tasks.office_id
                            and d.status::text = 'descartado')));

-- Tarefa nova já não nasce ligada a prazo (tasks_sem_duplicar_prazo) e o app nunca grava deadline_id:
-- o usuário final também não liga uma tarefa existente a um prazo (senão contornaria tarefa.excluir).
create or replace function public.tasks_keep_deadline()
returns trigger language plpgsql set search_path = '' as $$
begin
  if public.is_end_user() and new.deadline_id is not null and new.deadline_id is distinct from old.deadline_id then
    new.deadline_id := old.deadline_id;
  end if;
  return new;
end $$;
revoke all on function public.tasks_keep_deadline() from public, anon;
drop trigger if exists tasks_keep_deadline on public.tasks;
create trigger tasks_keep_deadline before update on public.tasks
  for each row execute function public.tasks_keep_deadline();

drop policy if exists "deadlines: função permite excluir" on public.deadlines;
create policy "deadlines: função permite excluir" on public.deadlines as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'prazo.descartar')
         -- desfazer do prazo manual que a mesma pessoa acabou de lançar (o evento da Agenda falhou)
         or (public.has_perm(office_id, 'prazo.lancar')
             and explanation ->> 'lancado_por' = auth.uid()::text
             and created_at > now() - interval '15 minutes'));

-- As exceções de "15 minutos" acima dependem de created_at/created_by verdadeiros: o usuário final não
-- escolhe created_at (no INSERT vale now()) nem muda created_at/created_by depois (senão bastaria
-- "renovar" um registro antigo para apagá-lo sem a permissão de excluir).
create or replace function public.keep_creation_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
    if tg_argv[0] = 'by' then new.created_by := old.created_by; end if;
  end if;
  return new;
end $$;
revoke all on function public.keep_creation_columns() from public, anon;

do $$
declare
  t text;
  v_by boolean;
begin
  foreach t in array array['clients','deadlines','financial_entries','fin_contracts','fin_expenses','fin_levantamentos','fin_payments'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'created_at') then continue; end if;
    v_by := exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = t and column_name = 'created_by');
    execute format('drop trigger if exists keep_creation_columns on public.%I', t);
    execute format('create trigger keep_creation_columns before insert or update on public.%I for each row execute function public.keep_creation_columns(%L)',
                   t, case when v_by then 'by' else 'at' end);
  end loop;
end $$;

-- ---------- 2c. Equipe, convites e configurações do escritório ----------
-- O app grava tudo isso pelo servidor (service role); pela API do usuário só com a permissão.
drop policy if exists "escritório: função permite editar" on public.offices;
create policy "escritório: função permite editar" on public.offices as restrictive for update to authenticated
  using (public.has_perm(id, 'preferencias.editar')) with check (public.has_perm(id, 'preferencias.editar'));

do $$
declare
  c text;
begin
  foreach c in array array['insert','update','delete'] loop
    execute format('drop policy if exists %I on public.office_invites', 'convites: função permite (' || c || ')');
    execute format('drop policy if exists %I on public.office_roles', 'funções: função permite (' || c || ')');
    execute format('drop policy if exists %I on public.member_permissions', 'acessos: função permite (' || c || ')');
    if c = 'insert' then
      execute format('create policy %I on public.office_invites as restrictive for insert to authenticated with check (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (insert)');
      execute format('create policy %I on public.office_roles as restrictive for insert to authenticated with check (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (insert)');
      execute format('create policy %I on public.member_permissions as restrictive for insert to authenticated with check (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (insert)');
    elsif c = 'update' then
      execute format('create policy %I on public.office_invites as restrictive for update to authenticated using (public.has_perm(office_id, ''equipe.convidar'')) with check (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (update)');
      execute format('create policy %I on public.office_roles as restrictive for update to authenticated using (public.has_perm(office_id, ''funcoes.editar'')) with check (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (update)');
      execute format('create policy %I on public.member_permissions as restrictive for update to authenticated using (public.has_perm(office_id, ''equipe.gerenciar'')) with check (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (update)');
    else
      execute format('create policy %I on public.office_invites as restrictive for delete to authenticated using (public.has_perm(office_id, ''equipe.convidar''))', 'convites: função permite (delete)');
      execute format('create policy %I on public.office_roles as restrictive for delete to authenticated using (public.has_perm(office_id, ''funcoes.editar''))', 'funções: função permite (delete)');
      execute format('create policy %I on public.member_permissions as restrictive for delete to authenticated using (public.has_perm(office_id, ''equipe.gerenciar''))', 'acessos: função permite (delete)');
    end if;
  end loop;
end $$;

-- Vínculo (papel, função, OAB da pessoa): só quem gerencia a equipe. Antes a própria pessoa também
-- editava o vínculo pela API; o app sempre gravou pelo servidor.
drop policy if exists "membros: admin altera" on public.office_members;
create policy "membros: admin altera" on public.office_members for update to authenticated
  using (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar'))
  with check (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar'));
drop policy if exists "membros: admin remove" on public.office_members;
create policy "membros: admin remove" on public.office_members for delete to authenticated
  using (public.is_office_admin(office_id) and public.has_perm(office_id, 'equipe.gerenciar')
         and user_id <> auth.uid() and role <> 'owner');

-- ---------------------------------------------------------------------
-- 3. P2-1: admin da plataforma não tem bypass no banco pelo JWT
--    As travas de coluna só se abrem para a service role (o painel /admin já grava com ela).
-- ---------------------------------------------------------------------
create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.is_platform_admin := old.is_platform_admin;
    new.is_blocked := old.is_blocked;
    new.email := old.email;
  end if;
  return new;
end $$;

create or replace function public.protect_office_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.plan := old.plan; new.extra_oabs := old.extra_oabs; new.status := old.status;
    new.trial_ends_at := old.trial_ends_at; new.created_by := old.created_by;
  end if;
  return new;
end $$;

create or replace function public.protect_office_referral()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.referral_code := old.referral_code;
    new.referral_credit_months := old.referral_credit_months;
  end if;
  return new;
end $$;

create or replace function public.protect_member_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.office_id := old.office_id;
    new.user_id := old.user_id;
    if old.role = 'owner' or new.role = 'owner' then new.role := old.role; end if;
    if old.user_id = auth.uid() then
      new.role := old.role;
      new.function_key := old.function_key;
    end if;
  end if;
  return new;
end $$;

drop policy if exists "perfil: editar o próprio" on public.profiles;
create policy "perfil: editar o próprio" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "escritório: admins editam" on public.offices;
create policy "escritório: admins editam" on public.offices for update to authenticated
  using (public.is_office_admin(id)) with check (public.is_office_admin(id));

-- Configurações do site, FAQ do chat e feriados: o painel /admin grava com a service role
-- (src/app/admin/actions.ts via adminGuard). Pelo JWT, a flag is_platform_admin não grava mais nada
-- (ex.: trocar o "tracking" que entra no <head> do site ou o orçamento de IA) nem lê configuração privada.
drop policy if exists "config: admin escreve" on public.site_settings;
drop policy if exists "faq: admin escreve" on public.chat_faq;
drop policy if exists "feriados: admin escreve" on public.holidays;
drop policy if exists "config: públicas" on public.site_settings;
create policy "config: públicas" on public.site_settings for select to anon, authenticated using (is_public);
revoke insert, update, delete on public.site_settings, public.chat_faq, public.holidays from authenticated;

-- ---------------------------------------------------------------------
-- 4. P0-3: comprovante da despesa
--    O caminho tem de ser "<office_id>/<id da despesa>/<timestamp>.<ext>" (igual a
--    src/components/app/financeiro/comprovante-path.ts). O usuário não grava receipt_path/receipt_name:
--    só o servidor (service role), depois de conferir o arquivo.
-- ---------------------------------------------------------------------
create or replace function public.fin_expenses_receipt_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if new.receipt_path is not null
     and (tg_op = 'INSERT' or new.receipt_path is distinct from old.receipt_path
          or new.office_id is distinct from old.office_id or new.id is distinct from old.id)
     and new.receipt_path !~ ('^' || new.office_id::text || '/' || new.id::text || '/[0-9]{10,16}\.(pdf|jpg|png|webp|heic)$') then
    raise exception 'Comprovante inválido para esta despesa.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists fin_expenses_receipt_guard on public.fin_expenses;
create trigger fin_expenses_receipt_guard before insert or update on public.fin_expenses
  for each row execute function public.fin_expenses_receipt_guard();

-- Grant por coluna: INSERT/UPDATE em todas as colunas menos receipt_path/receipt_name.
-- (Coluna nova em fin_expenses precisa entrar aqui de novo: rode este bloco depois da migração que a criar.)
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_expenses'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_expenses from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_expenses to authenticated', v_cols, v_cols);
end $$;

-- ---------------------------------------------------------------------
-- 5. P2-8: oabs — incluir, trocar número/UF/titular, verificar e atribuir são do servidor
--    (validação na OAB). Pela API o usuário só pausa/reativa, com a permissão oab.gerenciar.
-- ---------------------------------------------------------------------
revoke insert, update on public.oabs from authenticated;
grant update (active) on public.oabs to authenticated;
drop policy if exists "oabs: função permite editar" on public.oabs;
create policy "oabs: função permite editar" on public.oabs as restrictive for update to authenticated
  using (public.has_perm(office_id, 'oab.gerenciar')) with check (public.has_perm(office_id, 'oab.gerenciar'));
drop policy if exists "oabs: função permite excluir" on public.oabs;
create policy "oabs: função permite excluir" on public.oabs as restrictive for delete to authenticated
  using (public.has_perm(office_id, 'oab.gerenciar'));

-- ---------------------------------------------------------------------
-- 6. P2-9: payments.raw (payload do Pagar.me) só pelo servidor
-- ---------------------------------------------------------------------
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'payments' and column_name <> 'raw';
  execute 'revoke all on public.payments from authenticated';
  execute format('grant select (%s) on public.payments to authenticated', v_cols);
end $$;
revoke insert, update, delete on public.subscriptions from authenticated;
grant select on public.subscriptions to authenticated;

-- ---------------------------------------------------------------------
-- 7. P2-10: calendar_feeds — revogar é definitivo; dono/escritório/token não mudam
-- ---------------------------------------------------------------------
revoke update on public.calendar_feeds from authenticated;
grant update (revoked_at) on public.calendar_feeds to authenticated;

create or replace function public.calendar_feeds_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'Link revogado não pode ser reativado. Gere um link novo.' using errcode = '42501';
  end if;
  new.office_id := old.office_id;
  new.user_id := old.user_id;
  new.scope := old.scope;
  new.token_hash := old.token_hash;
  new.token_hint := old.token_hint;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists calendar_feeds_guard on public.calendar_feeds;
create trigger calendar_feeds_guard before update on public.calendar_feeds
  for each row execute function public.calendar_feeds_guard();

-- ---------------------------------------------------------------------
-- 8. E2E-03: CPF/CNPJ do cliente sempre sem máscara + índice único por escritório
--    Mesma regra de normalizeDoc() em src/lib/doc.ts: só dígitos e letras maiúsculas
--    (CNPJ alfanumérico). Para CPF/CNPJ numéricos fica só dígitos.
-- ---------------------------------------------------------------------
create or replace function public.clients_normalize_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.document := nullif(upper(regexp_replace(coalesce(new.document, ''), '[^0-9A-Za-z]', '', 'g')), '');
  return new;
end $$;
revoke all on function public.clients_normalize_document() from public, anon;
drop trigger if exists clients_normalize_document on public.clients;
create trigger clients_normalize_document before insert or update of document on public.clients
  for each row execute function public.clients_normalize_document();

-- O índice antigo comparava o texto com máscara; sai antes de normalizar (senão a normalização colide).
drop index if exists public.clients_office_document_uniq;

-- Duplicados que só apareceram depois de tirar a máscara: o cliente mais antigo fica com o documento;
-- nos outros o documento vai para as observações (nada se perde) e fica registrado na auditoria.
do $$
declare n int;
begin
  create temporary table if not exists _clients_doc_dup (id uuid primary key, office_id uuid, document text) on commit drop;
  truncate _clients_doc_dup;
  insert into _clients_doc_dup (id, office_id, document)
  select x.id, x.office_id, x.document
    from (
      select c.id, c.office_id, c.document,
             row_number() over (partition by c.office_id, upper(regexp_replace(c.document, '[^0-9A-Za-z]', '', 'g'))
                                order by c.created_at, c.id) as rn
        from public.clients c
       where nullif(upper(regexp_replace(coalesce(c.document, ''), '[^0-9A-Za-z]', '', 'g')), '') is not null
    ) x
   where x.rn > 1;
  get diagnostics n = row_count;

  if n > 0 then
    insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    select d.office_id, null, 'client.document_duplicado', 'client', d.id::text,
           jsonb_build_object('document', d.document, 'motivo', 'CPF/CNPJ igual ao de um cliente mais antigo; movido para as observações')
      from _clients_doc_dup d;

    update public.clients c
       set document = null,
           notes = concat_ws(E'\n', nullif(c.notes, ''),
                             'CPF/CNPJ ' || d.document || ' retirado do cadastro em '
                             || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')
                             || ': já pertence a outro cliente deste escritório.')
      from _clients_doc_dup d
     where c.id = d.id;
    raise notice 'clients: % cliente(s) com CPF/CNPJ repetido tiveram o documento movido para as observações.', n;
  end if;
end $$;

update public.clients
   set document = nullif(upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g')), '')
 where document is not null
   and document is distinct from nullif(upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g')), '');

create unique index if not exists clients_office_document_uniq on public.clients (office_id, document)
  where document is not null and document <> '';

-- ---------------------------------------------------------------------
-- 9. P1-13: buckets privados, com limite e tipos (corrige bucket criado antes à mão)
--    Sem políticas em storage.objects de propósito: envio e leitura só pelo servidor (URL assinada).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('fin-comprovantes', 'fin-comprovantes', false, 10485760,
   array['application/pdf','image/jpeg','image/png','image/webp','image/heic']),
  ('suporte-anexos', 'suporte-anexos', false, 4194304,
   array['application/pdf','image/jpeg','image/png','image/webp']),
  ('certidoes', 'certidoes', false, 10485760,
   array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- 10. P0-2: hit_rate_limit só pela service role, com parâmetros validados
-- ---------------------------------------------------------------------
create or replace function public.hit_rate_limit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  if p_bucket is null or length(p_bucket) = 0 or length(p_bucket) > 200
     or p_max is null or p_max < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'Parâmetros de limite inválidos.' using errcode = '22023';
  end if;
  insert into public.rate_limits as r (bucket, count, window_start)
  values (p_bucket, 1, now())
  on conflict (bucket) do update set
    count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into v_count;
  return v_count <= p_max;
end $$;

-- Todas as SECURITY DEFINER do schema public: nada para PUBLIC/anon/authenticated (no Supabase o
-- authenticated recebe EXECUTE explícito por default privileges); a service role executa tudo.
-- Funções de trigger não precisam de EXECUTE de quem grava (o Postgres não confere ao disparar).
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
  end loop;
end $$;

-- O usuário logado executa só as usadas nas políticas RLS e as RPCs que o app chama com a sessão.
grant execute on function
  public.is_member(uuid), public.is_office_admin(uuid), public.is_platform_admin(), public.office_has_access(uuid),
  public.can_finance(uuid), public.has_perm(uuid, text), public.is_active_user(), public.is_end_user(),
  public.can_see_ticket(uuid), public.oab_volume(uuid, date), public.reset_office_areas(uuid, text[], boolean)
  to authenticated;

-- Só servidor
revoke execute on function public.hit_rate_limit(text, int, int) from public, anon, authenticated;
revoke execute on function public.ai_month_spend() from public, anon, authenticated;
revoke execute on function public.djen_recheck_numeros(date, text, int) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, int, int), public.ai_month_spend(),
  public.djen_recheck_numeros(date, text, int) to service_role;

-- Funções criadas daqui em diante não nascem executáveis por PUBLIC/anon
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

-- ---------------------------------------------------------------------
-- 11. P2-11: grants estreitos (as migrações 10/11 abriram DML para authenticated em tudo)
-- ---------------------------------------------------------------------
-- anon: só o que o site público lê
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select on public.site_settings, public.chat_faq, public.holidays to anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- Só do servidor (service role): o usuário logado não lê nem grava
do $$
declare t text;
begin
  foreach t in array array[
    'trial_registry','rate_limits','fin_reminder_log','deadline_reminders','reminder_digests','fin_receipt_counters',
    'webhook_events','signup_leads','chat_sessions','djen_sync_runs','ai_usage'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('revoke all on public.%I from authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  -- Escrita só do servidor; o usuário lê o que a RLS liberar
  foreach t in array array[
    'activity_log','import_batches','referrals','publication_oabs','process_movements','tribunal_reads'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Ninguém além do servidor trunca ou cria FK/trigger nas tabelas
do $$
declare r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('revoke truncate, references, trigger on public.%I from authenticated', r.relname);
  end loop;
end $$;

-- PostgREST: recarrega o cache do esquema (funções e grants novos)
notify pgrst, 'reload schema';

-- =====================================================================
-- Segurança, 2ª rodada (pendências da auditoria que cruzavam áreas)
--  P1-11 subscriptions: no máximo UMA tentativa de assinatura no cartão em aberto (pending/future) por escritório
--  P1-4  trial_registry: chaves antigas de OAB com zeros à esquerda normalizadas ('oab:UF:0123' -> 'oab:UF:123')
--  P1-2  clients: leitura pela sessão exige cliente.ver (política RESTRICTIVE); busca de processos
--        continua com o nome do cliente mesmo quando quem grava não tem cliente.ver
--  P0-1  office_has_access(): nega escrita quando o período pago + carência acabou, mesmo antes do cron
--  extra purge_chat_sessions(dias): limpeza do chat do site, só pela service role
-- Depende de 20261207000001_seguranca.sql (has_perm, is_end_user etc.).
-- Idempotente: pode rodar de novo. A service role (servidor, crons, webhooks) ignora RLS e não é afetada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. P1-11: uma tentativa de assinatura no CARTÃO em aberto por escritório
--
--    Por que só pending/future (e não também active/paid/past_due):
--    na troca de plano o fluxo é, de propósito, "a assinatura paga continua até a nova ser confirmada"
--    (src/app/api/checkout/route.ts) e o webhook (src/app/api/webhooks/pagarme/route.ts) primeiro marca
--    a nova como "active" e só depois cancela as antigas (cancelOtherSubs, que também cancela no
--    Pagar.me). Um índice único sobre todas as situações vivas barraria o próprio checkout da troca de
--    plano (paga + nova pendente) e a ativação pelo webhook (23505, e o webhook ficaria repetindo).
--
--    Por que só cartão: é a assinatura recorrente, que cobra sozinha. No Pix, o clique duplo gera o MESMO
--    pedido no Pagar.me (chave de idempotência por minuto); com o índice, a segunda requisição falharia no
--    INSERT da assinatura e o checkout cancelaria (cancelCharge) a cobrança que a primeira requisição já
--    entregou ao cliente. Pix pendente não cobra sozinho, expira, o cron cancela, e o webhook cancela as
--    outras tentativas quando um Pix é pago.
--    O checkout já cancela as pendentes antes de criar outra; o índice garante isso também com duas abas.
-- ---------------------------------------------------------------------

-- Duplicadas já existentes (cartão): fica a tentativa mais recente (a mesma regra do checkout); as mais
-- antigas viram "canceled" sem período (nunca foram pagas) e ficam na auditoria para conferência no Pagar.me.
do $$
declare n int;
begin
  with ranked as (
    select s.id,
           row_number() over (partition by s.office_id order by s.created_at desc, s.id desc) as rn
      from public.subscriptions s
     where s.status in ('pending', 'future') and s.payment_method = 'credit_card'
  ), canceladas as (
    update public.subscriptions s
       set status = 'canceled', canceled_at = now(), updated_at = now(), current_period_end = null
      from ranked r
     where s.id = r.id and r.rn > 1
    returning s.id, s.office_id, s.pagarme_subscription_id, s.payment_method, s.plan
  )
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  select c.office_id, null, 'subscription.duplicada_cancelada', 'subscription', c.id::text,
         jsonb_build_object('pagarme_subscription_id', c.pagarme_subscription_id, 'payment_method', c.payment_method,
                            'plan', c.plan,
                            'motivo', 'Outra tentativa de assinatura no cartão mais recente estava em aberto. Confira no Pagar.me se esta ainda cobra.')
    from canceladas c;
  get diagnostics n = row_count;
  if n > 0 then
    raise notice 'subscriptions: % tentativa(s) de cartão duplicada(s) cancelada(s) (ver activity_log subscription.duplicada_cancelada).', n;
  end if;
end $$;

drop index if exists public.subscriptions_uma_tentativa_aberta_uniq;  -- versão anterior deste arquivo (cartão e Pix)
create unique index if not exists subscriptions_uma_tentativa_cartao_uniq
  on public.subscriptions (office_id) where status in ('pending', 'future') and payment_method = 'credit_card';

-- Usado por office_has_access() (item 4): pagamentos por escritório.
create index if not exists payments_office_status_idx on public.payments (office_id, status);

-- ---------------------------------------------------------------------
-- 2. P1-4: trial_registry com a chave canônica da OAB (oabKey() em src/lib/oab.ts):
--    'oab:' || UF maiúscula || ':' || só dígitos, sem zeros à esquerda.
--    Só chaves 'oab:UF:NUM' (as travas 'lock:onboarding:%', 'email:%' e 'doc:%' não são tocadas).
--    Se a chave normalizada já existe (ou duas antigas viram a mesma), fica a mais antiga e as mais
--    novas são apagadas: o bloqueio de segundo teste continua igual.
-- ---------------------------------------------------------------------
with c as (
  select t.key, t.created_at,
         'oab:' || upper(btrim(split_part(t.key, ':', 2))) || ':'
           || regexp_replace(regexp_replace(split_part(t.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
    from public.trial_registry t
   where t.key ~ '^oab:[^:]+:[^:]+$'
), r as (
  select c.key,
         row_number() over (partition by c.canon order by c.created_at, (c.key = c.canon) desc, c.key) as rn
    from c
   where c.canon !~ ':$'          -- número só com zeros: deixa como está
)
delete from public.trial_registry t
 using r
 where t.key = r.key and r.rn > 1;

update public.trial_registry t
   set key = x.canon
  from (
    select t2.key,
           'oab:' || upper(btrim(split_part(t2.key, ':', 2))) || ':'
             || regexp_replace(regexp_replace(split_part(t2.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
      from public.trial_registry t2
     where t2.key ~ '^oab:[^:]+:[^:]+$'
  ) x
 where t.key = x.key
   and x.canon !~ ':$'
   and x.canon <> x.key;

-- ---------------------------------------------------------------------
-- 3. P1-2: leitura de clientes exige cliente.ver (defesa em profundidade; as telas já conferem)
--    RESTRICTIVE: soma (AND) com "clients: membros leem". Titular e sócio sempre passam (has_perm).
--    Exceção: o cliente que a própria pessoa acabou de cadastrar (15 min). Sem ela, quem tem
--    cliente.editar/processo.criar/dados.importar mas não cliente.ver não conseguiria:
--      - cadastrar cliente novo no formulário de processo ou na importação (INSERT ... RETURNING id
--        precisa passar na política de leitura);
--      - desfazer o cliente recém-criado quando o processo falha (DELETE com WHERE também precisa).
--    created_at não é escolhido pelo usuário (keep_creation_columns, migração anterior).
--
--    publications NÃO recebe a mesma trava, de propósito: pub.ver está em todas as funções padrão e
--    fluxos legítimos de quem não tem pub.ver gravam em publications pela sessão com UPDATE ... WHERE
--    (que também passa pelas políticas de leitura): ligar as publicações ao processo recém-cadastrado
--    (linkProcess em src/app/app/_actions/processos.ts), ligar na importação (src/app/api/import) e
--    marcar a publicação como lida ao confirmar o prazo (src/app/app/actions.ts). Com a trava, essas
--    gravações deixariam de acontecer sem erro. As telas e ações já exigem pub.ver para ler.
-- ---------------------------------------------------------------------
drop policy if exists "clients: função permite ler" on public.clients;
create policy "clients: função permite ler" on public.clients as restrictive for select to authenticated
  using (public.has_perm(office_id, 'cliente.ver')
         or public.is_platform_admin()
         or (created_by = auth.uid() and created_at > now() - interval '15 minutes'));

-- A busca de processos (processes.search_text) inclui o nome do cliente. O gatilho rodava com o RLS de
-- quem grava: com a trava acima, quem não tem cliente.ver apagaria o nome do cliente da busca ao editar
-- o processo (e a sócia deixaria de achá-lo pelo nome). Agora roda como dono da tabela, mas só lê
-- cliente e partes do MESMO escritório do processo.
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. P0-1: office_has_access() também confere o período pago
--    Mesma regra de enforceBillingAccess() (src/lib/pagarme.ts) + subscriptionGrantsAccess()
--    (src/lib/plans.ts), usada pelo cron de cobrança (src/app/api/cron/billing/route.ts):
--     - teste: trialing com trial_ends_at no futuro (igual a antes);
--     - active/past_due: libera se
--         a) o escritório nunca cobrou nada (nenhuma assinatura que já cobrou e nenhum pagamento
--            confirmado): cortesia ou ajuste manual; checkout pendente/abandonado não conta;
--         b) o último ajuste manual do admin (activity_log 'admin.office.plan_changed') é posterior à
--            última movimentação de assinatura que já cobrou;
--         c) alguma assinatura que já cobrou ainda cobre hoje:
--            ativa/paga: fim do período (ou criação + 1 mês) + folga do cartão + carência;
--            past_due: fim do período (ou início do atraso) + folga do cartão + carência;
--            cancelada: só até o fim do período pago.
--    Constantes de src/lib/plans.ts: BILLING_GRACE_DAYS = 5, CARD_RENEWAL_TOLERANCE_DAYS = 2.
--    Mudou lá? Mude aqui também.
--    Efeito: entre o fim da carência e a próxima rodada do cron (diária), as escritas pela sessão já
--    são recusadas pelo banco; o cron continua sendo quem muda offices.status.
-- ---------------------------------------------------------------------
create or replace function public.office_billing_ok(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with billed as (
    select s.status, s.payment_method, s.current_period_end, s.created_at, s.updated_at, s.canceled_at
      from public.subscriptions s
     where s.office_id = o
       and (s.status in ('active', 'paid', 'past_due') or (s.status = 'canceled' and s.current_period_end is not null))
  )
  select
    -- a) nunca cobrou
    (not exists (select 1 from billed)
       and not exists (select 1 from public.payments p
                        where p.office_id = o and p.status in ('paid', 'refunded', 'chargedback')))
    -- b) ajuste manual do admin depois da última movimentação de assinatura
    or coalesce(
         (select max(a.created_at) from public.activity_log a
           where a.office_id = o and a.action = 'admin.office.plan_changed')
         > coalesce((select max(greatest(b.created_at, b.updated_at, b.canceled_at)) from billed b), '-infinity'::timestamptz),
         false)
    -- c) período pago (+ carência) ainda vale
    or exists (
         select 1 from billed b
          where case
                  when b.status = 'canceled' then b.current_period_end > now()
                  when b.status in ('active', 'paid') then
                    coalesce(b.current_period_end, b.created_at + interval '1 month')
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  when b.status = 'past_due' then
                    coalesce(b.current_period_end, b.updated_at)
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  else false
                end);
$$;
revoke all on function public.office_billing_ok(uuid) from public, anon, authenticated;
grant execute on function public.office_billing_ok(uuid) to service_role;

create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offices f
     where f.id = o
       and ((f.status = 'trialing' and f.trial_ends_at > now())
            or (f.status in ('active', 'past_due') and public.office_billing_ok(f.id))));
$$;
revoke all on function public.office_has_access(uuid) from public, anon;
grant execute on function public.office_has_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Limpeza do chat do site (LGPD): só a service role (cron/servidor) executa
-- ---------------------------------------------------------------------
create or replace function public.purge_chat_sessions(p_dias int)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_dias is null or p_dias < 1 or p_dias > 3650 then
    raise exception 'Informe de 1 a 3650 dias.' using errcode = '22023';
  end if;
  delete from public.chat_sessions where updated_at < now() - make_interval(days => p_dias);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_chat_sessions(int) from public, anon, authenticated;
grant execute on function public.purge_chat_sessions(int) to service_role;

-- PostgREST: recarrega o cache do esquema
notify pgrst, 'reload schema';
