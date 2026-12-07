-- =====================================================================
-- Fila de IA: publicações presas em 'processing' voltam para a fila
--
-- publications.ai_processing_at: quando a leitura por IA começou (gravado junto com ai_status='processing').
-- O cron /api/cron/ai-queue (processAiQueue em src/lib/sync.ts) devolve para 'error' as que estão em
-- 'processing' há mais de 10 minutos; ai_attempts (já existente) limita a 3 tentativas, e na 3ª a publicação
-- sai da fila para "Leia e decida". Sem esta migração a fila funciona, mas não retoma as presas.
--
-- Só coluna e índice numa tabela que já tem RLS (as políticas por escritório continuam valendo; a coluna
-- é gravada só pela service role). Idempotente: pode rodar de novo.
-- =====================================================================

alter table public.publications add column if not exists ai_processing_at timestamptz;

create index if not exists publications_ai_processing_idx
  on public.publications (ai_processing_at) where ai_status = 'processing';

-- Garantia (já habilitada em 20261204000001_init.sql)
alter table public.publications enable row level security;

-- PostgREST: recarrega o cache do esquema
notify pgrst, 'reload schema';
