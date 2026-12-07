-- =====================================================================
-- COLAR NO SUPABASE (SQL Editor) — Lote 3 (dezembro/2026)
--
-- Junta, NESTA ORDEM, as seis migrações novas do lote:
--   1) 20261215000100_1_intimacao_externa_audiencias.sql   (colar intimação (origem externa) e audiências sugeridas)
--   2) 20261215000200_1_regras_caixa.sql                   (regras da caixa de publicações)
--   3) 20261215000300_1_controle_prazos_parados.sql        (controle de prazos e processo parado)
--   4) 20261215000400_1_explicar_cliente_e_indicadores.sql (explicar ao cliente e indicadores)
--   5) 20261215000500_1_fluxos_trabalho.sql                (fluxos de trabalho por tipo de ato)
--   6) 20261215000600_1_carteira_andamentos.sql            (trazer a carteira pela OAB e situação do DataJud)
--
-- Como usar: Dashboard › SQL Editor › New query, cole o arquivo inteiro e clique em Run.
-- É idempotente (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS): pode rodar de novo sem problema.
-- Depende das migrações já aplicadas antes (lotes 1 e 2, em especial has_perm, office_has_access,
-- is_member, is_platform_admin, tasks, deadlines, events, clients.anonymized_at e process_movements).
-- O app funciona sem este SQL: cada feature avisa que ainda não está disponível e segue sem quebrar.
-- =====================================================================


-- >>>>>>>>>>>>>>>>>>>> 20261215000100_1_intimacao_externa_audiencias.sql >>>>>>>>>>>>>>>>>>>>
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


-- >>>>>>>>>>>>>>>>>>>> 20261215000200_1_regras_caixa.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Regras da caixa de publicações (feature 2.2)
--  1. inbox_rules: regras do escritório (condições → ações), em ordem, com ativar/desativar.
--     "Sem providência" só com confirmação gravada (quem e quando) — exigida pelo check.
--  2. publications: responsável (assigned_to), regra que deu o responsável (assigned_rule_id),
--     etiquetas da caixa (inbox_labels) e urgente (urgent). Tudo opcional: sem regra, nada muda.
--  3. publication_rule_hits: histórico "Atribuída pela regra X" (uma linha por regra e publicação).
--     Só o servidor grava (service role); membros com pub.ver leem.
--  4. Prazo sugerido nasce com o responsável da publicação, quando houver (gatilho que roda ANTES do
--     deadlines_default_assignee, que continua usando o dono da OAB quando a publicação não tem responsável).
-- Permissão nova: caixa.regras (só sócios por padrão; titular e sócio passam sempre em has_perm).
-- Idempotente: pode rodar mais de uma vez. O código degrada sem esta migração (tela avisa; sync ignora).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Regras
-- ---------------------------------------------------------------------
create table if not exists public.inbox_rules (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  name text not null,
  position integer not null default 0,
  active boolean not null default true,
  conditions jsonb not null default '{}'::jsonb,
  actions jsonb not null default '{}'::jsonb,
  dismiss_confirmed_at timestamptz,
  dismiss_confirmed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inbox_rules_name_len') then
    alter table public.inbox_rules add constraint inbox_rules_name_len check (char_length(btrim(name)) between 1 and 80);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inbox_rules_json_obj') then
    alter table public.inbox_rules add constraint inbox_rules_json_obj
      check (jsonb_typeof(conditions) = 'object' and jsonb_typeof(actions) = 'object');
  end if;
  -- "Sem providência" automático exige a confirmação explícita de quem salvou a regra
  if not exists (select 1 from pg_constraint where conname = 'inbox_rules_dismiss_confirmed') then
    alter table public.inbox_rules add constraint inbox_rules_dismiss_confirmed
      check (coalesce((actions->>'sem_providencia')::boolean, false) = false or dismiss_confirmed_at is not null);
  end if;
end $$;

create index if not exists inbox_rules_office_pos_idx on public.inbox_rules (office_id, position);

comment on table public.inbox_rules is
  'Regras da caixa de publicações (Escritório › Regras da caixa). Condições e ações em JSON (src/lib/regras-caixa.ts). '
  'A primeira regra (position) que casa decide o responsável; etiquetas somam.';
comment on column public.inbox_rules.dismiss_confirmed_at is 'Quando a pessoa confirmou que a regra manda publicações direto para "Sem providência".';

alter table public.inbox_rules enable row level security;
revoke all on public.inbox_rules from anon;
grant select, insert, update, delete on public.inbox_rules to authenticated;
grant all on public.inbox_rules to service_role;

drop policy if exists "inbox_rules: quem configura lê" on public.inbox_rules;
create policy "inbox_rules: quem configura lê" on public.inbox_rules for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'caixa.regras')) or public.is_platform_admin());
drop policy if exists "inbox_rules: quem configura cria" on public.inbox_rules;
create policy "inbox_rules: quem configura cria" on public.inbox_rules for insert to authenticated
  with check (public.has_perm(office_id, 'caixa.regras') and public.office_has_access(office_id));
drop policy if exists "inbox_rules: quem configura altera" on public.inbox_rules;
create policy "inbox_rules: quem configura altera" on public.inbox_rules for update to authenticated
  using (public.has_perm(office_id, 'caixa.regras'))
  with check (public.has_perm(office_id, 'caixa.regras') and public.office_has_access(office_id));
drop policy if exists "inbox_rules: quem configura exclui" on public.inbox_rules;
create policy "inbox_rules: quem configura exclui" on public.inbox_rules for delete to authenticated
  using (public.has_perm(office_id, 'caixa.regras'));

-- updated_at e autoria pela sessão; office_id e created_* não mudam
create or replace function public.inbox_rules_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.office_id := old.office_id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
revoke all on function public.inbox_rules_touch() from public, anon;

drop trigger if exists inbox_rules_touch on public.inbox_rules;
create trigger inbox_rules_touch before insert or update on public.inbox_rules
  for each row execute function public.inbox_rules_touch();

-- ---------------------------------------------------------------------
-- 2. Colunas da publicação
-- ---------------------------------------------------------------------
alter table public.publications add column if not exists assigned_to uuid references auth.users(id) on delete set null;
alter table public.publications add column if not exists assigned_rule_id uuid references public.inbox_rules(id) on delete set null;
alter table public.publications add column if not exists inbox_labels text[] not null default '{}'::text[];
alter table public.publications add column if not exists urgent boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_inbox_labels_len') then
    alter table public.publications add constraint publications_inbox_labels_len
      check (coalesce(array_length(inbox_labels, 1), 0) <= 20);
  end if;
end $$;

