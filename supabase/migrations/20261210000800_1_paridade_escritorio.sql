-- =====================================================================
-- Paridade do Escritório (equipe, funções, acessos, começar do zero)
--  1. perm_preset(): espelho da nova matriz de src/lib/permissions.ts (FUNCOES_PADRAO), com as
--     permissões finas por ação (processo.cliente, documento.enviar, pub.decidir, board.conferir,
--     fin.despesas, importacao.desfazer, equipe.email...).
--  2. Funções gravadas pelo escritório (office_roles.perms): ganham as permissões novas derivadas das
--     que já tinham, para ninguém perder o que já fazia.
--  3. office_members.can_finance recalculado pela nova matriz (exceção > função gravada > padrão).
--  4. fin_expenses: quem tem só "fin.despesas" lança e vê as próprias despesas.
--  5. reset_office_areas(): novas áreas "documentos" e "importacoes"; apagar publicações sem apagar
--     prazos só desfaz o vínculo.
-- Idempotente: pode rodar mais de uma vez. Nenhuma tabela nova.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Matriz padrão das funções (mudou a lista no TypeScript? atualize aqui também)
-- ---------------------------------------------------------------------
create or replace function public.perm_preset(p_key text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select case p_key
    when 'socio' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir','prazo.passar',
      'processo.criar','processo.editar','processo.excluir','processo.cliente','processo.responsavel_cadastro','processo.responsavel',
      'documento.enviar','documento.gerir_outros','peca.selar',
      'cliente.ver','cliente.editar','cliente.excluir','cliente.consentimento','cliente.juntar','cliente.exportar','cliente.anonimizar',
      'anotacao.remover_outros','cliente.whatsapp',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.configurar','board.modelos',
      'fin.ver','fin.lancar','fin.baixar','fin.excluir','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','equipe.convidar','equipe.gerenciar','funcoes.editar','equipe.acompanhar','equipe.email',
      'oab.gerenciar','captura.buscar','captura.todas','ia.configurar','preferencias.editar',
      'plano.ver','plano.gerenciar','auditoria.ver','dados.exportar','dados.importar','importacao.desfazer']
    when 'advogado' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir',
      'processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','cliente.consentimento','cliente.whatsapp',
      'documento.enviar','peca.selar',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.modelos',
      'fin.despesas','equipe.ver','captura.buscar','dados.importar']
    when 'estagiario' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.baixar','processo.criar','processo.editar',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'secretaria' then array[
      'pub.ver','prazo.lancar','processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'financeiro' then array[
      'pub.ver','cliente.ver','cliente.editar','documento.enviar',
      'fin.ver','fin.lancar','fin.baixar','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','captura.buscar']
    else null
  end;
$$;

