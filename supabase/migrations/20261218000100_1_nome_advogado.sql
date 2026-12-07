-- Busca por nome do cliente: o nome aparece como ADVOGADO no DJEN (fora das OABs do escritório).
-- A busca por nome só mostra publicações em que a pessoa é parte; estas colunas guardam o achado para o aviso
-- em Possíveis publicações ("inclua a OAB na assinatura" ou "troque de plano"). Gravadas só pelo cron (service role).
alter table public.clients
  add column if not exists nome_como_advogado_em timestamptz,
  add column if not exists nome_como_advogado_oab text;
