-- =====================================================================
-- Resumo da manhã por e-mail (cron /api/cron/lembretes, src/app/api/cron/lembretes/resumo-email.ts)
--  - resumo_email_envios: no máximo 1 e-mail de resumo por pessoa por dia (idempotência, junto com a
--    Idempotency-Key do Resend). sent_at marca o "desde o último resumo" das publicações novas.
--  - profile_prefs_merge_admin: grava uma chave em profiles.prefs de forma atômica pelo servidor
--    (link "deixar de receber" do e-mail, que funciona sem login).
-- A preferência fica em profiles.prefs.resumo_email (true/false; sem a chave: ligado para quem não tem push).
-- Tabela de controle: RLS ligado e SEM políticas => só a service role acessa (mesmo padrão de reminder_digests).
-- Idempotente: pode rodar de novo.
-- =====================================================================

create table if not exists public.resumo_email_envios (
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_on date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, sent_on)
);
create index if not exists resumo_email_envios_sent_on_idx on public.resumo_email_envios (sent_on);

alter table public.resumo_email_envios enable row level security;
revoke all on public.resumo_email_envios from anon, authenticated;
grant all on public.resumo_email_envios to service_role;

comment on table public.resumo_email_envios is
  'Resumo da manhã por e-mail: 1 linha por pessoa e dia enviado (idempotência). Só a service role acessa.';

-- Limpeza: o cron só lê os últimos 7 dias; guarda 60 para conferência.
create or replace function public.resumo_email_envios_cleanup()
returns void language sql security invoker set search_path = '' as $$
  delete from public.resumo_email_envios where sent_on < (now() at time zone 'America/Sao_Paulo')::date - 60;
$$;
revoke all on function public.resumo_email_envios_cleanup() from public, anon, authenticated;
grant execute on function public.resumo_email_envios_cleanup() to service_role;

create or replace function public.profile_prefs_merge_admin(p_user uuid, p_patch jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'prefs inválidas' using errcode = '22023';
  end if;
  update public.profiles p set prefs = coalesce(p.prefs, '{}'::jsonb) || p_patch where p.id = p_user;
end $$;
revoke all on function public.profile_prefs_merge_admin(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.profile_prefs_merge_admin(uuid, jsonb) to service_role;
