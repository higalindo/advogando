-- =====================================================================
-- Processos: paridade de funções
--  1. processes: nome curto, autor do cadastro, resumo da IA (cache), sugestões da IA (cache),
--     IA desligada por processo.
--  2. process_parties.papel: papel processual (Autor, Réu, Requerente... 22 papéis).
--  3. process_notes: anotações da equipe na linha do tempo (autor e data).
--  4. process_documents + bucket privado "processos-documentos" (até 30 MB por arquivo).
--  5. process_visits: última visita de cada pessoa à ficha ("Com novidade desde a sua última visita").
--  6. Busca: CPF/CNPJ (só dígitos) das partes e o nome curto (o do cliente fica fora: exige cliente.ver).
--  7. process_overview: título "Autor x Réu e outros", resumo da IA de uma linha, novidade com
--     andamento e anotação de outra pessoa; "encerrados" = arquivado ou fase Encerrado.
--
-- As fases "instrucao"/"sentenca" e a área "bancario" entram nos checks em 20261210000400_1_paridade_board.sql.
-- Idempotente: pode rodar de novo sem efeito colateral. Tabelas novas com RLS por escritório
-- (is_member + has_perm), no mesmo padrão de process_parties e client_notes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colunas novas em processes
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists nome_curto text;
alter table public.processes add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.processes alter column created_by set default auth.uid();
alter table public.processes add column if not exists ia_desligada boolean not null default false;
-- {"titulo": "...", "linha": "...", "bullets": [{"texto": "...", "pub": "<uuid>", "data": "AAAA-MM-DD"}],
--  "mudou": [...], "atencao": [...], "proximo": {"texto": "...", "pub": ..., "data": ...}, "base": 3, "ate": "AAAA-MM-DD"}
alter table public.processes add column if not exists resumo_ia jsonb;
alter table public.processes add column if not exists resumo_ia_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_por uuid references auth.users(id) on delete set null;
-- Sugestões de campos lidas pela IA (card "Sugestões"), guardadas para não reler a cada visita
alter table public.processes add column if not exists ia_sugestoes jsonb;
alter table public.processes add column if not exists ia_sugestoes_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_nome_curto_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_nome_curto_check
      check (nome_curto is null or char_length(nome_curto) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_resumo_ia_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_resumo_ia_check
      check ((resumo_ia is null or (jsonb_typeof(resumo_ia) = 'object' and pg_column_size(resumo_ia) <= 20000))
             and (ia_sugestoes is null or (jsonb_typeof(ia_sugestoes) = 'array' and pg_column_size(ia_sugestoes) <= 30000)));
  end if;
end $$;

comment on column public.processes.nome_curto is 'Nome curto do processo (título na lista e na ficha). Vazio: "Autor x Réu e outros".';
comment on column public.processes.resumo_ia is 'Resumo do processo gerado pela IA a partir das publicações (cache).';
comment on column public.processes.ia_desligada is 'IA desligada só neste processo (resumo e sugestões).';

-- ---------------------------------------------------------------------
-- 2. Papel processual da parte
-- ---------------------------------------------------------------------
alter table public.process_parties add column if not exists papel text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'process_parties_papel_check' and conrelid = 'public.process_parties'::regclass) then
    alter table public.process_parties add constraint process_parties_papel_check check (papel is null or papel in (
      'autor','reu','requerente','requerido','reclamante','reclamado','exequente','executado','embargante','embargado',
      'agravante','agravado','apelante','apelado','impetrante','impetrado','litisconsorte','interessado',
      'terceiro_interessado','assistente','denunciado','outro'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Anotações da equipe
-- ---------------------------------------------------------------------
create table if not exists public.process_notes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists process_notes_process_idx on public.process_notes (process_id, created_at desc);
create index if not exists process_notes_office_idx on public.process_notes (office_id);

-- ---------------------------------------------------------------------
-- 4. Documentos do processo
-- ---------------------------------------------------------------------
create table if not exists public.process_documents (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  path text not null,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 31457280),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists process_documents_path_uniq on public.process_documents (path);
create index if not exists process_documents_process_idx on public.process_documents (process_id, created_at desc);
create index if not exists process_documents_office_idx on public.process_documents (office_id);

-- ---------------------------------------------------------------------
-- 5. Última visita à ficha (por pessoa)
-- ---------------------------------------------------------------------
create table if not exists public.process_visits (
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  seen_at timestamptz not null default now(),
  primary key (process_id, user_id)
);
create index if not exists process_visits_user_idx on public.process_visits (user_id, office_id);

-- O processo da linha precisa ser do mesmo escritório (as três tabelas)
create or replace function public.process_child_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'processo de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.process_child_same_office() from public, anon, authenticated;

drop trigger if exists process_notes_same_office on public.process_notes;
create trigger process_notes_same_office before insert or update of process_id, office_id on public.process_notes
  for each row execute function public.process_child_same_office();
drop trigger if exists process_documents_same_office on public.process_documents;
create trigger process_documents_same_office before insert or update of process_id, office_id on public.process_documents
  for each row execute function public.process_child_same_office();
drop trigger if exists process_visits_same_office on public.process_visits;
create trigger process_visits_same_office before insert or update of process_id, office_id on public.process_visits
  for each row execute function public.process_child_same_office();

-- created_at/created_by verdadeiros (mesma trava das outras tabelas, 20261207000001_seguranca)
do $$
begin
  if to_regprocedure('public.keep_creation_columns()') is not null then
    drop trigger if exists keep_creation_columns on public.process_notes;
    create trigger keep_creation_columns before insert or update on public.process_notes
      for each row execute function public.keep_creation_columns('by');
    drop trigger if exists keep_creation_columns on public.process_documents;
    create trigger keep_creation_columns before insert or update on public.process_documents
      for each row execute function public.keep_creation_columns('by');
  end if;
end $$;

alter table public.process_notes enable row level security;
alter table public.process_documents enable row level security;
alter table public.process_visits enable row level security;

drop policy if exists "process_notes: membros leem" on public.process_notes;
drop policy if exists "process_notes: função permite anotar" on public.process_notes;
drop policy if exists "process_notes: autor ou sócio apaga" on public.process_notes;
create policy "process_notes: membros leem" on public.process_notes for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "process_notes: função permite anotar" on public.process_notes for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'processo.editar')
              and public.office_has_access(office_id) and created_by = auth.uid());
