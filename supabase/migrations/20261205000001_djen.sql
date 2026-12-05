-- =====================================================================
-- DJEN: cancelamentos, meio (Diário/Editais), metadados extras e estado da captura por OAB.
-- Idempotente. Não cria tabelas novas: as políticas RLS existentes continuam valendo.
-- =====================================================================

-- ---------- Publicações ----------
alter table public.publications add column if not exists ativo boolean not null default true;
alter table public.publications add column if not exists djen_status text;
alter table public.publications add column if not exists motivo_cancelamento text;
alter table public.publications add column if not exists data_cancelamento timestamptz;
alter table public.publications add column if not exists meio text;              -- 'D' Diário | 'E' Plataforma de Editais
alter table public.publications add column if not exists meio_completo text;
alter table public.publications add column if not exists id_orgao bigint;
alter table public.publications add column if not exists codigo_classe text;
alter table public.publications add column if not exists numero_comunicacao text;

create index if not exists publications_office_numero_idx
  on public.publications (office_id, numero_processo);
create index if not exists publications_canceladas_idx
  on public.publications (office_id) where not ativo;
-- Linhas gravadas antes desta versão (texto mal limpo) têm meio nulo: ver limparTextosAntigos() em src/lib/sync.ts
create index if not exists publications_meio_null_idx
  on public.publications (created_at) where meio is null;

-- ---------- OABs: estado da captura ----------
alter table public.oabs add column if not exists synced_until date;            -- último dia do DJEN totalmente conferido
alter table public.oabs add column if not exists last_sync_trigger text;       -- cron | manual | admin | onboarding
alter table public.oabs add column if not exists last_sync_error text;
alter table public.oabs add column if not exists last_sync_ok_at timestamptz;

-- ---------- Prazos: status 'cancelado' (comunicação cancelada no DJEN) ----------
alter type public.deadline_status add value if not exists 'cancelado';
