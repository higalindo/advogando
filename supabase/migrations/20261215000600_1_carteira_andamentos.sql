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