create policy "process_notes: autor ou sócio apaga" on public.process_notes for delete to authenticated
  using (public.is_member(office_id) and (created_by = auth.uid() or public.is_office_admin(office_id)));

-- Documentos: a sessão só lê e apaga a linha; quem grava é o servidor (service role), depois de conferir o arquivo.
drop policy if exists "process_documents: membros leem" on public.process_documents;
drop policy if exists "process_documents: função permite apagar" on public.process_documents;
create policy "process_documents: membros leem" on public.process_documents for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- Apaga o próprio documento (documento.enviar) ou o de outra pessoa (documento.gerir_outros), como em client_documents.
create policy "process_documents: função permite apagar" on public.process_documents for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'documento.enviar'))
              or public.has_perm(office_id, 'documento.gerir_outros')));

drop policy if exists "process_visits: dono lê" on public.process_visits;
drop policy if exists "process_visits: dono grava" on public.process_visits;
drop policy if exists "process_visits: dono atualiza" on public.process_visits;
create policy "process_visits: dono lê" on public.process_visits for select to authenticated
  using (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono grava" on public.process_visits for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono atualiza" on public.process_visits for update to authenticated
  using (user_id = auth.uid() and public.is_member(office_id)) with check (user_id = auth.uid() and public.is_member(office_id));

revoke all on public.process_notes, public.process_documents, public.process_visits from anon;
revoke all on public.process_notes, public.process_documents, public.process_visits from authenticated;
grant select, insert, delete on public.process_notes to authenticated;
grant select, delete on public.process_documents to authenticated;
grant select, insert, update on public.process_visits to authenticated;
grant all on public.process_notes, public.process_documents, public.process_visits to service_role;

-- Bucket privado (sem políticas em storage.objects: só o servidor lê e grava, com URL assinada)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('processos-documentos', 'processos-documentos', false, 31457280,
        array['application/pdf','image/jpeg','image/png','image/heic','image/webp',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Bytes guardados nos documentos de processos do escritório (a cota de 5 GB soma com os do cliente).
create or replace function public.process_storage_bytes(p_office uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when public.is_member(p_office) or public.is_platform_admin() or coalesce(auth.role(), '') = 'service_role'
              then coalesce((select sum(d.size_bytes) from public.process_documents d where d.office_id = p_office), 0)::bigint
              else 0::bigint end;
$$;
revoke all on function public.process_storage_bytes(uuid) from public, anon;
grant execute on function public.process_storage_bytes(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Busca com CPF/CNPJ das partes (só dígitos) e nome curto
--    O CPF/CNPJ do cliente NÃO entra: processes é legível por qualquer membro, e clients exige cliente.ver.
--    A lista de processos casa o documento do cliente lendo clients (RLS) e filtrando por client_id.
-- ---------------------------------------------------------------------
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    coalesce((select string_agg(regexp_replace(pp.documento, '\D', '', 'g'), ' ') from public.process_parties pp
               where pp.process_id = new.id and pp.office_id = new.office_id and pp.documento is not null), '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.nome_curto, new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;
drop trigger if exists processes_search on public.processes;
create trigger processes_search before insert or update of numero, numero_mask, tribunal, classe, orgao, client_id, nome_curto, search_text
  on public.processes
  for each row execute function public.processes_search_trg();

-- Parte com documento alterado também recalcula a busca
drop trigger if exists process_parties_touch on public.process_parties;
create trigger process_parties_touch after insert or update of nome, documento, process_id or delete on public.process_parties
  for each row execute function public.process_parties_touch();

-- Cliente renomeado: atualiza a busca dos processos dele (o CPF/CNPJ do cliente não entra na busca)
create or replace function public.clients_name_touch_processes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.processes set search_text = null where client_id = new.id and office_id = new.office_id;
  end if;
  return null;
end $$;
revoke all on function public.clients_name_touch_processes() from public, anon, authenticated;
drop trigger if exists clients_name_processes on public.clients;
create trigger clients_name_processes after update of name on public.clients
  for each row execute function public.clients_name_touch_processes();

-- Recalcula a busca dos processos com parte que tem CPF/CNPJ, e dos que têm cliente com documento
-- (assim sai de search_text o CPF/CNPJ do cliente, caso uma versão anterior desta migração o tenha gravado)
update public.processes p set search_text = null
 where exists (select 1 from public.clients c where c.id = p.client_id and c.document is not null and c.document <> '')
    or exists (select 1 from public.process_parties pp where pp.process_id = p.id and pp.documento is not null);

-- ---------------------------------------------------------------------
-- 7. Visão da lista
-- ---------------------------------------------------------------------
drop view if exists public.process_overview;
create view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  p.nome_curto,
  -- Título: nome curto ou "Autor x Réu e outros" (sem partes: null, a tela mostra o número)
  coalesce(nullif(btrim(p.nome_curto), ''),
    case when pa.autor is null and pa.reu is null then null
         else concat_ws(' x ', coalesce(pa.autor, 'Parte autora'), pa.reu)
              || case when pa.n_ativo > 1 or pa.n_passivo > 1 then ' e outros' else '' end end) as titulo,
  case when p.ia_desligada then null else p.resumo_ia->>'linha' end as resumo_linha,
  case when p.ia_desligada then null else p.resumo_ia_em end as resumo_em,
  d.data_fim as prox_fim,
  d.meta_interna as prox_meta,
  d.status::text as prox_status,
  coalesce(s.sugeridos, 0)::int as sugeridos,
  coalesce(n.novas, 0)::int as novas,
  u.ultima as ultima_mov,
  coalesce(u.ultima, (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and p.etapa <> 'encerrado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
  -- Novidade: publicação nova sem leitura, ou andamento / anotação de outra pessoa depois da última visita
  -- (sem visita registrada, conta o que chegou nos últimos 7 dias)
  (coalesce(n.novas, 0) > 0
   or exists (select 1 from public.process_movements m
               where m.process_id = p.id and m.office_id = p.office_id
                 and m.created_at > coalesce(v.seen_at, now() - interval '7 days'))
   or exists (select 1 from public.process_notes pn
               where pn.process_id = p.id and pn.office_id = p.office_id
                 and pn.created_by is distinct from auth.uid()
                 and pn.created_at > coalesce(v.seen_at, now() - interval '7 days'))) as novidade,
  (p.status = 'arquivado' or p.etapa = 'encerrado') as encerrado
from public.processes p
left join public.clients c on c.id = p.client_id
left join public.process_visits v on v.process_id = p.id and v.user_id = auth.uid()
left join lateral (
  select
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as autor,
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as reu,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo') as n_ativo,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo') as n_passivo
) pa on true
left join lateral (
  select dl.data_fim, dl.meta_interna, dl.status
  from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id
    and dl.status in ('sugerido', 'confirmado') and dl.done_at is null
  order by dl.data_fim asc nulls last
  limit 1
) d on true
left join lateral (
  select count(*) as sugeridos from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id and dl.status = 'sugerido' and dl.done_at is null
) s on true
left join lateral (
  select count(*) as novas from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id and pu.status = 'nova' and pu.ativo
) n on true
left join lateral (
  select max(pu.data_disponibilizacao) as ultima from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id
) u on true;

revoke all on public.process_overview from anon;
grant select on public.process_overview to authenticated, service_role;

create index if not exists process_movements_created_idx on public.process_movements (process_id, created_at desc);

-- Contadores das visões numa consulta só. "Ativos" = não encerrados (nem arquivado, nem fase Encerrado).
create or replace function public.process_counts(p_office uuid)
returns table (precisam bigint, novidade bigint, ativos bigint, encerrados bigint, total bigint)
language sql stable security invoker set search_path = '' as $$
  select
    count(*) filter (where o.precisa),
    count(*) filter (where o.novidade),
    count(*) filter (where not o.encerrado),
    count(*) filter (where o.encerrado),
    count(*)
  from public.process_overview o
  where o.office_id = p_office;
$$;
revoke all on function public.process_counts(uuid) from public, anon;
grant execute on function public.process_counts(uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (colunas, tabelas, visão e funções novas)
notify pgrst, 'reload schema';