revoke all on function public.perm_preset(text) from public, anon;
grant execute on function public.perm_preset(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Funções gravadas: acrescenta as permissões finas derivadas das antigas (só soma, nunca tira)
-- ---------------------------------------------------------------------
create or replace function public._paridade_perms_derivadas(p text[])
returns text[] language sql immutable set search_path = '' as $$
  select array(select distinct x from unnest(
    p
    || case when p @> array['processo.editar','cliente.editar'] then array['processo.cliente'] else '{}'::text[] end
    || case when p @> array['processo.criar','cliente.editar'] then array['processo.responsavel_cadastro'] else '{}'::text[] end
    || case when p && array['processo.editar','cliente.editar'] then array['documento.enviar'] else '{}'::text[] end
    || case when 'prazo.confirmar' = any(p) then array['pub.decidir','prazo.responsavel','prazo.reabrir','peca.selar',
                                                     'board.conferir','board.protocolar_direto','cliente.whatsapp','cliente.consentimento']
            else '{}'::text[] end
    || case when 'cliente.excluir' = any(p) then array['cliente.juntar','cliente.anonimizar','anotacao.remover_outros'] else '{}'::text[] end
    || case when p @> array['cliente.excluir','dados.exportar'] then array['cliente.exportar'] else '{}'::text[] end
    || case when 'processo.excluir' = any(p) then array['documento.gerir_outros'] else '{}'::text[] end
    || case when 'tarefa.excluir' = any(p) then array['tarefa.outros','board.modelos'] else '{}'::text[] end
    || case when 'preferencias.editar' = any(p) then array['board.configurar'] else '{}'::text[] end
    || case when 'oab.gerenciar' = any(p) then array['captura.todas'] else '{}'::text[] end
    || case when 'dados.importar' = any(p) then array['importacao.desfazer'] else '{}'::text[] end
    || case when 'equipe.convidar' = any(p) then array['equipe.email'] else '{}'::text[] end
    || case when p && array['fin.ver','fin.lancar'] then array['fin.despesas'] else '{}'::text[] end
    || case when 'fin.lancar' = any(p) then array['fin.contratos'] else '{}'::text[] end
    || case when 'fin.ver' = any(p) then array['fin.exportar'] else '{}'::text[] end
    || case when 'fin.excluir' = any(p) then array['fin.configurar'] else '{}'::text[] end
  ) as x order by x);
$$;

do $$
begin
  if to_regclass('public.office_roles') is not null then
    update public.office_roles r
       set perms = public._paridade_perms_derivadas(r.perms), updated_at = now()
     where not (r.perms @> public._paridade_perms_derivadas(r.perms));
  end if;
end $$;

drop function if exists public._paridade_perms_derivadas(text[]);

-- ---------------------------------------------------------------------
-- 3. can_finance pela nova matriz (titular e sócios continuam liberados pela própria can_finance())
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'office_members' and column_name = 'can_finance')
     and to_regclass('public.office_roles') is not null
     and to_regclass('public.member_permissions') is not null then
    -- protect_member_finance() desfaz a mudança de can_finance fora de service_role/sócio (a migração roda sem JWT):
    -- desliga o gatilho só durante este UPDATE (na mesma transação; se algo falhar, volta tudo).
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members disable trigger office_members_protect_finance;
    end if;
    update public.office_members m
       set can_finance = coalesce(
             (select mp.allowed from public.member_permissions mp
               where mp.office_id = m.office_id and mp.user_id = m.user_id and mp.perm = 'fin.ver'),
             'fin.ver' = any(coalesce(
               (select r.perms from public.office_roles r
                 where r.office_id = m.office_id and r.key = coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset(coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset('advogado'))))
     where m.role = 'member';
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members enable trigger office_members_protect_finance;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Despesas: "fin.despesas" lança e vê as próprias despesas, sem abrir o resto do financeiro
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.fin_expenses') is null then return; end if;

  -- restritivas (somam com AND): passam a aceitar quem só lança despesas, limitado ao que a pessoa gravou
  drop policy if exists "fin_expenses: função permite ler" on public.fin_expenses;
  create policy "fin_expenses: função permite ler" on public.fin_expenses as restrictive for select to authenticated
    using (public.has_perm(office_id, 'fin.ver') or public.is_platform_admin()
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite lançar" on public.fin_expenses;
  create policy "fin_expenses: função permite lançar" on public.fin_expenses as restrictive for insert to authenticated
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite editar" on public.fin_expenses;
  create policy "fin_expenses: função permite editar" on public.fin_expenses as restrictive for update to authenticated
    using (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()))
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  -- permissivas: membros sem acesso ao financeiro (can_finance) mas com "fin.despesas"
  drop policy if exists "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses for select to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas insere" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas insere" on public.fin_expenses for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid())
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());
end $$;

-- ---------------------------------------------------------------------
-- 5. Começar do zero: documentos, histórico de importações e publicações sem levar os prazos
-- ---------------------------------------------------------------------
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
    -- prazos que ficam perdem só o vínculo com a publicação apagada
    if not ('prazos' = any(p_areas)) and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deadlines' and column_name = 'publication_id') then
      execute 'update public.deadlines set publication_id = null where office_id = $1 and publication_id is not null' using p_office;
    end if;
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
  if 'documentos' = any(p_areas) then
    -- só as linhas: os arquivos no Storage são removidos pelo servidor (resetOfficeAreas) antes desta chamada
    n := 0;
    foreach t in array array['process_documents', 'client_documents'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('documentos', n);
  end if;
  if 'processos' = any(p_areas) then
    delete from public.processes where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('processos', n);
  end if;
  if 'clientes' = any(p_areas) then
    delete from public.clients where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('clientes', n);
  end if;
  if 'importacoes' = any(p_areas) and to_regclass('public.import_batches') is not null then
    -- processos e clientes importados ficam (import_batch_id vira null)
    delete from public.import_batches where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('importacoes', n);
  end if;

  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  values (p_office, auth.uid(), 'office.reset', 'office', p_office::text, jsonb_build_object('areas', p_areas, 'apagados', v));
  return v;
end $$;

revoke all on function public.reset_office_areas(uuid, text[], boolean) from public, anon;
grant execute on function public.reset_office_areas(uuid, text[], boolean) to authenticated, service_role;
