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
