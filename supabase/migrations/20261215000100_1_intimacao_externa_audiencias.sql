-- =====================================================================
-- 2.1 Intimação colada ou enviada (fora do DJEN) e 3.1 Audiência detectada vira compromisso sugerido.
--
--  1. publications.origem ('djen' | 'externa'): de onde veio a publicação. A intimação colada pelo usuário
--     entra pela rota /api/intimacao-externa (service role, depois de conferir a permissão "prazo.lancar").
--     O hash dela começa com 'ext:' (sha256 do texto normalizado): a mesma intimação colada duas vezes não
--     duplica (unique office_id, hash já existente). Sem esta coluna o app reconhece a origem pelo prefixo.
--  2. audiencias_sugeridas: audiência ou sessão de julgamento lida numa publicação, à espera de alguém
--     "Confirmar na agenda" (cria o compromisso de verdade, com os lembretes normais) ou descartar.
--     Uma linha por publicação + data/hora (unique office_id, chave): nunca duplica.
--
-- Idempotente. RLS: membros leem; gravar e decidir exige a permissão "agenda.editar" (has_perm). As sugestões
-- são criadas pelo servidor (service role) a partir das publicações do próprio escritório.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. publications.origem
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'publications' and column_name = 'origem') then
    alter table public.publications add column origem text not null default 'djen';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'publications_origem_check' and conrelid = 'public.publications'::regclass) then
    alter table public.publications add constraint publications_origem_check check (origem in ('djen', 'externa'));
  end if;
end $$;

comment on column public.publications.origem is
  'djen = capturada do DJEN; externa = intimação colada ou enviada em PDF pelo usuário (PJe, eproc, e-SAJ, Domicílio…). Detalhes em ai_json->externa.';

-- Linhas gravadas antes desta migração (hash com o prefixo da intimação externa)
update public.publications set origem = 'externa' where hash like 'ext:%' and origem <> 'externa';

create index if not exists publications_externas_idx on public.publications (office_id, created_at desc) where origem = 'externa';

-- ---------------------------------------------------------------------
-- 2. audiencias_sugeridas
-- ---------------------------------------------------------------------
create table if not exists public.audiencias_sugeridas (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  publication_id uuid not null references public.publications(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  chave text not null,
  data date not null,
  hora text,
  tipo text not null default 'Audiência',
  modalidade text,
  link text,
  local text,
  partes text[] not null default '{}',
  trecho text,
  origem text not null default 'ia',
  status text not null default 'sugerida',
  event_id uuid references public.events(id) on delete set null,
  decidido_por uuid references auth.users(id) on delete set null,
  decidido_em timestamptz,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_chave_key' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_chave_key unique (office_id, chave);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_status_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_status_check check (status in ('sugerida', 'confirmada', 'descartada'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_origem_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_origem_check check (origem in ('ia', 'texto'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_modalidade_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_modalidade_check check (modalidade is null or modalidade in ('presencial', 'virtual', 'hibrida'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_hora_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_hora_check check (hora is null or hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_link_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_link_check check (link is null or (link ~* '^https?://' and char_length(link) <= 500));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audiencias_sugeridas_textos_check' and conrelid = 'public.audiencias_sugeridas'::regclass) then
    alter table public.audiencias_sugeridas add constraint audiencias_sugeridas_textos_check
      check (char_length(tipo) <= 120 and (local is null or char_length(local) <= 300) and (trecho is null or char_length(trecho) <= 400) and char_length(chave) <= 120);
  end if;
end $$;

create index if not exists audiencias_sugeridas_pendentes_idx on public.audiencias_sugeridas (office_id, data) where status = 'sugerida';
create index if not exists audiencias_sugeridas_pub_idx on public.audiencias_sugeridas (publication_id);
create index if not exists audiencias_sugeridas_proc_idx on public.audiencias_sugeridas (office_id, process_id, data) where process_id is not null;

comment on table public.audiencias_sugeridas is
  'Audiência ou sessão lida numa publicação (IA ou regras), à espera de confirmação na Agenda. Só vira compromisso (events) quando alguém confirma; os lembretes valem a partir daí.';
comment on column public.audiencias_sugeridas.chave is 'publication_id:AAAA-MM-DDTHH:mm (ou Tdia sem hora). Impede sugestão repetida.';

-- Escritório e processo coerentes: a publicação (e o processo) precisam ser do mesmo escritório da sugestão.
create or replace function public.audiencias_sugeridas_mesmo_escritorio()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.publications p where p.id = new.publication_id and p.office_id = new.office_id) then
    raise exception 'Publicação de outro escritório' using errcode = '42501';
  end if;
  if new.process_id is not null and not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'Processo de outro escritório' using errcode = '42501';
  end if;
  if new.event_id is not null and not exists (select 1 from public.events e where e.id = new.event_id and e.office_id = new.office_id) then
    raise exception 'Compromisso de outro escritório' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.audiencias_sugeridas_mesmo_escritorio() from public, anon;

drop trigger if exists audiencias_sugeridas_mesmo_escritorio on public.audiencias_sugeridas;
create trigger audiencias_sugeridas_mesmo_escritorio before insert or update on public.audiencias_sugeridas
  for each row execute function public.audiencias_sugeridas_mesmo_escritorio();

alter table public.audiencias_sugeridas enable row level security;
revoke all on public.audiencias_sugeridas from anon;
grant select, insert, update on public.audiencias_sugeridas to authenticated;
grant all on public.audiencias_sugeridas to service_role;

drop policy if exists "audiencias_sugeridas: membros leem" on public.audiencias_sugeridas;
drop policy if exists "audiencias_sugeridas: função permite criar" on public.audiencias_sugeridas;
drop policy if exists "audiencias_sugeridas: função permite decidir" on public.audiencias_sugeridas;
create policy "audiencias_sugeridas: membros leem" on public.audiencias_sugeridas for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "audiencias_sugeridas: função permite criar" on public.audiencias_sugeridas for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'agenda.editar') and public.office_has_access(office_id));
create policy "audiencias_sugeridas: função permite decidir" on public.audiencias_sugeridas for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'agenda.editar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'agenda.editar') and public.office_has_access(office_id));
-- Sem política de delete: a sugestão sai junto com a publicação (on delete cascade); descartar = status.

notify pgrst, 'reload schema';
