-- Complemento de 20261206000010_grants: o usuário logado (authenticated) precisa de
-- SELECT/INSERT/UPDATE/DELETE nas tabelas do app para o RLS decidir o acesso.
-- Critério: tabelas em que ele ainda NÃO tem SELECT. As que já receberam GRANT
-- explícito e restrito numa migração (todas incluem SELECT) ficam como estão.
-- Tabelas só do servidor continuam fechadas ao usuário.

do $$
declare r record;
begin
  for r in
    select c.oid, c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and c.relname not in ('deadline_reminders', 'reminder_digests', 'fin_receipt_counters', 'rate_limits')
  loop
    if not has_table_privilege('authenticated', r.oid, 'SELECT') then
      execute format('grant select, insert, update, delete on public.%I to authenticated', r.relname);
    end if;
  end loop;
end $$;