create index if not exists publications_office_assigned_idx on public.publications (office_id, assigned_to) where assigned_to is not null;
create index if not exists publications_office_urgent_idx on public.publications (office_id) where urgent;

comment on column public.publications.assigned_to is 'Responsável pela publicação (regra da caixa). Vazio: vale o dono da OAB.';
comment on column public.publications.assigned_rule_id is 'Regra que deu o responsável atual (vazio: definido por pessoa ou sem responsável).';
comment on column public.publications.inbox_labels is 'Etiquetas aplicadas pelas regras da caixa (até 20).';
comment on column public.publications.urgent is 'Marcada como urgente por regra da caixa (independe da urgência lida pela IA).';

-- ---------------------------------------------------------------------
-- 3. Histórico das regras na publicação
-- ---------------------------------------------------------------------
create table if not exists public.publication_rule_hits (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  publication_id uuid not null references public.publications(id) on delete cascade,
  rule_id uuid references public.inbox_rules(id) on delete set null,
  rule_name text not null,
  actions jsonb not null default '{}'::jsonb,
  origem text not null default 'entrada',
  applied_by uuid references auth.users(id) on delete set null,
  reopened_at timestamptz,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publication_rule_hits_origem_check') then
    alter table public.publication_rule_hits add constraint publication_rule_hits_origem_check
      check (origem in ('entrada', 'leitura', 'pendentes'));
  end if;
end $$;

-- Cada regra mexe uma vez em cada publicação (a pessoa pode desfazer sem a regra repetir)
create unique index if not exists publication_rule_hits_pub_rule_uidx on public.publication_rule_hits (publication_id, rule_id);
create index if not exists publication_rule_hits_office_idx on public.publication_rule_hits (office_id, created_at desc);

comment on table public.publication_rule_hits is
  'O que cada regra da caixa fez em cada publicação ("Atribuída pela regra X"). reopened_at: a regra mandou para '
  '"Sem providência" e a publicação voltou à caixa porque a leitura achou prazo. Só o servidor grava.';

alter table public.publication_rule_hits enable row level security;
revoke all on public.publication_rule_hits from anon;
revoke insert, update, delete on public.publication_rule_hits from authenticated;
grant select on public.publication_rule_hits to authenticated;
grant all on public.publication_rule_hits to service_role;

drop policy if exists "publication_rule_hits: membros leem" on public.publication_rule_hits;
create policy "publication_rule_hits: membros leem" on public.publication_rule_hits for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'pub.ver')) or public.is_platform_admin());

-- ---------------------------------------------------------------------
-- 4. Prazo sugerido nasce com o responsável da publicação
--    Gatilhos BEFORE do mesmo evento rodam em ordem alfabética: "deadlines_assignee_by_rule" vem antes de
--    "deadlines_default_assignee", que só age quando assigned_to ainda está vazio. Só vale para pessoa ainda
--    da equipe.
-- ---------------------------------------------------------------------
create or replace function public.deadline_assignee_by_rule()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_who uuid;
begin
  if new.assigned_to is null and new.publication_id is not null then
    select p.assigned_to into v_who
      from public.publications p
      join public.office_members m on m.office_id = p.office_id and m.user_id = p.assigned_to
     where p.id = new.publication_id and p.office_id = new.office_id;
    if v_who is not null then
      new.assigned_to := v_who;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.deadline_assignee_by_rule() from public, anon, authenticated;

drop trigger if exists deadlines_assignee_by_rule on public.deadlines;
create trigger deadlines_assignee_by_rule before insert on public.deadlines
  for each row execute function public.deadline_assignee_by_rule();


-- >>>>>>>>>>>>>>>>>>>> 20261215000300_1_controle_prazos_parados.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Controle de prazos (1.2) e aviso de processo parado (4.1)
--
-- Configuração em offices.settings (jsonb, já existe):
--   controle_prazos  = { ativo: bool, pessoas: uuid[] | null (null = sócios), hora: 13..18 }   (padrão: ligado, sócios, 15h)
--   processo_parado  = { ativo: bool, dias: 30 | 60 | 90 | 180 }                               (padrão: ligado, 60 dias)
-- Preferências pessoais em profiles.prefs: aviso_controle_push/_email e aviso_parado_push/_email (sem a chave: ligado).
--
--  1. deadline_controle_avisos: idempotência do aviso de controle (cron /api/cron/lembretes, controle-prazos.ts).
--     O fatal do dia é "por prazo, pessoa e dia" (ref_date = hoje); o vencido é "uma vez por prazo e pessoa"
--     (ref_date = data do vencimento).
--  2. processo_parado_avisos: no máximo 1 aviso semanal por pessoa e escritório (cron /api/cron/parados).
--  3. processes.parado_silenciado_ate / _por / _em: "silenciar este processo" por N dias.
--  4. processos_parados_candidatos(p_corte): processos não encerrados sem atividade desde p_corte (só service role).
--
-- Tabelas de controle: RLS ligado e SEM políticas => só a service role acessa (padrão de reminder_digests).
-- Idempotente: pode rodar de novo. O código funciona sem esta migração (os avisos ficam desligados).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Aviso de controle de prazos
-- ---------------------------------------------------------------------
create table if not exists public.deadline_controle_avisos (
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  kind text not null,
  ref_date date not null,
  sent_at timestamptz not null default now(),
  primary key (deadline_id, user_id, kind, ref_date)
);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deadline_controle_avisos_kind_check'
                 and conrelid = 'public.deadline_controle_avisos'::regclass) then
    alter table public.deadline_controle_avisos
      add constraint deadline_controle_avisos_kind_check check (kind in ('fatal_tarde', 'vencido'));
  end if;
end $$;
create index if not exists deadline_controle_avisos_sent_idx on public.deadline_controle_avisos (sent_at);
create index if not exists deadline_controle_avisos_office_idx on public.deadline_controle_avisos (office_id);

alter table public.deadline_controle_avisos enable row level security;
revoke all on public.deadline_controle_avisos from anon, authenticated;
grant all on public.deadline_controle_avisos to service_role;
comment on table public.deadline_controle_avisos is
  'Controle de prazos: 1 linha por aviso enviado (prazo, pessoa, tipo, data de referência). Só a service role acessa.';

