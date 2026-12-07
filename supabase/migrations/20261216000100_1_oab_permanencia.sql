-- Regra de permanência da OAB: cada OAB fica pelo menos 1 mês no escritório depois de incluída ou reativada
-- antes de poder ser pausada/removida (mesma regra de src/lib/oab-permanencia.ts).
-- ativada_em: início do mês de uso (inclusão ou última reativação).
alter table public.oabs add column if not exists ativada_em timestamptz;
update public.oabs set ativada_em = created_at where ativada_em is null;
alter table public.oabs alter column ativada_em set default now();

create or replace function public.oab_permanencia()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    -- Reativou: o mês de uso recomeça.
    if new.active and not coalesce(old.active, false) then
      new.ativada_em := now();
    end if;
    -- Pausar antes de 1 mês: bloqueado para o usuário (JWT "authenticated"). O sistema (service role) continua
    -- podendo desativar, ex.: plano rebaixado ou falta de pagamento.
    if coalesce(old.active, false) and not new.active
       and coalesce((select auth.role()), '') = 'authenticated'
       and coalesce(old.ativada_em, old.created_at) > now() - interval '1 month' then
      raise exception 'Cada OAB fica pelo menos 1 mês no escritório antes de ser pausada.' using errcode = 'P0001';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if coalesce(old.active, false)
       and coalesce((select auth.role()), '') = 'authenticated'
       and coalesce(old.ativada_em, old.created_at) > now() - interval '1 month' then
      raise exception 'Cada OAB fica pelo menos 1 mês no escritório antes de ser removida.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end $$;

drop trigger if exists oabs_permanencia on public.oabs;
create trigger oabs_permanencia before update or delete on public.oabs
  for each row execute function public.oab_permanencia();
