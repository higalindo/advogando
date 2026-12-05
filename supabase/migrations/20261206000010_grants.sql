-- Permissões de tabela (GRANT) para a Data API do Supabase.
-- Projetos novos do Supabase não concedem mais privilégios automáticos em public:
-- sem isto, o PostgREST responde 403 (42501) até para a service role.
-- O RLS continua sendo a regra de acesso; o GRANT só abre a porta para o RLS decidir.
-- Tabelas que já receberam GRANT explícito numa migração (restrições intencionais) não são alteradas.

do $$
declare r record;
begin
  for r in
    select c.oid, c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    -- service role (servidor, crons): acesso total em todas as tabelas
    execute format('grant all on public.%I to service_role', r.relname);
    -- usuário logado: só nas tabelas que nenhuma migração configurou para ele nem restringiu ao servidor
    if not has_table_privilege('authenticated', r.oid, 'SELECT')
       and r.relname not in ('deadline_reminders', 'reminder_digests', 'fin_receipt_counters', 'rate_limits')
    then
      execute format('grant select, insert, update, delete on public.%I to authenticated', r.relname);
    end if;
  end loop;
end $$;

-- Views: leitura pelo servidor; process_overview já é liberada ao usuário (security_invoker).
grant select on public.admin_office_overview to service_role;
grant select on public.process_overview to service_role;

-- Sequências (bigserial etc.)
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Funções: o servidor executa tudo; o usuário só o que já foi liberado nas migrações.
grant execute on all functions in schema public to service_role;

-- Objetos criados no futuro por migrações
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to service_role;
