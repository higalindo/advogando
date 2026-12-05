-- FK extra para o PostgREST conseguir juntar membros ↔ perfis (o perfil é criado pelo trigger de auth.users antes de qualquer vínculo)
-- Idempotente: só cria se ainda não existir.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'office_members_profile_fk' and conrelid = 'public.office_members'::regclass) then
    alter table public.office_members
      add constraint office_members_profile_fk foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;
end $$;

-- Inadimplente (past_due) mantém o uso por até 15 dias (o cron de cobrança expira depois) — igual ao código (officeHasAccess)
create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.offices f where f.id = o and (
    f.status in ('active','past_due') or (f.status = 'trialing' and f.trial_ends_at > now())
  ));
$$;

-- Ativar/pausar OAB é decisão de sócio (antes qualquer membro conseguia via API pública)
drop policy if exists "oabs: membros editam" on public.oabs;
drop policy if exists "oabs: membros excluem" on public.oabs;
drop policy if exists "oabs: sócios editam" on public.oabs;
drop policy if exists "oabs: sócios excluem" on public.oabs;
create policy "oabs: sócios editam" on public.oabs for update to authenticated
  using (public.is_office_admin(office_id)) with check (public.is_office_admin(office_id));
create policy "oabs: sócios excluem" on public.oabs for delete to authenticated
  using (public.is_office_admin(office_id));

-- Sócio não pode remover o titular
drop policy if exists "membros: admin remove" on public.office_members;
create policy "membros: admin remove" on public.office_members for delete to authenticated
  using (public.is_office_admin(office_id) and user_id <> auth.uid() and role <> 'owner');

-- Convites: aceite é feito no servidor (service role) após conferir token e e-mail
create index if not exists office_invites_token_idx on public.office_invites (token_hash);

-- Soma do custo de IA no mês corrente (o PostgREST limita SELECT a 1000 linhas; a soma precisa ser no banco)
create or replace function public.ai_month_spend()
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage where created_at >= date_trunc('month', now() at time zone 'utc');
$$;
revoke all on function public.ai_month_spend() from public, anon, authenticated;
grant execute on function public.ai_month_spend() to service_role;
