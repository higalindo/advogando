-- Padrão da meta interna para escritórios NOVOS: 1 dia útil antes do vencimento (antes eram 2).
-- Só muda o default da coluna (criada em 20261205000002_app.sql). NÃO altera linhas existentes:
-- cada escritório mantém o número que já tem. Idempotente: pode rodar mais de uma vez.
-- O código usa o mesmo valor em src/lib/meta-interna.ts (META_DIAS_PADRAO).
alter table public.offices alter column meta_dias set default 1;
