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
