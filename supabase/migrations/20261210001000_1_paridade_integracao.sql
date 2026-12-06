-- =====================================================================
-- Paridade: integração das permissões finas (20261210000800_1_paridade_escritorio)
-- As telas e ações passam a aceitar, além de sócios, quem tem a permissão na função:
--  1. board.configurar  -> board_settings (configurar o quadro)
--  2. board.modelos     -> task_labels (editar/aposentar etiquetas) e checklist_templates (modelos)
--  3. fin.configurar    -> fin_settings (Pix, recibo, mensagem e avisos de cobrança)
-- Só soma políticas permissivas (as de sócio continuam). As restritivas existentes
-- (acesso do escritório, usuário ativo) seguem valendo. Idempotente. Nenhuma tabela nova.
-- =====================================================================

-- ---------- 1. Configuração do quadro ----------
do $$
begin
  if to_regclass('public.board_settings') is null then return; end if;
  drop policy if exists "board_settings: função permite configurar (insert)" on public.board_settings;
  create policy "board_settings: função permite configurar (insert)" on public.board_settings for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar') and public.office_has_access(office_id));
  drop policy if exists "board_settings: função permite configurar (update)" on public.board_settings;
  create policy "board_settings: função permite configurar (update)" on public.board_settings for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'))
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'));
end $$;

-- ---------- 2. Etiquetas e modelos de checklist ----------
do $$
begin
  if to_regclass('public.task_labels') is not null then
    drop policy if exists "task_labels: função permite editar" on public.task_labels;
    create policy "task_labels: função permite editar" on public.task_labels for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;

  if to_regclass('public.checklist_templates') is not null then
    drop policy if exists "checklist_templates: função permite criar" on public.checklist_templates;
    create policy "checklist_templates: função permite criar" on public.checklist_templates for insert to authenticated
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos') and public.office_has_access(office_id));
    drop policy if exists "checklist_templates: função permite editar" on public.checklist_templates;
    create policy "checklist_templates: função permite editar" on public.checklist_templates for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;
end $$;

-- ---------- 3. Configurações do financeiro ----------
-- Precisa também do acesso ao financeiro (can_finance), como na leitura.
do $$
begin
  if to_regclass('public.fin_settings') is null then return; end if;
  drop policy if exists "fin_settings: função permite configurar (insert)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (insert)" on public.fin_settings for insert to authenticated
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar')
                and public.office_has_access(office_id));
  drop policy if exists "fin_settings: função permite configurar (update)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (update)" on public.fin_settings for update to authenticated
    using (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'))
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'));
end $$;

notify pgrst, 'reload schema';