-- ---------------------------------------------------------------------
-- 2. Aviso semanal de processo parado
-- ---------------------------------------------------------------------
create table if not exists public.processo_parado_avisos (
  user_id uuid not null references auth.users(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  semana date not null,               -- segunda-feira da semana do aviso
  processos int not null default 0,
  sent_at timestamptz not null default now(),
  primary key (user_id, office_id, semana)
);
create index if not exists processo_parado_avisos_office_idx on public.processo_parado_avisos (office_id);

alter table public.processo_parado_avisos enable row level security;
revoke all on public.processo_parado_avisos from anon, authenticated;
grant all on public.processo_parado_avisos to service_role;
comment on table public.processo_parado_avisos is
  'Aviso de processo parado: no máximo 1 por pessoa, escritório e semana. Só a service role acessa.';

-- Limpeza (chamada pelos crons): guarda 120 dias para conferência.
create or replace function public.controle_avisos_cleanup()
returns void language sql security invoker set search_path = '' as $$
  delete from public.deadline_controle_avisos where sent_at < now() - interval '120 days';
  delete from public.processo_parado_avisos where sent_at < now() - interval '120 days';
$$;
revoke all on function public.controle_avisos_cleanup() from public, anon, authenticated;
grant execute on function public.controle_avisos_cleanup() to service_role;

-- ---------------------------------------------------------------------
-- 3. Silenciar o aviso de um processo
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists parado_silenciado_ate date;
alter table public.processes add column if not exists parado_silenciado_por uuid references auth.users(id) on delete set null;
alter table public.processes add column if not exists parado_silenciado_em timestamptz;
comment on column public.processes.parado_silenciado_ate is
  'Aviso de processo parado silenciado até esta data (inclusive). Gravado pela ficha do processo (permissão processo.silenciar_parado).';

-- ---------------------------------------------------------------------
-- 4. Candidatos a processo parado (o limite de cada escritório e o silêncio são aplicados no cron)
-- ---------------------------------------------------------------------
create or replace function public.processos_parados_candidatos(p_corte date)
returns table (
  id uuid, office_id uuid, responsible_id uuid, numero text, numero_mask text, nome_curto text,
  status text, etapa text, created_at timestamptz, ultima_pub date, ultima_mov timestamptz, silenciado_ate date
)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.office_id, p.responsible_id, p.numero, p.numero_mask, p.nome_curto,
         p.status, p.etapa, p.created_at, up.ultima, um.ultima, p.parado_silenciado_ate
  from public.processes p
  left join lateral (
    select max(pu.data_disponibilizacao) as ultima from public.publications pu
    where pu.process_id = p.id and pu.office_id = p.office_id
  ) up on true
  left join lateral (
    select max(m.data_hora) as ultima from public.process_movements m
    where m.process_id = p.id and m.office_id = p.office_id
  ) um on true
  where p.status <> 'arquivado'
    and coalesce(p.etapa, '') <> 'encerrado'
    and (p.created_at at time zone 'America/Sao_Paulo')::date <= p_corte
    and (up.ultima is null or up.ultima <= p_corte)
    and (um.ultima is null or (um.ultima at time zone 'America/Sao_Paulo')::date <= p_corte)
  order by p.office_id, p.id;
$$;
revoke all on function public.processos_parados_candidatos(date) from public, anon, authenticated;
grant execute on function public.processos_parados_candidatos(date) to service_role;


-- >>>>>>>>>>>>>>>>>>>> 20261215000400_1_explicar_cliente_e_indicadores.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Features 5.1 e 6.1
--  1. client_explanations: "Explicar ao cliente". A IA sugere um texto simples; uma pessoa edita e APROVA.
--     Cada linha é o registro do que foi aprovado (quem, quando, texto final) e por onde saiu (WhatsApp,
--     e-mail ou copiado). O texto aprovado não muda depois (gatilho); só as marcas de envio.
--     Acesso pela sessão: ler com cliente.ver; aprovar/registrar envio com cliente.whatsapp
--     (a mesma permissão do "Avisar o cliente"). Titular e sócios sempre passam (has_perm).
--  2. indicadores_prazos(): agregação no banco para /app/indicadores (SECURITY INVOKER: a RLS das
--     publicações e prazos continua valendo). Visão da equipe exige a permissão "indicadores.ver"
--     (padrão: só sócios); cada pessoa sempre pode ver os próprios números (p_pessoa = ela mesma).
-- Idempotente: pode rodar de novo. O app funciona sem esta migração (o histórico fica indisponível e
-- os indicadores são calculados no servidor, com limite de linhas).
-- =====================================================================

-- ---------- 1. Explicações aprovadas para o cliente ----------
create table if not exists public.client_explanations (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  -- cliente apagado: o histórico dele sai junto (LGPD); processo/publicação apagados: o registro fica
  client_id uuid references public.clients(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  publication_id uuid references public.publications(id) on delete set null,
  origem text not null default 'ia' check (origem in ('ia', 'modelo')),
  texto_sugerido text check (texto_sugerido is null or char_length(texto_sugerido) <= 4000),
  texto_final text not null check (char_length(btrim(texto_final)) between 1 and 2000),
  editado boolean not null default false,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  enviado_whatsapp_em timestamptz,
  enviado_email_em timestamptz,
  copiado_em timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists client_explanations_client_idx on public.client_explanations (client_id, approved_at desc) where client_id is not null;
create index if not exists client_explanations_process_idx on public.client_explanations (process_id, approved_at desc) where process_id is not null;
create index if not exists client_explanations_office_idx on public.client_explanations (office_id, approved_at desc);

-- Cliente, processo e publicação precisam ser do mesmo escritório da linha.
create or replace function public.client_explanations_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and not exists (select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  if new.process_id is not null and not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'processo de outro escritório' using errcode = '23503';
  end if;
  if new.publication_id is not null and not exists (select 1 from public.publications p where p.id = new.publication_id and p.office_id = new.office_id) then
    raise exception 'publicação de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.client_explanations_same_office() from public, anon, authenticated;

drop trigger if exists client_explanations_same_office on public.client_explanations;
create trigger client_explanations_same_office before insert on public.client_explanations
  for each row execute function public.client_explanations_same_office();

-- O que foi aprovado não muda: na atualização só as marcas de envio podem mudar (e só de nulo para preenchido).
-- Processo, publicação e autor podem virar nulo (on delete set null das chaves estrangeiras).
-- A trava vale para quem usa o app (authenticated/anon). Funções do banco que rodam como dono
-- (merge_clients, que muda o client_id ao juntar cadastros) e o servidor (service_role) passam.
create or replace function public.client_explanations_imutavel()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.id is distinct from old.id or new.office_id is distinct from old.office_id
     or new.client_id is distinct from old.client_id or new.origem is distinct from old.origem
     or new.texto_sugerido is distinct from old.texto_sugerido or new.texto_final is distinct from old.texto_final
     or new.editado is distinct from old.editado or new.approved_at is distinct from old.approved_at
     or new.created_at is distinct from old.created_at
     or (new.process_id is distinct from old.process_id and new.process_id is not null)
     or (new.publication_id is distinct from old.publication_id and new.publication_id is not null)
     or (new.approved_by is distinct from old.approved_by and new.approved_by is not null) then
    raise exception 'explicação aprovada não pode ser alterada' using errcode = '42501';
  end if;
  if (old.enviado_whatsapp_em is not null and new.enviado_whatsapp_em is distinct from old.enviado_whatsapp_em)
     or (old.enviado_email_em is not null and new.enviado_email_em is distinct from old.enviado_email_em)
     or (old.copiado_em is not null and new.copiado_em is distinct from old.copiado_em) then
    raise exception 'envio já registrado' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.client_explanations_imutavel() from public, anon, authenticated;

drop trigger if exists client_explanations_imutavel on public.client_explanations;
create trigger client_explanations_imutavel before update on public.client_explanations
  for each row execute function public.client_explanations_imutavel();

-- LGPD: ao anonimizar o cliente (anonymize_client grava anonymized_at), as explicações dele saem.
-- O texto aprovado traz o nome do cliente e detalhes do processo; o histórico não pode sobreviver à anonimização.
create or replace function public.client_explanations_ao_anonimizar()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.client_explanations e where e.client_id = new.id and e.office_id = new.office_id;
  return new;
end $$;
revoke all on function public.client_explanations_ao_anonimizar() from public, anon, authenticated;

drop trigger if exists clients_anonimizado_explicacoes on public.clients;
create trigger clients_anonimizado_explicacoes after update of anonymized_at on public.clients
  for each row when (new.anonymized_at is not null and old.anonymized_at is null)
  execute function public.client_explanations_ao_anonimizar();

alter table public.client_explanations enable row level security;

drop policy if exists "client_explanations: função permite ler" on public.client_explanations;
drop policy if exists "client_explanations: função permite aprovar" on public.client_explanations;
drop policy if exists "client_explanations: função permite registrar envio" on public.client_explanations;
create policy "client_explanations: função permite ler" on public.client_explanations for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_explanations: função permite aprovar" on public.client_explanations for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp')
              and public.office_has_access(office_id) and approved_by = auth.uid());
create policy "client_explanations: função permite registrar envio" on public.client_explanations for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.whatsapp'));
-- sem política de delete: o histórico só sai junto com o cliente ou o escritório

revoke all on public.client_explanations from anon;
grant select, insert, update on public.client_explanations to authenticated;
grant all on public.client_explanations to service_role;

comment on table public.client_explanations is
  'Explicações em linguagem simples aprovadas por uma pessoa do escritório antes de ir para o cliente (feature 5.1).';

-- ---------- 2. Indicadores de prazos e da caixa ----------
-- Índice para "chegadas no período" (created_at = quando a publicação entrou no Advogando).
create index if not exists publications_office_created_idx on public.publications (office_id, created_at);

-- Publicações que chegaram no período, com a primeira triagem (lida/sem providência ou descartada).
-- Só conta triagem feita por uma pessoa: o que uma regra da caixa arquivou sozinha (read_by vazio) não entra.
-- SECURITY INVOKER: a RLS das publicações vale para quem chama.
create or replace function public.indicadores_pubs_periodo(p_office uuid, p_ini timestamptz, p_fim timestamptz)
returns table (id uuid, tribunal text, oab_id uuid, created_at timestamptz, status text, triado_em timestamptz, triado_por uuid)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.tribunal, t.oab_id, t.created_at, t.status,
         case when t.por is null then null else t.em end, t.por
    from (select pb.id, coalesce(pb.tribunal, '') as tribunal, pb.oab_id, pb.created_at, pb.status::text as status,
                 least(pb.read_at, pb.discarded_at) as em,
                 case when pb.read_at is not null and (pb.discarded_at is null or pb.read_at <= pb.discarded_at) then pb.read_by else pb.discarded_by end as por
            from public.publications pb
           where pb.office_id = p_office and pb.created_at >= p_ini and pb.created_at < p_fim and coalesce(pb.ativo, true)) t;
$$;
revoke all on function public.indicadores_pubs_periodo(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.indicadores_pubs_periodo(uuid, timestamptz, timestamptz) to authenticated, service_role;

/*
 * Devolve um jsonb com:
 *  triagem / triagem_grupos      tempo da chegada até a primeira triagem (lida, sem providência ou descartada)
 *  chegadas_tribunal             chegadas e pendentes por tribunal
 *  confirmacao / confirmacao_grupos  tempo da chegada até a confirmação do prazo (+ a_confirmar)
 *  prazos_linhas                 contagem por (pessoa, tribunal, faixa) dos prazos com data fatal no período
 *  caixa                         publicações para ler (todas, não só do período) por idade
 *  por_oab                       chegadas e pendentes por OAB no período
 *  serie                         chegadas e triagens por dia
 * As faixas seguem src/lib/indicadores.ts (classificarPrazo): folga, limite, atrasado, vencido,
 * nao_confirmado, em_aberto, sem_data.
 */
create or replace function public.indicadores_prazos(p_office uuid, p_desde date, p_ate date, p_pessoa uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_ini timestamptz;
  v_fim timestamptz;
  v_oabs uuid[];
  r_triagem jsonb; r_triagem_g jsonb; r_cheg jsonb; r_conf jsonb; r_conf_g jsonb; r_a_conf int;
  r_prazos jsonb; r_caixa jsonb; r_oab jsonb; r_serie jsonb;
begin
  if v_uid is null or p_office is null or not public.is_member(p_office) then
    raise exception 'sem acesso ao escritório' using errcode = '42501';
  end if;
  if (p_pessoa is null or p_pessoa <> v_uid) and not public.has_perm(p_office, 'indicadores.ver') then
    raise exception 'sem permissão para ver os indicadores da equipe' using errcode = '42501';
  end if;
  if p_desde is null or p_ate is null or p_ate < p_desde or p_ate - p_desde > 400 then
    raise exception 'período inválido' using errcode = '22023';
  end if;
  v_ini := p_desde::timestamp at time zone 'America/Sao_Paulo';
  v_fim := (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo';
  -- Visão "só eu": caixa e chegadas das OABs que a pessoa acompanha
  if p_pessoa is not null then
    select coalesce(array_agg(o.id), '{}'::uuid[]) into v_oabs from public.oabs o where o.office_id = p_office and o.owner_id = p_pessoa;
  end if;

  -- Tempo até a triagem: geral, por pessoa e por tribunal (horas)
  with x as (
    select triado_por, tribunal, greatest(0, extract(epoch from (triado_em - created_at)) / 3600.0)::float8 as h
      from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where triado_em is not null and (p_pessoa is null or triado_por = p_pessoa)
  ), g as (
    select grouping(triado_por) as gp, grouping(tribunal) as gt, triado_por, tribunal,
           count(*)::int as qtd, avg(h) as media_h, percentile_cont(0.5) within group (order by h) as mediana_h
      from x group by grouping sets ((), (triado_por), (tribunal))
  )
  select
    coalesce((select jsonb_build_object('qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h) from g where gp = 1 and gt = 1),
             jsonb_build_object('qtd', 0, 'media_h', null, 'mediana_h', null)),
    coalesce((select jsonb_agg(jsonb_build_object('tipo', case when gp = 0 then 'pessoa' else 'tribunal' end,
                                                  'user_id', triado_por, 'tribunal', tribunal,
                                                  'qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h))
                from g where gp + gt = 1), '[]'::jsonb)
    into r_triagem, r_triagem_g;

  -- Chegadas e pendentes por tribunal (na visão "só eu": das OABs da pessoa)
  select coalesce(jsonb_agg(jsonb_build_object('tribunal', tribunal, 'chegaram', n, 'pendentes', pend) order by n desc), '[]'::jsonb)
    into r_cheg
    from (select tribunal, count(*)::int as n, count(*) filter (where status = 'nova')::int as pend
            from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by tribunal) t;

  -- Tempo da chegada da publicação até a confirmação do prazo
  with x as (
    select d.confirmed_by, coalesce(pb.tribunal, '') as tribunal,
           greatest(0, extract(epoch from (d.confirmed_at - pb.created_at)) / 3600.0)::float8 as h
      from public.deadlines d join public.publications pb on pb.id = d.publication_id
     where d.office_id = p_office and pb.office_id = p_office
       and pb.created_at >= v_ini and pb.created_at < v_fim and d.confirmed_at is not null
       and (p_pessoa is null or d.confirmed_by = p_pessoa)
  ), g as (
    select grouping(confirmed_by) as gp, grouping(tribunal) as gt, confirmed_by, tribunal,
           count(*)::int as qtd, avg(h) as media_h, percentile_cont(0.5) within group (order by h) as mediana_h
      from x group by grouping sets ((), (confirmed_by), (tribunal))
  )
  select
    coalesce((select jsonb_build_object('qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h) from g where gp = 1 and gt = 1),
             jsonb_build_object('qtd', 0, 'media_h', null, 'mediana_h', null)),
    coalesce((select jsonb_agg(jsonb_build_object('tipo', case when gp = 0 then 'pessoa' else 'tribunal' end,
                                                  'user_id', confirmed_by, 'tribunal', tribunal,
                                                  'qtd', qtd, 'media_h', media_h, 'mediana_h', mediana_h))
                from g where gp + gt = 1), '[]'::jsonb)
    into r_conf, r_conf_g;

  select count(*)::int into r_a_conf
    from public.deadlines d join public.publications pb on pb.id = d.publication_id
   where d.office_id = p_office and pb.created_at >= v_ini and pb.created_at < v_fim and d.status::text = 'sugerido'
     and (p_pessoa is null or d.assigned_to = p_pessoa);

  -- Prazos com data fatal no período, por faixa de cumprimento
  with x as (
    select coalesce(d.assigned_to, d.confirmed_by) as pessoa, coalesce(pb.tribunal, pr.tribunal, '') as tribunal,
           case
             when d.status::text = 'cumprido' then
               case when d.done_at is null then 'sem_data'
                    when (d.done_at at time zone 'America/Sao_Paulo')::date > d.data_fim then 'atrasado'
                    when (d.done_at at time zone 'America/Sao_Paulo')::date < d.data_fim
                     and (d.done_at at time zone 'America/Sao_Paulo')::date <= coalesce(d.meta_interna, d.data_fim - 2) then 'folga'
                    else 'limite' end
             when d.status::text = 'confirmado' then case when d.data_fim < v_hoje then 'vencido' else 'em_aberto' end
             when d.status::text = 'sugerido' and d.data_fim < v_hoje then 'nao_confirmado'
             else null
           end as faixa
      from public.deadlines d
      left join public.publications pb on pb.id = d.publication_id
      left join public.processes pr on pr.id = d.process_id
     where d.office_id = p_office and d.data_fim between p_desde and p_ate
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', pessoa, 'tribunal', tribunal, 'faixa', faixa, 'qtd', n)), '[]'::jsonb)
    into r_prazos
    from (select pessoa, tribunal, faixa, count(*)::int as n from x
           where faixa is not null and (p_pessoa is null or pessoa = p_pessoa)
           group by pessoa, tribunal, faixa) t;

  -- Caixa para ler (todas as pendentes, não só as do período), por idade em dias
  select jsonb_build_object(
           'total', count(*)::int,
           'ate1', count(*) filter (where idade <= 1)::int,
           'de2a3', count(*) filter (where idade between 2 and 3)::int,
           'de4a7', count(*) filter (where idade between 4 and 7)::int,
           'mais7', count(*) filter (where idade > 7)::int,
           'mais_antiga', min(created_at))
    into r_caixa
    from (select pb.created_at, v_hoje - (pb.created_at at time zone 'America/Sao_Paulo')::date as idade
            from public.publications pb
           where pb.office_id = p_office and pb.status::text = 'nova' and coalesce(pb.ativo, true)
             and (p_pessoa is null or pb.oab_id = any(v_oabs))) t;

  -- Publicações por OAB no período
  select coalesce(jsonb_agg(jsonb_build_object('oab_id', t.oab_id, 'uf', o.uf, 'numero', o.number, 'titular', o.holder_name,
                                               'chegaram', t.n, 'pendentes', t.pend) order by t.n desc), '[]'::jsonb)
    into r_oab
    from (select oab_id, count(*)::int as n, count(*) filter (where status = 'nova')::int as pend
            from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by oab_id order by n desc limit 50) t
    left join public.oabs o on o.id = t.oab_id and o.office_id = p_office;

  -- Série diária: chegadas e triagens
  select coalesce(jsonb_agg(jsonb_build_object('dia', to_char(s.dia, 'YYYY-MM-DD'), 'chegaram', coalesce(c.n, 0), 'triadas', coalesce(t.n, 0)) order by s.dia), '[]'::jsonb)
    into r_serie
    from generate_series(p_desde::timestamp, p_ate::timestamp, interval '1 day') as s(dia)
    left join (select (created_at at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as n
                 from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where p_pessoa is null or oab_id = any(v_oabs) group by 1) c on c.dia = s.dia::date
    left join (select (triado_em at time zone 'America/Sao_Paulo')::date as dia, count(*)::int as n
                 from public.indicadores_pubs_periodo(p_office, v_ini, v_fim) as p where triado_em is not null and (p_pessoa is null or triado_por = p_pessoa) group by 1) t on t.dia = s.dia::date;

  return jsonb_build_object(
    'versao', 1, 'desde', p_desde, 'ate', p_ate, 'hoje', v_hoje,
    'triagem', r_triagem, 'triagem_grupos', r_triagem_g, 'chegadas_tribunal', r_cheg,
    'confirmacao', r_conf, 'confirmacao_grupos', r_conf_g, 'a_confirmar', r_a_conf,
    'prazos_linhas', r_prazos, 'caixa', r_caixa, 'por_oab', r_oab, 'serie', r_serie
  );
end $$;

revoke all on function public.indicadores_prazos(uuid, date, date, uuid) from public, anon;
grant execute on function public.indicadores_prazos(uuid, date, date, uuid) to authenticated, service_role;

comment on function public.indicadores_prazos(uuid, date, date, uuid) is
  'Indicadores de prazos e da caixa (feature 6.1). SECURITY INVOKER; equipe exige indicadores.ver; p_pessoa = auth.uid() vê só os próprios números.';


-- >>>>>>>>>>>>>>>>>>>> 20261215000500_1_fluxos_trabalho.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Fluxos de trabalho por tipo de ato (item 3.2)
--  1. fluxo_modelos: modelos do escritório (gatilho = tipo do ato do prazo confirmado; passos em jsonb).
--     Escrita só com a permissão "fluxos.editar" (sócio por padrão; o sócio/titular sempre tem).
--  2. fluxo_execucoes: um fluxo aplicado a um prazo (no máximo um por prazo: idempotência da confirmação).
--     "pendente" marca quando o prazo mudou depois (reajuste da data ou dispensa) e alguém precisa decidir
--     o que fazer com as tarefas ainda abertas (Board › aviso no topo).
--  3. fluxo_tarefas: liga cada tarefa criada ao prazo e ao passo (dias úteis em relação à âncora).
--     A ligação fica aqui, e não em tasks.deadline_id: o gatilho tasks_sem_duplicar_prazo (20261206000005)
--     descarta tarefa nova com deadline_id, e o Board esconde as tarefas com deadline_id.
--  4. Gatilho em deadlines: data fatal/meta mudou ou prazo dispensado/cancelado → marca a execução como
--     pendente e avisa no sino quem cuida do prazo e quem confirmou.
-- A permissão nova não muda perm_preset(): só sócio tem por padrão, e has_perm() já libera tudo para
-- titular e sócio (role owner/admin). Funções de membro ganham pela tela de Funções, se o escritório quiser.
-- Idempotente: pode rodar de novo. Sem esta migração o app segue igual (nada é criado ao confirmar).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Modelos
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_modelos (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  nome text not null check (char_length(nome) between 2 and 80),
  ativo boolean not null default false,
  gatilho_ato text not null default 'qualquer' check (char_length(gatilho_ato) between 1 and 40),
  gatilho_categoria text check (gatilho_categoria is null or char_length(gatilho_categoria) between 1 and 40),
  ancora text not null default 'fim' check (ancora in ('fim','meta')),
  passos jsonb not null default '[]'::jsonb
    check (jsonb_typeof(passos) = 'array' and jsonb_array_length(passos) between 1 and 12),
  sugestao_key text check (sugestao_key is null or char_length(sugestao_key) between 1 and 40),
  excluido_em timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fluxo_modelos_office_idx on public.fluxo_modelos (office_id, created_at);
-- Um modelo por sugestão em cada escritório (ligar duas vezes a mesma sugestão não duplica)
create unique index if not exists fluxo_modelos_sugestao_uidx on public.fluxo_modelos (office_id, sugestao_key)
  where sugestao_key is not null;

comment on table public.fluxo_modelos is
  'Fluxos de trabalho: ao confirmar um prazo do tipo do gatilho, cria as tarefas dos passos no Board. Escrita com fluxos.editar.';
comment on column public.fluxo_modelos.passos is
  'Lista de passos: {titulo, dias (úteis, negativo = antes da âncora), responsavel (prazo|confirmou|pessoa), pessoa, coluna, checklist[], prioridade}.';
comment on column public.fluxo_modelos.excluido_em is
  'Exclusão lógica: o modelo some da tela, as execuções antigas seguem com o nome gravado.';

-- ---------------------------------------------------------------------
-- 2. Execuções (fluxo aplicado a um prazo)
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_execucoes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  modelo_id uuid references public.fluxo_modelos(id) on delete set null,
  modelo_nome text not null check (char_length(modelo_nome) between 1 and 80),
  ancora text not null default 'fim' check (ancora in ('fim','meta')),
  base_data date not null,
  criado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  pendente text check (pendente is null or pendente in ('reajuste','dispensa')),
  pendente_desde timestamptz,
  decidido_por uuid references auth.users(id) on delete set null,
  decidido_em timestamptz,
  decisao text check (decisao is null or decisao in ('ajustar','manter','arquivar'))
);
create unique index if not exists fluxo_execucoes_deadline_uidx on public.fluxo_execucoes (deadline_id);
create index if not exists fluxo_execucoes_pendentes_idx on public.fluxo_execucoes (office_id, pendente_desde)
  where pendente is not null;

comment on table public.fluxo_execucoes is
  'Fluxo aplicado a um prazo confirmado (um por prazo). pendente: o prazo mudou e falta decidir o que fazer com as tarefas abertas.';
comment on column public.fluxo_execucoes.base_data is
  'Data da âncora (vencimento ou meta interna) usada nas datas das tarefas. Diferente da atual → reajuste pendente.';

-- ---------------------------------------------------------------------
-- 3. Tarefas criadas pelo fluxo
-- ---------------------------------------------------------------------
create table if not exists public.fluxo_tarefas (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  execucao_id uuid not null references public.fluxo_execucoes(id) on delete cascade,
  deadline_id uuid not null references public.deadlines(id) on delete cascade,
  passo int not null check (passo between 0 and 50),
  dias int not null check (dias between -60 and 30),
  created_at timestamptz not null default now()
);
create index if not exists fluxo_tarefas_execucao_idx on public.fluxo_tarefas (execucao_id);
create index if not exists fluxo_tarefas_office_deadline_idx on public.fluxo_tarefas (office_id, deadline_id);

comment on table public.fluxo_tarefas is
  'Liga a tarefa do Board ao prazo e ao passo do fluxo que a criou (dias úteis em relação à âncora).';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.fluxo_modelos enable row level security;
alter table public.fluxo_execucoes enable row level security;
alter table public.fluxo_tarefas enable row level security;
revoke all on public.fluxo_modelos, public.fluxo_execucoes, public.fluxo_tarefas from anon;
grant select, insert, update, delete on public.fluxo_modelos to authenticated;
grant select, insert, update, delete on public.fluxo_execucoes to authenticated;
grant select, insert, delete on public.fluxo_tarefas to authenticated;
grant all on public.fluxo_modelos, public.fluxo_execucoes, public.fluxo_tarefas to service_role;

-- Modelos: a equipe lê (para saber o que é automático); só quem tem fluxos.editar grava.
drop policy if exists "fluxo_modelos: membros leem" on public.fluxo_modelos;
create policy "fluxo_modelos: membros leem" on public.fluxo_modelos for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_modelos: função permite criar" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite criar" on public.fluxo_modelos for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id) and public.has_perm(office_id, 'fluxos.editar'));
drop policy if exists "fluxo_modelos: função permite editar" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite editar" on public.fluxo_modelos for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'));
drop policy if exists "fluxo_modelos: função permite excluir" on public.fluxo_modelos;
create policy "fluxo_modelos: função permite excluir" on public.fluxo_modelos for delete to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'fluxos.editar'));

-- Execuções: nascem na confirmação do prazo (quem confirma pode não editar fluxos). Só quem pode confirmar
-- prazo cria, em nome próprio, e só para prazo já confirmado do escritório (sem isso, alguém sem permissão
-- poderia "reservar" o fluxo de um prazo sugerido e bloquear as tarefas dele).
drop policy if exists "fluxo_execucoes: membros leem" on public.fluxo_execucoes;
create policy "fluxo_execucoes: membros leem" on public.fluxo_execucoes for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_execucoes: membros criam" on public.fluxo_execucoes;
create policy "fluxo_execucoes: membros criam" on public.fluxo_execucoes for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id)
              and criado_por = auth.uid() and public.has_perm(office_id, 'prazo.confirmar')
              and exists (select 1 from public.deadlines d where d.id = fluxo_execucoes.deadline_id and d.office_id = fluxo_execucoes.office_id
                            and d.status::text = 'confirmado'));
drop policy if exists "fluxo_execucoes: quem mexe em tarefas decide" on public.fluxo_execucoes;
create policy "fluxo_execucoes: quem mexe em tarefas decide" on public.fluxo_execucoes for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'));
-- Desfazer: quem acabou de criar a execução a apaga se as tarefas não puderam ser gravadas.
drop policy if exists "fluxo_execucoes: quem criou desfaz" on public.fluxo_execucoes;
create policy "fluxo_execucoes: quem criou desfaz" on public.fluxo_execucoes for delete to authenticated
  using (public.is_member(office_id) and criado_por = auth.uid()
         and not exists (select 1 from public.fluxo_tarefas ft where ft.execucao_id = fluxo_execucoes.id));

-- Ligações: tarefa e prazo do mesmo escritório; removidas junto com a tarefa (cascade).
drop policy if exists "fluxo_tarefas: membros leem" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros leem" on public.fluxo_tarefas for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
drop policy if exists "fluxo_tarefas: membros criam" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros criam" on public.fluxo_tarefas for insert to authenticated
  with check (public.is_member(office_id) and public.office_has_access(office_id)
              and exists (select 1 from public.tasks t where t.id = fluxo_tarefas.task_id and t.office_id = fluxo_tarefas.office_id)
              and exists (select 1 from public.fluxo_execucoes e where e.id = execucao_id and e.office_id = fluxo_tarefas.office_id
                            and e.deadline_id = fluxo_tarefas.deadline_id));
drop policy if exists "fluxo_tarefas: membros removem" on public.fluxo_tarefas;
create policy "fluxo_tarefas: membros removem" on public.fluxo_tarefas for delete to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'tarefa.editar'));

-- updated_at dos modelos
create or replace function public.fluxo_modelos_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.fluxo_modelos_touch() from public, anon, authenticated;
drop trigger if exists fluxo_modelos_touch on public.fluxo_modelos;
create trigger fluxo_modelos_touch before update on public.fluxo_modelos
  for each row execute function public.fluxo_modelos_touch();

-- ---------------------------------------------------------------------
-- 4. Prazo mudou depois do fluxo: marca a decisão pendente e avisa no sino
-- ---------------------------------------------------------------------
create or replace function public.fluxo_prazo_mudou()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_exec public.fluxo_execucoes%rowtype;
  v_abertas int;
  v_ancora date;
  v_novo text;
  v_quem uuid[];
begin
  select * into v_exec from public.fluxo_execucoes e where e.deadline_id = new.id;
  if not found then return null; end if;

  v_ancora := case when v_exec.ancora = 'meta' then coalesce(new.meta_interna, new.data_fim) else new.data_fim end;

  if new.status::text in ('descartado', 'cancelado') then
    v_novo := 'dispensa';
  elsif new.status::text in ('sugerido', 'confirmado') and v_ancora is distinct from v_exec.base_data then
    v_novo := 'reajuste';
  else
    -- voltou para a data de antes, foi cumprido ou reaberto na mesma data: nada a decidir
    v_novo := null;
  end if;

  if v_novo is not distinct from v_exec.pendente then return null; end if;

  if v_novo is not null then
    select count(*) into v_abertas
      from public.fluxo_tarefas ft join public.tasks t on t.id = ft.task_id
     where ft.execucao_id = v_exec.id and t.col::text <> 'feito' and t.archived_at is null;
    if v_abertas = 0 then
      v_novo := null;
      if v_exec.pendente is null then return null; end if;
    end if;
  end if;

  update public.fluxo_execucoes
     set pendente = v_novo, pendente_desde = case when v_novo is null then null else now() end
   where id = v_exec.id;

  -- Aviso só quando passa a existir uma decisão a tomar (não a cada ajuste seguido)
  if v_novo is not null and v_exec.pendente is null then
    select array_agg(distinct u) into v_quem
      from unnest(array[new.assigned_to, new.confirmed_by]) as u
     where u is not null
       and exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = u);
    if v_quem is not null then
      insert into public.notifications (user_id, office_id, title, body, link)
      select u, new.office_id,
             case when v_novo = 'dispensa' then 'Prazo dispensado: e as tarefas do fluxo?'
                  else 'O prazo mudou: ajustar as tarefas do fluxo?' end,
             left(format('%s · %s tarefa(s) ainda aberta(s) do fluxo "%s". Decida no Board.',
                         new.title, v_abertas, v_exec.modelo_nome), 300),
             '/app/board?tab=tarefas'
        from unnest(v_quem) as u;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.fluxo_prazo_mudou() from public, anon, authenticated;

drop trigger if exists fluxo_prazo_mudou on public.deadlines;
create trigger fluxo_prazo_mudou after update of data_fim, meta_interna, status on public.deadlines
  for each row
  when (old.data_fim is distinct from new.data_fim
        or old.meta_interna is distinct from new.meta_interna
        or old.status is distinct from new.status)
  execute function public.fluxo_prazo_mudou();


-- >>>>>>>>>>>>>>>>>>>> 20261215000600_1_carteira_andamentos.sql >>>>>>>>>>>>>>>>>>>>
-- =====================================================================
-- Acompanhamento processual com fontes oficiais (rodada 2026-12-15, grupo 0600)
--  1. carteira_jobs / carteira_itens: "Trazer a carteira pela OAB" (90 dias do DJEN, completado pelo
--     DataJud). Job em segundo plano, retomável (fila de trechos + lease), com teto de chamadas por lista.
--     A pessoa marca o que importar; a importação cria os processos (não duplica os já cadastrados).
--  2. processes.datajud_status / datajud_proxima_em: situação da última consulta ao DataJud por processo
--     (ok, vazio, não encontrado, fora da cobertura, fonte indisponível) e a próxima tentativa.
-- O tipo de cada movimentação (despacho, decisão…) é calculado na tela (src/lib/movimentos.ts): sem coluna.
-- Idempotente. Escrita das tabelas novas só pela service role (as server actions conferem a permissão
-- "processo.criar" antes); leitura por membros do escritório com essa permissão. Nada para anon.
-- =====================================================================

-- ---------- 1. Carteira pela OAB ----------
create table if not exists public.carteira_jobs (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  oab_id uuid references public.oabs(id) on delete set null,
  oab_uf text not null check (char_length(oab_uf) = 2),
  oab_numero text not null check (char_length(oab_numero) between 1 and 10),
  origem text not null default 'manual' check (origem in ('manual', 'oab_incluida')),
  status text not null default 'montando' check (status in ('montando', 'pronta', 'concluida', 'erro', 'cancelada')),
  fase text not null default 'djen' check (fase in ('djen', 'datajud', 'fim')),
  dias int not null default 90 check (dias between 1 and 365),
  desde date not null,
  ate date not null,
  fila jsonb not null default '[]'::jsonb,            -- trechos que faltam ler: [{a, b, p}]
  chamadas_djen int not null default 0,
  chamadas_datajud int not null default 0,
  teto_djen int not null default 120,
  teto_datajud int not null default 300,
  comunicacoes int not null default 0,
  processos int not null default 0,
  truncado boolean not null default false,            -- bateu no teto: a lista pode estar incompleta
  aviso text,
  erro text,
  tentativas int not null default 0,
  lease_ate timestamptz,                              -- quem está processando segura o job até aqui
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  concluido_em timestamptz,
  importado_em timestamptz
);
create index if not exists carteira_jobs_office_idx on public.carteira_jobs (office_id, created_at desc);
create index if not exists carteira_jobs_oab_idx on public.carteira_jobs (oab_id, created_at desc);
create index if not exists carteira_jobs_fila_idx on public.carteira_jobs (status, lease_ate nulls first) where status = 'montando';

create table if not exists public.carteira_itens (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.carteira_jobs(id) on delete cascade,
  office_id uuid not null references public.offices(id) on delete cascade,
  numero text not null check (numero ~ '^[0-9]{20}$'),
  numero_mask text,
  tribunal text,
  classe text,
  assunto text,
  orgao text,
  partes jsonb not null default '[]'::jsonb,          -- [{nome, polo}] dos destinatários das comunicações
  polos text[] not null default '{}'::text[],         -- polos que o escritório representou (inequívocos)
  ultima_pub date,
  primeira_pub date,
  hashes text[] not null default '{}'::text[],        -- comunicações já contadas (retomada sem contar em dobro)
  qtd_pubs int not null default 0,
  datajud_status text check (datajud_status is null or datajud_status in ('ok', 'vazio', 'nao_encontrado', 'sem_indice', 'fonte_indisponivel', 'pulado')),
  status text not null default 'pendente' check (status in ('pendente', 'importado', 'ignorado')),
  process_id uuid references public.processes(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, numero)
);
create index if not exists carteira_itens_job_idx on public.carteira_itens (job_id, ultima_pub desc nulls last);
create index if not exists carteira_itens_office_idx on public.carteira_itens (office_id);
create index if not exists carteira_itens_datajud_idx on public.carteira_itens (job_id) where datajud_status is null;

alter table public.carteira_jobs enable row level security;
alter table public.carteira_itens enable row level security;
revoke all on public.carteira_jobs from anon;
revoke all on public.carteira_itens from anon;
revoke insert, update, delete on public.carteira_jobs from authenticated;
revoke insert, update, delete on public.carteira_itens from authenticated;
grant select on public.carteira_jobs to authenticated;
grant select on public.carteira_itens to authenticated;
grant all on public.carteira_jobs to service_role;
grant all on public.carteira_itens to service_role;

drop policy if exists "carteira_jobs: membros leem" on public.carteira_jobs;
create policy "carteira_jobs: membros leem" on public.carteira_jobs for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'processo.criar')) or public.is_platform_admin());
drop policy if exists "carteira_itens: membros leem" on public.carteira_itens;
create policy "carteira_itens: membros leem" on public.carteira_itens for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'processo.criar')) or public.is_platform_admin());

-- ---------- 2. Situação da última consulta ao DataJud por processo ----------
alter table public.processes add column if not exists datajud_status text;
alter table public.processes add column if not exists datajud_proxima_em timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_datajud_status_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_datajud_status_check
      check (datajud_status is null or datajud_status in ('ok', 'vazio', 'nao_encontrado', 'sem_indice', 'fonte_indisponivel'));
  end if;
end $$;
comment on column public.processes.datajud_status is
  'Resultado da última consulta ao DataJud: ok | vazio | nao_encontrado | sem_indice | fonte_indisponivel (gravado pelo cron de andamentos).';
comment on column public.processes.datajud_proxima_em is
  'Quando o rodízio diário de andamentos deve consultar este processo de novo (estimativa).';


-- Recarrega o schema do PostgREST (colunas e tabelas novas visíveis na API na hora).
notify pgrst, 'reload schema';
