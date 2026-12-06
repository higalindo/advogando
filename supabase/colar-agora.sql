-- =====================================================================
-- Advogando: SQL que falta (cole TUDO no Supabase > SQL Editor > Run, ANTES do deploy)
-- Conteúdo: 20261209000100_1_planos.sql + os 10 arquivos de colar-paridade-2.sql.
-- Tudo é idempotente: se alguma parte já foi rodada antes, rodar de novo não estraga nada.
-- =====================================================================

-- =====================================================================
-- 20261209000100_1_planos.sql
-- =====================================================================
-- =====================================================================
-- Cobrança (rodada de planos e teste com cartão):
--  1. Planos com nomes próprios: mesa→autonomo, sala→escritorio, andar→equipe, sede→banca.
--     O tipo public.plan_code é um enum: RENAME VALUE troca o rótulo em TODAS as colunas que o usam
--     (offices.plan, subscriptions.plan, signup_leads.plan) e nos valores padrão, sem reescrever linhas.
--     Funções com o código em texto (enforce_oab_limit) são recriadas.
--  2. Teste grátis com cartão: assinatura "trialing" com a 1ª cobrança agendada para o fim do teste,
--     dados do cartão para exibir (bandeira e final) e o id do cartão no Pagar.me (para reativar sem digitar de novo).
--  3. Avisos de fim de teste (cron de cobrança): registro para não repetir.
--  4. Textos do chat do site (chat_faq) com os nomes novos e a regra nova do teste.
-- Idempotente: pode rodar de novo. Rode ANTES de publicar o código novo (o app grava os códigos novos).
-- =====================================================================

-- ---------- 1. Códigos dos planos ----------
do $$
declare r record;
begin
  for r in select * from (values ('mesa','autonomo'), ('sala','escritorio'), ('andar','equipe'), ('sede','banca')) v(velho, novo) loop
    if exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
                where n.nspname = 'public' and t.typname = 'plan_code' and e.enumlabel = r.velho)
       and not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
                where n.nspname = 'public' and t.typname = 'plan_code' and e.enumlabel = r.novo) then
      execute format('alter type public.plan_code rename value %L to %L', r.velho, r.novo);
    end if;
  end loop;
end $$;

alter table public.offices alter column plan set default 'autonomo';

-- Limite de OABs pelo plano (mesma regra de planOabLimit em src/lib/plans.ts)
create or replace function public.enforce_oab_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_plan text; v_extra int; v_limit int; v_count int;
begin
  select plan::text, extra_oabs into v_plan, v_extra from public.offices where id = new.office_id;
  v_limit := case v_plan
               when 'autonomo' then 1 when 'escritorio' then 3 when 'equipe' then 5 when 'banca' then 10
               when 'mesa' then 1 when 'sala' then 3 when 'andar' then 5 when 'sede' then 10
               else 1 end
             + case when v_plan in ('banca', 'sede') then coalesce(v_extra, 0) else 0 end;
  select count(*) into v_count from public.oabs where office_id = new.office_id and active and id <> new.id;
  if new.active and v_count >= v_limit then
    raise exception 'Limite de OABs do plano atingido (%).', v_limit using errcode = 'P0001';
  end if;
  return new;
end $$;

-- activity_log NÃO é reescrito (é auditoria): metadados antigos com 'mesa'/'sala'/'andar'/'sede'
-- são lidos pelo app com normalizePlan() (src/lib/plans.ts).

-- ---------- 2. Teste grátis com cartão ----------
alter table public.subscriptions add column if not exists trial_ends_at timestamptz;
alter table public.subscriptions add column if not exists pagarme_card_id text;
alter table public.subscriptions add column if not exists card_brand text;
alter table public.subscriptions add column if not exists card_last4 text;
comment on column public.subscriptions.trial_ends_at is
  'Fim do teste grátis desta assinatura (= start_at no Pagar.me: dia da 1ª cobrança). Nulo fora do teste.';
comment on column public.subscriptions.pagarme_card_id is
  'Cartão salvo no cliente do Pagar.me (card_...). Usado só para reativar sem digitar o cartão de novo.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_card_last4_chk') then
    alter table public.subscriptions add constraint subscriptions_card_last4_chk check (card_last4 is null or card_last4 ~ '^\d{4}$');
  end if;
end $$;

-- No máximo UMA assinatura em teste por escritório (clique duplo ou duas abas não criam duas).
create unique index if not exists subscriptions_um_teste_uniq
  on public.subscriptions (office_id) where status = 'trialing';
create index if not exists subscriptions_trialing_idx on public.subscriptions (trial_ends_at) where status = 'trialing';

-- ---------- 3. Avisos de cobrança enviados (idempotência do cron) ----------
create table if not exists public.billing_notices (
  id bigserial primary key,
  office_id uuid not null references public.offices(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z0-9_]{1,40}$'),  -- trial_d2, trial_d0
  ref text not null default '',                           -- ex.: data do fim do teste
  created_at timestamptz not null default now(),
  unique (office_id, kind, ref)
);
alter table public.billing_notices enable row level security;
revoke all on public.billing_notices from anon, authenticated;
grant all on public.billing_notices to service_role;
grant usage, select on sequence public.billing_notices_id_seq to service_role;
-- Sem policy: só a service role (cron) lê e grava.

-- ---------- 4. Chat do site: nomes novos e regra do teste ----------
update public.chat_faq set answer =
  '7 dias grátis. Cadastre o cartão; a primeira cobrança é só no 8º dia e você cancela em 1 clique antes disso. Você informa seus dados e sua OAB, e em poucos minutos já vê as publicações dos últimos 30 dias resumidas.'
 where question = 'Como funciona o teste grátis?';
update public.chat_faq set answer =
  'Autônomo R$ 79,90/mês (1 OAB), Escritório R$ 199,90/mês (até 3 OABs), Equipe R$ 299,90/mês (até 5 OABs) e Banca R$ 499,90/mês (até 10 OABs, + R$ 39,90 por OAB extra). Todos com usuários ilimitados no escritório e sem fidelidade.'
 where question = 'Quanto custa?';
update public.chat_faq set answer =
  'Sim, para o teste grátis: você cadastra o cartão e a primeira cobrança é só no 8º dia. Cancele em 1 clique antes disso e nada é cobrado. Quem prefere Pix assina direto, sem teste.'
 where question = 'Preciso de cartão?';
update public.chat_faq set answer =
  'Sim. Não há fidelidade nem multa. Você cancela pelo próprio app em Escritório › Plano e mantém o acesso até o fim do período já pago.'
 where question = 'Posso cancelar quando quiser?';
-- Qualquer outra resposta ainda com os nomes antigos
update public.chat_faq set answer = replace(replace(replace(replace(answer, 'Mesa R$', 'Autônomo R$'), 'Sala R$', 'Escritório R$'), 'Andar R$', 'Equipe R$'), 'Sede R$', 'Banca R$')
 where answer ~ '(Mesa|Sala|Andar|Sede) R\$';
update public.chat_faq set answer = replace(answer, 'no Sede', 'no plano Banca') where answer like '%no Sede%';

notify pgrst, 'reload schema';


-- Advogando: migrações da paridade v2 (10/12/2026), em ordem.
-- ANTES DE PUBLICAR (deploy) a versão nova do app: cole este arquivo inteiro no SQL Editor do Supabase
-- (Dashboard › SQL Editor › New query) e clique em Run.
-- Todas são idempotentes: pode rodar de novo sem problema. Já estão também no fim de supabase/tudo.sql.
-- Conteúdo: 20261210000200_1_paridade_publicacoes.sql, 20261210000300_1_paridade_agenda.sql, 20261210000400_1_paridade_board.sql, 20261210000500_1_paridade_processos.sql, 20261210000600_1_paridade_clientes.sql, 20261210000700_1_paridade_financeiro.sql, 20261210000800_1_paridade_escritorio.sql, 20261210000900_1_paridade_ajuda.sql, 20261210001000_1_paridade_integracao.sql, 20261210001100_1_revisao_board.sql.
-- Depende das migrações anteriores (20261209000100_1_planos.sql e antes).

-- =====================================================================
-- 20261210000200_1_paridade_publicacoes.sql
-- =====================================================================
-- =====================================================================
-- Publicações: paridade (2026-12-10)
--  1. Descarte com motivo: publications.discard_reason, discarded_by, discarded_at
--     (autor e hora vêm da sessão, por gatilho; saem quando a publicação volta à caixa).
--  2. Tarefa ligada à publicação: tasks.publication_id.
--  3. Categorias novas: audiencia (separada de pauta de julgamento), pagamento (pagamento e valores),
--     nao_publicado (ato não publicado) e audiencia_cancelada. O gatilho de categoria passa a separar
--     audiência de pauta e a reconhecer pagamentos e audiências canceladas pelo texto.
--  4. Busca por parte: publications.partes_busca (destinatários + partes lidas pela IA).
--  5. pub_contagens: "todas" = caixa aberta (sem arquivadas e descartadas), "tudo" = tudo,
--     filtro "Nenhuma OAB do escritório" (p_sem_oab) e busca também nas partes.
-- Idempotente. Nenhuma tabela nova: publications e tasks já têm RLS por escritório (is_member / has_perm).
-- As funções de leitura são SECURITY INVOKER (respeitam o RLS) e ainda conferem is_member.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Descarte com motivo
-- ---------------------------------------------------------------------
alter table public.publications add column if not exists discard_reason text;
alter table public.publications add column if not exists discarded_by uuid references auth.users(id) on delete set null;
alter table public.publications add column if not exists discarded_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'publications_discard_reason_len') then
    alter table public.publications add constraint publications_discard_reason_len
      check (discard_reason is null or char_length(discard_reason) <= 500);
  end if;
end $$;

comment on column public.publications.discard_reason is 'Motivo informado ao descartar (até 500 caracteres). Some quando a publicação volta à caixa.';
comment on column public.publications.discarded_by is 'Quem descartou (gatilho, pela sessão).';
comment on column public.publications.discarded_at is 'Quando foi descartada (gatilho).';

-- Autor e hora pela sessão. Saindo de "descartada", limpa os três campos.
create or replace function public.pub_descarte()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status::text = 'descartada' then
    if tg_op = 'INSERT' or old.status::text is distinct from 'descartada' then
      new.discarded_at := now();
      new.discarded_by := coalesce(auth.uid(), new.discarded_by);
    else
      -- já descartada: autor e hora não mudam (o motivo pode ser corrigido)
      new.discarded_at := old.discarded_at;
      new.discarded_by := old.discarded_by;
    end if;
    new.discard_reason := nullif(trim(coalesce(new.discard_reason, '')), '');
  else
    new.discard_reason := null;
    new.discarded_by := null;
    new.discarded_at := null;
  end if;
  return new;
end $$;
revoke all on function public.pub_descarte() from public, anon;

drop trigger if exists publications_descarte on public.publications;
create trigger publications_descarte
  before insert or update of status, discard_reason on public.publications
  for each row execute function public.pub_descarte();

-- ---------------------------------------------------------------------
-- 2. Tarefa ligada à publicação
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists publication_id uuid references public.publications(id) on delete set null;
create index if not exists tasks_office_publication_idx on public.tasks (office_id, publication_id) where publication_id is not null;
comment on column public.tasks.publication_id is 'Publicação de origem (tarefa criada pela caixa de publicações).';

-- ---------------------------------------------------------------------
-- 3. Categorias novas
-- ---------------------------------------------------------------------
alter table public.publications drop constraint if exists publications_categoria_check;
alter table public.publications add constraint publications_categoria_check
  check (categoria is null or categoria in (
    'prazo','sentenca','decisao','despacho','acordao','citacao','pauta','audiencia','audiencia_cancelada',
    'pagamento','nao_publicado','leia_decida','so_ciencia','edital','outros'
  ));

comment on column public.publications.categoria is
  'prazo | sentenca | decisao | despacho | acordao | citacao | pauta (pauta de julgamento) | audiencia | audiencia_cancelada | '
  'pagamento (pagamento e valores) | nao_publicado (ato não publicado) | leia_decida | so_ciencia | edital | outros. '
  'Pré-classificador do sync ou leitura da IA, refinada pelo gatilho; o usuário pode mudar.';

-- Refino pelo texto (espelho de refinarPeloTexto em publicacoes/_lib/paridade.ts):
--  audiência cancelada > audiência (fora de sessão/pauta de julgamento) > pagamento e valores.
--  Só mexe em pauta, leia_decida, so_ciencia e outros: "prazo" e os atos (sentença, decisão…) ficam.
create or replace function public.pub_categoria_pelo_texto(atual text, tc text, td text, txt text)
returns text language sql immutable parallel safe set search_path = '' as $$
  with n as (
    select lower(translate(coalesce(tc, '') || ' ' || coalesce(td, '') || ' ' || left(coalesce(txt, ''), 6000),
      'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as t
  )
  select case
    when atual is null or atual not in ('pauta','leia_decida','so_ciencia','outros') then atual
    when n.t ~ '\maudiencia' and n.t ~ '(cancelad|desmarcad|retirad[ao] de pauta|tornad[ao] sem efeito)' then 'audiencia_cancelada'
    when n.t ~ '\maudiencia' and n.t !~ '(sessao (virtual |presencial )?de julgamento|pauta de julgamento|julgamento virtual|sessao virtual)' then 'audiencia'
    when atual <> 'pauta' and n.t ~ '(\malvara|\mrpv\M|requisicao de pequeno valor|precatorio|levantamento d[eo]|deposito judicial|guia de deposito|liberacao de valores|transferencia de valores)' then 'pagamento'
    else atual
  end
  from n;
$$;
revoke all on function public.pub_categoria_pelo_texto(text, text, text, text) from public, anon;
grant execute on function public.pub_categoria_pelo_texto(text, text, text, text) to authenticated, service_role;

-- Gatilho de categoria (substitui o da 20261208000300_1, mantendo o que ele fazia):
-- sem categoria, deduz da leitura; básica, refina pelo tipo do ato; depois refina pelo texto.
-- A categoria fina da IA também pode trazer os valores novos. Só no insert ou quando ai_json muda:
-- a escolha manual do usuário (update só de categoria) nunca é trocada.
create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
declare
  fina text;
begin
  if not (tg_op = 'INSERT' or new.ai_json is distinct from old.ai_json) then
    return new;
  end if;
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  fina := case when jsonb_typeof(new.ai_json) = 'object' then new.ai_json->>'categoria_fina' end;
  if fina in ('audiencia','audiencia_cancelada','pagamento','nao_publicado')
     and new.categoria in ('prazo','leia_decida','pauta','so_ciencia','outros') then
    new.categoria := fina;
    return new;
  end if;
  if new.categoria in ('prazo','leia_decida') then
    if fina is null or fina not in ('sentenca','decisao','despacho','acordao','citacao','edital') then
      fina := coalesce(public.pub_categoria_pelo_tipo(new.tipo_comunicacao, new.tipo_documento),
                       case when new.meio = 'E' then 'edital' end);
    end if;
    new.categoria := public.pub_categoria_refinar(new.categoria, fina);
  end if;
  new.categoria := public.pub_categoria_pelo_texto(new.categoria, new.tipo_comunicacao, new.tipo_documento, new.texto);
  return new;
end $$;
revoke all on function public.pub_set_categoria() from public, anon;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Separa as audiências que estavam em "pauta" (uma vez; rodar de novo não muda nada)
update public.publications p
   set categoria = public.pub_categoria_pelo_texto(p.categoria, p.tipo_comunicacao, p.tipo_documento, p.texto)
 where p.categoria = 'pauta'
   and public.pub_categoria_pelo_texto(p.categoria, p.tipo_comunicacao, p.tipo_documento, p.texto) <> p.categoria;

-- ---------------------------------------------------------------------
-- 4. Busca por parte
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'publications' and column_name = 'partes_busca') then
    alter table public.publications add column partes_busca text
      generated always as (coalesce(destinatarios::text, '') || ' ' || coalesce(ai_json->>'partes', '')) stored;
  end if;
end $$;
-- Opclass qualificado com o schema real do pg_trgm (public ou extensions; ver 20261205000002_app.sql)
do $$
declare s text;
begin
  select n.nspname into s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if s is null then raise exception 'pg_trgm não está instalada'; end if;
  if not exists (select 1 from pg_class where relname = 'publications_partes_busca_trgm' and relnamespace = 'public'::regnamespace) then
    execute format('create index publications_partes_busca_trgm on public.publications using gin (partes_busca %I.gin_trgm_ops)', s);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Contadores da caixa
-- ---------------------------------------------------------------------
-- Troca a assinatura (novo parâmetro p_sem_oab): remove a antiga para não haver duas versões ambíguas.
drop function if exists public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint);

create or replace function public.pub_contagens(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null,
  p_orgao text default null,
  p_id_orgao bigint default null,
  p_sem_oab boolean default false
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
  pat text := case when nullif(trim(p_q), '') is null then null
                   else '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  dig text := nullif(regexp_replace(coalesce(p_digits, ''), '\D', '', 'g'), '');
begin
  if p_office is null or not public.is_member(p_office) then
    return null;
  end if;

  with base as (
    select p.status::text as st,
           coalesce(p.ativo, true) as ativo,
           p.categoria,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text = 'sugerido') as sug,
           exists (select 1 from public.deadlines d
                    where d.publication_id = p.id and d.office_id = p_office and d.status::text in ('confirmado','cumprido')) as conf
      from public.publications p
     where p.office_id = p_office
       and (p_trib is null or p.tribunal = p_trib)
       and (p_cat is null or p.categoria = p_cat)
       and (p_id_orgao is null or p.id_orgao = p_id_orgao)
       and (p_orgao is null or p.orgao = p_orgao)
       and (p_oab is null or p.oab_id = p_oab
            or exists (select 1 from public.publication_oabs po
                        where po.publication_id = p.id and po.oab_id = p_oab))
       and (not coalesce(p_sem_oab, false) or p.oab_id is null)
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat
            or p.partes_busca ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria in ('leia_decida','sentenca','decisao','despacho','acordao','citacao','edital','pagamento')),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*) filter (where ativo and st in ('nova','lida')),
    'tudo',        count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint, boolean) from public, anon;
grant execute on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint, boolean) to authenticated;

-- =====================================================================
-- 20261210000300_1_paridade_agenda.sql
-- =====================================================================
-- =====================================================================
-- Agenda: compromisso que se repete todo ano (aniversário de contrato, renovação, perícia anual).
-- Idempotente: recria a constraint de events.recurrence aceitando 'anual'.
-- Nenhuma tabela nova (RLS e grants de events continuam os das migrações anteriores).
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'events_recurrence_check' and conrelid = 'public.events'::regclass) then
    alter table public.events drop constraint events_recurrence_check;
  end if;
  alter table public.events add constraint events_recurrence_check
    check (recurrence is null or recurrence in ('semanal','quinzenal','mensal','anual'));
end $$;

comment on column public.events.recurrence is 'semanal | quinzenal | mensal | anual (null = não repete). As ocorrências são criadas de uma vez, ligadas por series_id.';

notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000400_1_paridade_board.sql
-- =====================================================================
-- =====================================================================
-- Board: paridade de funções
--  1. Etapas do processo: + "instrucao" e "sentenca" (6 etapas no quadro de Processos).
--     Vale para processes.etapa, etapa_ignorada e etapa_sugerida.
--  2. Área "bancario" no check de processes.area (lista atual + bancario).
--  3. Tipos de tarefa: + "cliente" e "documento" (os antigos continuam valendo).
--  4. Apoio com até 5 pessoas: tasks.apoio_ids uuid[] (apoio_id continua = primeiro apoio,
--     mantido por gatilho para o código antigo e para revokeMember).
-- Idempotente: pode rodar de novo sem efeito colateral.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Etapas do processo
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_etapa_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_check;
  end if;
  alter table public.processes add constraint processes_etapa_check
    check (etapa in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_ignorada_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_ignorada_check;
  end if;
  alter table public.processes add constraint processes_etapa_ignorada_check
    check (etapa_ignorada is null or etapa_ignorada in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'));

  if exists (select 1 from pg_constraint where conname = 'processes_etapa_sugerida_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_etapa_sugerida_check;
  end if;
  alter table public.processes add constraint processes_etapa_sugerida_check
    check ((etapa_sugerida is null or etapa_sugerida in ('conhecimento','instrucao','sentenca','recursal','cumprimento','encerrado'))
           and char_length(coalesce(etapa_sugerida_motivo, '')) <= 300
           and char_length(coalesce(etapa_sugerida_trecho, '')) <= 400);
end $$;

-- ---------------------------------------------------------------------
-- 2. Área "bancario"
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('bancario','civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------------------------------------------------------------------
-- 3. Tipos de tarefa
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'tasks_tipo_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks drop constraint tasks_tipo_check;
  end if;
  alter table public.tasks add constraint tasks_tipo_check
    check (tipo is null or tipo in ('peca','diligencia','cliente','documento','administrativo','audiencia','reuniao','ligacao','outro'));
end $$;

-- ---------------------------------------------------------------------
-- 4. Apoio (até 5 pessoas)
-- ---------------------------------------------------------------------
alter table public.tasks add column if not exists apoio_ids uuid[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_apoio_ids_max_check' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_apoio_ids_max_check check (cardinality(apoio_ids) <= 5);
  end if;
end $$;

-- quem já tinha um apoio passa a tê-lo na lista (só onde a lista ainda está vazia)
update public.tasks set apoio_ids = array[apoio_id]
 where apoio_id is not null and cardinality(apoio_ids) = 0;

create index if not exists tasks_apoio_ids_idx on public.tasks using gin (apoio_ids);

-- Mantém apoio_id (primeiro da lista) e apoio_ids em sintonia, venha a escrita de onde vier:
--  - quem grava apoio_ids (código novo): apoio_id = primeiro da lista;
--  - quem grava só apoio_id (código antigo, transferência ao remover membro): troca na lista.
create or replace function public.tasks_sync_apoios()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.apoio_ids := coalesce(new.apoio_ids, '{}');
  if tg_op = 'INSERT' then
    if cardinality(new.apoio_ids) = 0 and new.apoio_id is not null then
      new.apoio_ids := array[new.apoio_id];
    end if;
  elsif new.apoio_ids is distinct from old.apoio_ids then
    null; -- a lista manda
  elsif new.apoio_id is distinct from old.apoio_id then
    if new.apoio_id is null then
      new.apoio_ids := array_remove(new.apoio_ids, old.apoio_id);
    elsif old.apoio_id is not null and old.apoio_id = any(new.apoio_ids) then
      new.apoio_ids := array_replace(new.apoio_ids, old.apoio_id, new.apoio_id);
    elsif not (new.apoio_id = any(new.apoio_ids)) then
      new.apoio_ids := array_prepend(new.apoio_id, new.apoio_ids);
    end if;
  end if;
  -- sem repetidos, mantendo a ordem
  select coalesce(array_agg(u order by o), '{}') into new.apoio_ids
    from (select u, min(o) as o from unnest(new.apoio_ids) with ordinality as t(u, o) where u is not null group by u) s;
  new.apoio_ids := new.apoio_ids[1:5];
  new.apoio_id := new.apoio_ids[1];
  return new;
end $$;

drop trigger if exists tasks_sync_apoios on public.tasks;
create trigger tasks_sync_apoios before insert or update of apoio_id, apoio_ids on public.tasks
  for each row execute function public.tasks_sync_apoios();

revoke all on function public.tasks_sync_apoios() from public, anon, authenticated;

-- Quem sai da equipe sai também do apoio das tarefas do escritório (revokeMember só troca o apoio_id,
-- que é o primeiro da lista; sem isto, o 2º ao 5º apoio ficariam na lista e a tarefa não salvaria mais).
create or replace function public.tasks_tirar_apoio_de_ex_membro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks
     set apoio_ids = array_remove(apoio_ids, old.user_id)
   where office_id = old.office_id and old.user_id = any(apoio_ids);
  return old;
end $$;

drop trigger if exists office_members_tirar_apoio on public.office_members;
create trigger office_members_tirar_apoio after delete on public.office_members
  for each row execute function public.tasks_tirar_apoio_de_ex_membro();

revoke all on function public.tasks_tirar_apoio_de_ex_membro() from public, anon, authenticated;

-- =====================================================================
-- 20261210000500_1_paridade_processos.sql
-- =====================================================================
-- =====================================================================
-- Processos: paridade de funções
--  1. processes: nome curto, autor do cadastro, resumo da IA (cache), sugestões da IA (cache),
--     IA desligada por processo.
--  2. process_parties.papel: papel processual (Autor, Réu, Requerente... 22 papéis).
--  3. process_notes: anotações da equipe na linha do tempo (autor e data).
--  4. process_documents + bucket privado "processos-documentos" (até 30 MB por arquivo).
--  5. process_visits: última visita de cada pessoa à ficha ("Com novidade desde a sua última visita").
--  6. Busca: CPF/CNPJ (só dígitos) das partes e o nome curto (o do cliente fica fora: exige cliente.ver).
--  7. process_overview: título "Autor x Réu e outros", resumo da IA de uma linha, novidade com
--     andamento e anotação de outra pessoa; "encerrados" = arquivado ou fase Encerrado.
--
-- As fases "instrucao"/"sentenca" e a área "bancario" entram nos checks em 20261210000400_1_paridade_board.sql.
-- Idempotente: pode rodar de novo sem efeito colateral. Tabelas novas com RLS por escritório
-- (is_member + has_perm), no mesmo padrão de process_parties e client_notes.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colunas novas em processes
-- ---------------------------------------------------------------------
alter table public.processes add column if not exists nome_curto text;
alter table public.processes add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.processes alter column created_by set default auth.uid();
alter table public.processes add column if not exists ia_desligada boolean not null default false;
-- {"titulo": "...", "linha": "...", "bullets": [{"texto": "...", "pub": "<uuid>", "data": "AAAA-MM-DD"}],
--  "mudou": [...], "atencao": [...], "proximo": {"texto": "...", "pub": ..., "data": ...}, "base": 3, "ate": "AAAA-MM-DD"}
alter table public.processes add column if not exists resumo_ia jsonb;
alter table public.processes add column if not exists resumo_ia_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_em timestamptz;
alter table public.processes add column if not exists resumo_conferido_por uuid references auth.users(id) on delete set null;
-- Sugestões de campos lidas pela IA (card "Sugestões"), guardadas para não reler a cada visita
alter table public.processes add column if not exists ia_sugestoes jsonb;
alter table public.processes add column if not exists ia_sugestoes_em timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_nome_curto_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_nome_curto_check
      check (nome_curto is null or char_length(nome_curto) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'processes_resumo_ia_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_resumo_ia_check
      check ((resumo_ia is null or (jsonb_typeof(resumo_ia) = 'object' and pg_column_size(resumo_ia) <= 20000))
             and (ia_sugestoes is null or (jsonb_typeof(ia_sugestoes) = 'array' and pg_column_size(ia_sugestoes) <= 30000)));
  end if;
end $$;

comment on column public.processes.nome_curto is 'Nome curto do processo (título na lista e na ficha). Vazio: "Autor x Réu e outros".';
comment on column public.processes.resumo_ia is 'Resumo do processo gerado pela IA a partir das publicações (cache).';
comment on column public.processes.ia_desligada is 'IA desligada só neste processo (resumo e sugestões).';

-- ---------------------------------------------------------------------
-- 2. Papel processual da parte
-- ---------------------------------------------------------------------
alter table public.process_parties add column if not exists papel text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'process_parties_papel_check' and conrelid = 'public.process_parties'::regclass) then
    alter table public.process_parties add constraint process_parties_papel_check check (papel is null or papel in (
      'autor','reu','requerente','requerido','reclamante','reclamado','exequente','executado','embargante','embargado',
      'agravante','agravado','apelante','apelado','impetrante','impetrado','litisconsorte','interessado',
      'terceiro_interessado','assistente','denunciado','outro'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Anotações da equipe
-- ---------------------------------------------------------------------
create table if not exists public.process_notes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists process_notes_process_idx on public.process_notes (process_id, created_at desc);
create index if not exists process_notes_office_idx on public.process_notes (office_id);

-- ---------------------------------------------------------------------
-- 4. Documentos do processo
-- ---------------------------------------------------------------------
create table if not exists public.process_documents (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  path text not null,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 31457280),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists process_documents_path_uniq on public.process_documents (path);
create index if not exists process_documents_process_idx on public.process_documents (process_id, created_at desc);
create index if not exists process_documents_office_idx on public.process_documents (office_id);

-- ---------------------------------------------------------------------
-- 5. Última visita à ficha (por pessoa)
-- ---------------------------------------------------------------------
create table if not exists public.process_visits (
  office_id uuid not null references public.offices(id) on delete cascade,
  process_id uuid not null references public.processes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  seen_at timestamptz not null default now(),
  primary key (process_id, user_id)
);
create index if not exists process_visits_user_idx on public.process_visits (user_id, office_id);

-- O processo da linha precisa ser do mesmo escritório (as três tabelas)
create or replace function public.process_child_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.processes p where p.id = new.process_id and p.office_id = new.office_id) then
    raise exception 'processo de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.process_child_same_office() from public, anon, authenticated;

drop trigger if exists process_notes_same_office on public.process_notes;
create trigger process_notes_same_office before insert or update of process_id, office_id on public.process_notes
  for each row execute function public.process_child_same_office();
drop trigger if exists process_documents_same_office on public.process_documents;
create trigger process_documents_same_office before insert or update of process_id, office_id on public.process_documents
  for each row execute function public.process_child_same_office();
drop trigger if exists process_visits_same_office on public.process_visits;
create trigger process_visits_same_office before insert or update of process_id, office_id on public.process_visits
  for each row execute function public.process_child_same_office();

-- created_at/created_by verdadeiros (mesma trava das outras tabelas, 20261207000001_seguranca)
do $$
begin
  if to_regprocedure('public.keep_creation_columns()') is not null then
    drop trigger if exists keep_creation_columns on public.process_notes;
    create trigger keep_creation_columns before insert or update on public.process_notes
      for each row execute function public.keep_creation_columns('by');
    drop trigger if exists keep_creation_columns on public.process_documents;
    create trigger keep_creation_columns before insert or update on public.process_documents
      for each row execute function public.keep_creation_columns('by');
  end if;
end $$;

alter table public.process_notes enable row level security;
alter table public.process_documents enable row level security;
alter table public.process_visits enable row level security;

drop policy if exists "process_notes: membros leem" on public.process_notes;
drop policy if exists "process_notes: função permite anotar" on public.process_notes;
drop policy if exists "process_notes: autor ou sócio apaga" on public.process_notes;
create policy "process_notes: membros leem" on public.process_notes for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
create policy "process_notes: função permite anotar" on public.process_notes for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'processo.editar')
              and public.office_has_access(office_id) and created_by = auth.uid());
create policy "process_notes: autor ou sócio apaga" on public.process_notes for delete to authenticated
  using (public.is_member(office_id) and (created_by = auth.uid() or public.is_office_admin(office_id)));

-- Documentos: a sessão só lê e apaga a linha; quem grava é o servidor (service role), depois de conferir o arquivo.
drop policy if exists "process_documents: membros leem" on public.process_documents;
drop policy if exists "process_documents: função permite apagar" on public.process_documents;
create policy "process_documents: membros leem" on public.process_documents for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- Apaga o próprio documento (documento.enviar) ou o de outra pessoa (documento.gerir_outros), como em client_documents.
create policy "process_documents: função permite apagar" on public.process_documents for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'documento.enviar'))
              or public.has_perm(office_id, 'documento.gerir_outros')));

drop policy if exists "process_visits: dono lê" on public.process_visits;
drop policy if exists "process_visits: dono grava" on public.process_visits;
drop policy if exists "process_visits: dono atualiza" on public.process_visits;
create policy "process_visits: dono lê" on public.process_visits for select to authenticated
  using (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono grava" on public.process_visits for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(office_id));
create policy "process_visits: dono atualiza" on public.process_visits for update to authenticated
  using (user_id = auth.uid() and public.is_member(office_id)) with check (user_id = auth.uid() and public.is_member(office_id));

revoke all on public.process_notes, public.process_documents, public.process_visits from anon;
revoke all on public.process_notes, public.process_documents, public.process_visits from authenticated;
grant select, insert, delete on public.process_notes to authenticated;
grant select, delete on public.process_documents to authenticated;
grant select, insert, update on public.process_visits to authenticated;
grant all on public.process_notes, public.process_documents, public.process_visits to service_role;

-- Bucket privado (sem políticas em storage.objects: só o servidor lê e grava, com URL assinada)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('processos-documentos', 'processos-documentos', false, 31457280,
        array['application/pdf','image/jpeg','image/png','image/heic','image/webp',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Bytes guardados nos documentos de processos do escritório (a cota de 5 GB soma com os do cliente).
create or replace function public.process_storage_bytes(p_office uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when public.is_member(p_office) or public.is_platform_admin() or coalesce(auth.role(), '') = 'service_role'
              then coalesce((select sum(d.size_bytes) from public.process_documents d where d.office_id = p_office), 0)::bigint
              else 0::bigint end;
$$;
revoke all on function public.process_storage_bytes(uuid) from public, anon;
grant execute on function public.process_storage_bytes(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Busca com CPF/CNPJ das partes (só dígitos) e nome curto
--    O CPF/CNPJ do cliente NÃO entra: processes é legível por qualquer membro, e clients exige cliente.ver.
--    A lista de processos casa o documento do cliente lendo clients (RLS) e filtrando por client_id.
-- ---------------------------------------------------------------------
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    coalesce((select string_agg(regexp_replace(pp.documento, '\D', '', 'g'), ' ') from public.process_parties pp
               where pp.process_id = new.id and pp.office_id = new.office_id and pp.documento is not null), '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.nome_curto, new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;
drop trigger if exists processes_search on public.processes;
create trigger processes_search before insert or update of numero, numero_mask, tribunal, classe, orgao, client_id, nome_curto, search_text
  on public.processes
  for each row execute function public.processes_search_trg();

-- Parte com documento alterado também recalcula a busca
drop trigger if exists process_parties_touch on public.process_parties;
create trigger process_parties_touch after insert or update of nome, documento, process_id or delete on public.process_parties
  for each row execute function public.process_parties_touch();

-- Cliente renomeado: atualiza a busca dos processos dele (o CPF/CNPJ do cliente não entra na busca)
create or replace function public.clients_name_touch_processes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.processes set search_text = null where client_id = new.id and office_id = new.office_id;
  end if;
  return null;
end $$;
revoke all on function public.clients_name_touch_processes() from public, anon, authenticated;
drop trigger if exists clients_name_processes on public.clients;
create trigger clients_name_processes after update of name on public.clients
  for each row execute function public.clients_name_touch_processes();

-- Recalcula a busca dos processos com parte que tem CPF/CNPJ, e dos que têm cliente com documento
-- (assim sai de search_text o CPF/CNPJ do cliente, caso uma versão anterior desta migração o tenha gravado)
update public.processes p set search_text = null
 where exists (select 1 from public.clients c where c.id = p.client_id and c.document is not null and c.document <> '')
    or exists (select 1 from public.process_parties pp where pp.process_id = p.id and pp.documento is not null);

-- ---------------------------------------------------------------------
-- 7. Visão da lista
-- ---------------------------------------------------------------------
drop view if exists public.process_overview;
create view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  p.nome_curto,
  -- Título: nome curto ou "Autor x Réu e outros" (sem partes: null, a tela mostra o número)
  coalesce(nullif(btrim(p.nome_curto), ''),
    case when pa.autor is null and pa.reu is null then null
         else concat_ws(' x ', coalesce(pa.autor, 'Parte autora'), pa.reu)
              || case when pa.n_ativo > 1 or pa.n_passivo > 1 then ' e outros' else '' end end) as titulo,
  case when p.ia_desligada then null else p.resumo_ia->>'linha' end as resumo_linha,
  case when p.ia_desligada then null else p.resumo_ia_em end as resumo_em,
  d.data_fim as prox_fim,
  d.meta_interna as prox_meta,
  d.status::text as prox_status,
  coalesce(s.sugeridos, 0)::int as sugeridos,
  coalesce(n.novas, 0)::int as novas,
  u.ultima as ultima_mov,
  coalesce(u.ultima, (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and p.etapa <> 'encerrado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
  -- Novidade: publicação nova sem leitura, ou andamento / anotação de outra pessoa depois da última visita
  -- (sem visita registrada, conta o que chegou nos últimos 7 dias)
  (coalesce(n.novas, 0) > 0
   or exists (select 1 from public.process_movements m
               where m.process_id = p.id and m.office_id = p.office_id
                 and m.created_at > coalesce(v.seen_at, now() - interval '7 days'))
   or exists (select 1 from public.process_notes pn
               where pn.process_id = p.id and pn.office_id = p.office_id
                 and pn.created_by is distinct from auth.uid()
                 and pn.created_at > coalesce(v.seen_at, now() - interval '7 days'))) as novidade,
  (p.status = 'arquivado' or p.etapa = 'encerrado') as encerrado
from public.processes p
left join public.clients c on c.id = p.client_id
left join public.process_visits v on v.process_id = p.id and v.user_id = auth.uid()
left join lateral (
  select
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as autor,
    (select pp.nome from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo'
      order by (pp.client_id is not null) desc, pp.created_at, pp.nome limit 1) as reu,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'ativo') as n_ativo,
    (select count(*) from public.process_parties pp where pp.process_id = p.id and pp.office_id = p.office_id and pp.polo = 'passivo') as n_passivo
) pa on true
left join lateral (
  select dl.data_fim, dl.meta_interna, dl.status
  from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id
    and dl.status in ('sugerido', 'confirmado') and dl.done_at is null
  order by dl.data_fim asc nulls last
  limit 1
) d on true
left join lateral (
  select count(*) as sugeridos from public.deadlines dl
  where dl.process_id = p.id and dl.office_id = p.office_id and dl.status = 'sugerido' and dl.done_at is null
) s on true
left join lateral (
  select count(*) as novas from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id and pu.status = 'nova' and pu.ativo
) n on true
left join lateral (
  select max(pu.data_disponibilizacao) as ultima from public.publications pu
  where pu.process_id = p.id and pu.office_id = p.office_id
) u on true;

revoke all on public.process_overview from anon;
grant select on public.process_overview to authenticated, service_role;

create index if not exists process_movements_created_idx on public.process_movements (process_id, created_at desc);

-- Contadores das visões numa consulta só. "Ativos" = não encerrados (nem arquivado, nem fase Encerrado).
create or replace function public.process_counts(p_office uuid)
returns table (precisam bigint, novidade bigint, ativos bigint, encerrados bigint, total bigint)
language sql stable security invoker set search_path = '' as $$
  select
    count(*) filter (where o.precisa),
    count(*) filter (where o.novidade),
    count(*) filter (where not o.encerrado),
    count(*) filter (where o.encerrado),
    count(*)
  from public.process_overview o
  where o.office_id = p_office;
$$;
revoke all on function public.process_counts(uuid) from public, anon;
grant execute on function public.process_counts(uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (colunas, tabelas, visão e funções novas)
notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000600_1_paridade_clientes.sql
-- =====================================================================
-- =====================================================================
-- Paridade de Clientes (ficha em abas)
--  1. Anotações internas do cliente (client_notes): uma linha por anotação, com autor e data.
--  2. Documentos do cliente (client_documents) + bucket privado "clientes-documentos" (até 30 MB por arquivo)
--     e o total usado pelo escritório (office_storage_bytes) para o medidor de 5 GB.
--  3. LGPD: canais bloqueados a pedido do titular (clients.canais_bloqueados) e anonimização
--     (clients.anonymized_at + função anonymize_client, recusada enquanto houver processo ligado).
--  4. Juntar cadastros duplicados (merge_clients): move tudo o que aponta para o cadastro absorvido.
-- Idempotente: pode rodar mais de uma vez. Acesso pela sessão segue o padrão do escritório
-- (is_member + has_perm); arquivos só pelo servidor (URL assinada), como os comprovantes do financeiro.
-- Permissões finas usadas (src/lib/permissions.ts, grupo de paridade): documento.enviar, documento.gerir_outros,
-- anotacao.remover_outros, cliente.juntar, cliente.anonimizar. Titular e sócios sempre passam (has_perm).
-- =====================================================================

-- ---------- 1. Anotações internas ----------
create table if not exists public.client_notes (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  author_name text check (author_name is null or char_length(author_name) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists client_notes_client_idx on public.client_notes (client_id, created_at desc);
create index if not exists client_notes_office_idx on public.client_notes (office_id);

-- ---------- 2. Documentos do cliente ----------
create table if not exists public.client_documents (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  path text not null,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 31457280),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists client_documents_path_uniq on public.client_documents (path);
create index if not exists client_documents_client_idx on public.client_documents (client_id, created_at desc);
create index if not exists client_documents_office_idx on public.client_documents (office_id);

-- O cliente da anotação/documento precisa ser do mesmo escritório da linha.
create or replace function public.client_child_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.client_child_same_office() from public, anon, authenticated;

drop trigger if exists client_notes_same_office on public.client_notes;
create trigger client_notes_same_office before insert or update of client_id, office_id on public.client_notes
  for each row execute function public.client_child_same_office();
drop trigger if exists client_documents_same_office on public.client_documents;
create trigger client_documents_same_office before insert or update of client_id, office_id on public.client_documents
  for each row execute function public.client_child_same_office();

-- created_at/created_by verdadeiros (mesma trava das outras tabelas, 20261207000001_seguranca)
drop trigger if exists keep_creation_columns on public.client_notes;
create trigger keep_creation_columns before insert or update on public.client_notes
  for each row execute function public.keep_creation_columns('by');
drop trigger if exists keep_creation_columns on public.client_documents;
create trigger keep_creation_columns before insert or update on public.client_documents
  for each row execute function public.keep_creation_columns('by');

alter table public.client_notes enable row level security;
alter table public.client_documents enable row level security;

drop policy if exists "client_notes: função permite ler" on public.client_notes;
drop policy if exists "client_notes: função permite anotar" on public.client_notes;
drop policy if exists "client_notes: autor ou sócio apaga" on public.client_notes;
create policy "client_notes: função permite ler" on public.client_notes for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_notes: função permite anotar" on public.client_notes for insert to authenticated
  with check (public.is_member(office_id) and public.has_perm(office_id, 'cliente.editar')
              and public.office_has_access(office_id) and created_by = auth.uid());
create policy "client_notes: autor ou sócio apaga" on public.client_notes for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'cliente.editar'))
              or public.has_perm(office_id, 'anotacao.remover_outros')));

-- Documentos: a sessão só lê e apaga a linha; quem grava é o servidor (service role), depois de conferir o arquivo.
drop policy if exists "client_documents: função permite ler" on public.client_documents;
drop policy if exists "client_documents: função permite apagar" on public.client_documents;
create policy "client_documents: função permite ler" on public.client_documents for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'cliente.ver')) or public.is_platform_admin());
create policy "client_documents: função permite apagar" on public.client_documents for delete to authenticated
  using (public.is_member(office_id)
         and ((created_by = auth.uid() and public.has_perm(office_id, 'documento.enviar'))
              or public.has_perm(office_id, 'documento.gerir_outros')));

revoke all on public.client_notes, public.client_documents from anon;
revoke all on public.client_notes, public.client_documents from authenticated;
grant select, insert, delete on public.client_notes to authenticated;
grant select, delete on public.client_documents to authenticated;
grant all on public.client_notes, public.client_documents to service_role;

-- Bucket privado (sem políticas em storage.objects: só o servidor lê e grava, com URL assinada)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clientes-documentos', 'clientes-documentos', false, 31457280,
        array['application/pdf','image/jpeg','image/png','image/heic',
              'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Total de bytes guardados pelo escritório (medidor "X de 5 GB"): documentos de clientes + documentos de processos
-- (process_documents, 20261210000500_1_paridade_processos, quando existir). Só membros do escritório.
create or replace function public.office_storage_bytes(p_office uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  v_total bigint := 0;
  v_proc bigint := 0;
begin
  if not (public.is_member(p_office) or public.is_platform_admin() or coalesce(auth.role(), '') = 'service_role') then
    return 0;
  end if;
  select coalesce(sum(d.size_bytes), 0) into v_total from public.client_documents d where d.office_id = p_office;
  if to_regclass('public.process_documents') is not null then
    execute 'select coalesce(sum(size_bytes), 0) from public.process_documents where office_id = $1' into v_proc using p_office;
  end if;
  return v_total + coalesce(v_proc, 0);
end $$;
revoke all on function public.office_storage_bytes(uuid) from public, anon;
grant execute on function public.office_storage_bytes(uuid) to authenticated, service_role;

-- ---------- 3. LGPD ----------
-- canais_bloqueados: {"whatsapp": {"em": "<iso>", "motivo": "...", "por": "<uid>"}, "email": {...}, "ligacao": {...}}
alter table public.clients add column if not exists canais_bloqueados jsonb not null default '{}'::jsonb;
alter table public.clients add column if not exists anonymized_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_canais_bloqueados_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_canais_bloqueados_check check (
      jsonb_typeof(canais_bloqueados) = 'object'
      and (canais_bloqueados - array['whatsapp','email','ligacao']) = '{}'::jsonb
      and pg_column_size(canais_bloqueados) <= 4000
    );
  end if;
end $$;

-- Anonimiza o titular: apaga os dados pessoais do cadastro, as anotações e os documentos.
-- Recusa enquanto houver processo ligado (os dados servem à defesa). Devolve os caminhos dos arquivos
-- para o servidor apagar do Storage.
create or replace function public.anonymize_client(p_office uuid, p_client uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_paths text[];
  v_procs int;
begin
  if not (public.is_member(p_office) and public.has_perm(p_office, 'cliente.anonimizar') and public.office_has_access(p_office)) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform 1 from public.clients c where c.id = p_client and c.office_id = p_office for update;
  if not found then
    raise exception 'cliente não encontrado' using errcode = 'P0002';
  end if;
  select count(*) into v_procs from public.processes p where p.office_id = p_office and p.client_id = p_client;
  if v_procs = 0 then
    select count(distinct pp.process_id) into v_procs from public.process_parties pp where pp.office_id = p_office and pp.client_id = p_client;
  end if;
  if v_procs > 0 then
    raise exception 'cliente com processo ligado' using errcode = 'P0001', hint = 'processo';
  end if;

  select coalesce(array_agg(d.path), '{}') into v_paths from public.client_documents d where d.client_id = p_client and d.office_id = p_office;
  delete from public.client_documents d where d.client_id = p_client and d.office_id = p_office;
  delete from public.client_notes n where n.client_id = p_client and n.office_id = p_office;
  delete from public.possible_publications pp where pp.client_id = p_client and pp.office_id = p_office and pp.status = 'pendente';

  update public.clients set
    name = 'Titular anonimizado', document = null, email = null, phone = null, notes = null, preferred_channel = null,
    tipo_pessoa = null, rg = null, estado_civil = null, profissao = null, nacionalidade = null, cep = null, logradouro = null,
    endereco_numero = null, complemento = null, bairro = null, cidade = null, uf = null, razao_social = null, nome_fantasia = null,
    representante_nome = null, representante_cpf = null, representante_cargo = null, vigiar_nome = false,
    canais_bloqueados = '{}'::jsonb, anonymized_at = now()
  where id = p_client and office_id = p_office;

  return jsonb_build_object('paths', to_jsonb(v_paths));
end $$;
revoke all on function public.anonymize_client(uuid, uuid) from public, anon;
grant execute on function public.anonymize_client(uuid, uuid) to authenticated, service_role;

-- ---------- 4. Juntar cadastros ----------
-- p_absorb é absorvido por p_keep: tudo o que aponta para p_absorb (processos, partes, lançamentos, contratos,
-- despesas, levantamentos, compromissos, tarefas, anotações, documentos, possíveis publicações e qualquer outra
-- chave estrangeira para clients) passa a apontar para p_keep; campos vazios de p_keep são completados
-- com os de p_absorb; por fim p_absorb é apagado. Linha que bateria numa restrição de unicidade é descartada
-- (é a mesma informação já presente em p_keep).
create or replace function public.merge_clients(p_office uuid, p_keep uuid, p_absorb uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k public.clients%rowtype;
  a public.clients%rowtype;
  fk record;
  r record;
  v_moved int := 0;
  v_dropped int := 0;
begin
  if not (public.is_member(p_office) and public.has_perm(p_office, 'cliente.juntar') and public.office_has_access(p_office)) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_keep is null or p_absorb is null or p_keep = p_absorb then
    raise exception 'escolha outro cadastro' using errcode = '22023';
  end if;
  -- trava os dois na mesma ordem (evita impasse com uma junção ao contrário ao mesmo tempo)
  perform 1 from public.clients c where c.id in (p_keep, p_absorb) and c.office_id = p_office order by c.id for update;
  select * into k from public.clients c where c.id = p_keep and c.office_id = p_office;
  if not found then raise exception 'cliente não encontrado' using errcode = 'P0002'; end if;
  select * into a from public.clients c where c.id = p_absorb and c.office_id = p_office;
  if not found then raise exception 'cliente não encontrado' using errcode = 'P0002'; end if;

  for fk in
    select con.conrelid::regclass as tbl, att.attname as col
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.clients'::regclass
       and array_length(con.conkey, 1) = 1 and con.conrelid <> 'public.clients'::regclass
  loop
    for r in execute format('select ctid as t from %s where %I = $1', fk.tbl, fk.col) using p_absorb loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', fk.tbl, fk.col) using p_keep, r.t;
        v_moved := v_moved + 1;
      exception when unique_violation then
        execute format('delete from %s where ctid = $1', fk.tbl) using r.t;
        v_dropped := v_dropped + 1;
      end;
    end loop;
  end loop;

  -- O documento é único no escritório: tira do absorvido antes de passar para o que fica.
  if k.document is null and a.document is not null then
    update public.clients set document = null where id = p_absorb;
  end if;

  update public.clients set
    document = coalesce(k.document, a.document),
    email = coalesce(k.email, a.email),
    phone = coalesce(k.phone, a.phone),
    preferred_channel = coalesce(k.preferred_channel, a.preferred_channel),
    notes = case when nullif(btrim(coalesce(a.notes, '')), '') is null then k.notes
                 when nullif(btrim(coalesce(k.notes, '')), '') is null then a.notes
                 else left(k.notes || E'\n\n' || a.notes, 2000) end,
    tipo_pessoa = coalesce(k.tipo_pessoa, a.tipo_pessoa),
    rg = coalesce(k.rg, a.rg),
    estado_civil = coalesce(k.estado_civil, a.estado_civil),
    profissao = coalesce(k.profissao, a.profissao),
    nacionalidade = coalesce(k.nacionalidade, a.nacionalidade),
    cep = coalesce(k.cep, a.cep),
    logradouro = coalesce(k.logradouro, a.logradouro),
    endereco_numero = coalesce(k.endereco_numero, a.endereco_numero),
    complemento = coalesce(k.complemento, a.complemento),
    bairro = coalesce(k.bairro, a.bairro),
    cidade = coalesce(k.cidade, a.cidade),
    uf = coalesce(k.uf, a.uf),
    razao_social = coalesce(k.razao_social, a.razao_social),
    nome_fantasia = coalesce(k.nome_fantasia, a.nome_fantasia),
    representante_nome = coalesce(k.representante_nome, a.representante_nome),
    representante_cpf = coalesce(k.representante_cpf, a.representante_cpf),
    representante_cargo = coalesce(k.representante_cargo, a.representante_cargo),
    vigiar_nome = coalesce(k.vigiar_nome, false) or coalesce(a.vigiar_nome, false),
    canais_bloqueados = coalesce(a.canais_bloqueados, '{}'::jsonb) || coalesce(k.canais_bloqueados, '{}'::jsonb)
  where id = p_keep and office_id = p_office;

  delete from public.clients where id = p_absorb and office_id = p_office;

  return jsonb_build_object('movidos', v_moved, 'descartados', v_dropped, 'nome_absorvido', a.name);
end $$;
revoke all on function public.merge_clients(uuid, uuid, uuid) from public, anon;
grant execute on function public.merge_clients(uuid, uuid, uuid) to authenticated, service_role;

-- PostgREST: recarrega o cache do esquema (tabelas, colunas e funções novas)
notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210000700_1_paridade_financeiro.sql
-- =====================================================================
-- =====================================================================
-- Financeiro (rodada de paridade):
--  1. Contrato de êxito: "Sobre o quê" (base do percentual, ex.: valor da condenação).
--  2. Despesas: categoria "Correspondente"; vencimento e data de pagamento (em branco = ainda não paga).
--  3. Levantamentos: comprovante anexado e estado "desfeito" (estorno com histórico, sem apagar).
--  4. Configurações: assinatura da mensagem de cobrança e régua de avisos (sem contato, repasse atrasado,
--     aviso só com contagens).
--  5. fin_resumo / fin_serie: saídas de despesas contam pela data de pagamento (despesa não paga não é saída).
-- Idempotente. O app funciona sem esta migração (cai no comportamento anterior onde dá).
-- =====================================================================

-- ---------- 1. Contrato de êxito: base do percentual ----------
alter table public.fin_contracts add column if not exists success_base text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_contracts_success_base_len' and conrelid = 'public.fin_contracts'::regclass) then
    alter table public.fin_contracts add constraint fin_contracts_success_base_len
      check (success_base is null or char_length(success_base) <= 120);
  end if;
end $$;
comment on column public.fin_contracts.success_base is 'Êxito: sobre o que incide o percentual (ex.: valor da condenação). Opcional.';

-- ---------- 2a. Despesas: categoria "correspondente" ----------
-- Mantém as chaves antigas (deslocamento, cartorio) válidas para os registros que já existem.
alter table public.fin_expenses drop constraint if exists fin_expenses_category_check;
alter table public.fin_expenses add constraint fin_expenses_category_check
  check (category in ('custas','pericia','diligencia','copias','correspondente','deslocamento','correios','cartorio','outro'));

-- ---------- 2b. Despesas: vencimento e pagamento ----------
-- paid_on em branco = ainda não paga. As despesas que já existiam foram lançadas como gastas: paid_on = spent_on
-- (só na primeira vez, quando a coluna é criada).
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'fin_expenses' and column_name = 'paid_on') then
    alter table public.fin_expenses add column paid_on date;
    update public.fin_expenses set paid_on = spent_on where paid_on is null;
  end if;
end $$;
alter table public.fin_expenses add column if not exists due_date date;
create index if not exists fin_expenses_nao_pagas_idx on public.fin_expenses (office_id) where paid_on is null;
create index if not exists fin_expenses_client_idx on public.fin_expenses (client_id) where client_id is not null;

-- Grant por coluna (ver 20261207000001_seguranca.sql): as colunas novas entram; receipt_* continuam só do servidor.
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_expenses'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_expenses from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_expenses to authenticated', v_cols, v_cols);
end $$;

-- ---------- 3a. Levantamentos: comprovante e "desfeito" ----------
alter table public.fin_levantamentos
  add column if not exists receipt_path text,
  add column if not exists receipt_name text,
  add column if not exists undone_at timestamptz,
  add column if not exists undone_by uuid references auth.users(id) on delete set null,
  add column if not exists undo_reason text;
comment on column public.fin_levantamentos.undone_at is
  'Levantamento desfeito (estornado): o honorário retido e as retenções de reembolso saem, o registro fica no histórico com transfer_status = desfeito.';

alter table public.fin_levantamentos drop constraint if exists fin_levantamentos_transfer_status_check;
alter table public.fin_levantamentos add constraint fin_levantamentos_transfer_status_check
  check (transfer_status in ('a_repassar','repassado','desfeito'));
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_levantamentos_undo_reason_len' and conrelid = 'public.fin_levantamentos'::regclass) then
    alter table public.fin_levantamentos add constraint fin_levantamentos_undo_reason_len
      check (undo_reason is null or char_length(undo_reason) <= 300);
  end if;
end $$;
create index if not exists fin_levantamentos_desfeito_lev_idx on public.fin_levantamentos (office_id) where transfer_status = 'desfeito';

-- Comprovante: caminho `${office_id}/levantamentos/${id}/${timestamp}.${ext}` gerado e gravado só pelo servidor.
create or replace function public.fin_levantamentos_receipt_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then return new; end if;
  if new.receipt_path is not null
     and (tg_op = 'INSERT' or new.receipt_path is distinct from old.receipt_path
          or new.office_id is distinct from old.office_id or new.id is distinct from old.id)
     and new.receipt_path !~ ('^' || new.office_id::text || '/levantamentos/' || new.id::text || '/[0-9]{10,16}\.(pdf|jpg|png|webp|heic)$') then
    raise exception 'Comprovante inválido para este levantamento.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fin_levantamentos_receipt_guard() from public, anon, authenticated;
drop trigger if exists fin_levantamentos_receipt_guard on public.fin_levantamentos;
create trigger fin_levantamentos_receipt_guard before insert or update on public.fin_levantamentos
  for each row execute function public.fin_levantamentos_receipt_guard();

do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'fin_levantamentos'
     and column_name not in ('receipt_path', 'receipt_name') and is_generated = 'NEVER';
  execute 'revoke insert, update on public.fin_levantamentos from authenticated';
  execute format('grant insert (%s), update (%s) on public.fin_levantamentos to authenticated', v_cols, v_cols);
end $$;

-- ---------- 4. Configurações: assinatura da mensagem e régua de avisos ----------
alter table public.fin_settings
  add column if not exists charge_signature text,
  add column if not exists remind_after_no_contact boolean not null default true,
  add column if not exists remind_transfer_days smallint not null default 5,
  add column if not exists remind_counts_only boolean not null default true;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_charge_signature_len' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_charge_signature_len
      check (charge_signature is null or char_length(charge_signature) <= 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fin_settings_remind_transfer_days_range' and conrelid = 'public.fin_settings'::regclass) then
    alter table public.fin_settings add constraint fin_settings_remind_transfer_days_range
      check (remind_transfer_days between 0 and 60);
  end if;
end $$;
comment on column public.fin_settings.remind_after_no_contact is 'Atrasos de 2 dias ou mais só entram no aviso se não houver contato registrado depois do vencimento.';
comment on column public.fin_settings.remind_transfer_days is 'Avisar repasse ao cliente pendente há mais de N dias (0 = não avisar).';
comment on column public.fin_settings.remind_counts_only is 'Aviso diário só com contagens (sem nomes de clientes nem valores).';

-- ---------- 5. Resumo e série: despesa conta como saída quando é paga ----------
create or replace function public.fin_resumo(p_office uuid, p_hoje date, p_ini date, p_fim date)
returns json language sql stable security invoker set search_path = '' as $$
  select json_build_object(
    'a_receber', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita'),
    'a_receber_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0),
    'vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date < p_hoje),
    'vencido_qtd', (select count(*) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and open_cents > 0 and due_date < p_hoje),
    'a_pagar', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa'),
    'a_pagar_vencido', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'despesa' and due_date < p_hoje),
    'previsto_mes', (select coalesce(sum(amount_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and canceled_at is null and due_date between p_ini and p_fim),
    'aberto_mes', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and due_date between p_ini and p_fim),
    'recebido_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'receita' and p.paid_on between p_ini and p_fim),
    'pago_mes', (select coalesce(sum(p.amount_cents), 0) from public.fin_payments p
                   join public.financial_entries e on e.id = p.entry_id
                   where p.office_id = p_office and e.kind = 'despesa' and p.paid_on between p_ini and p_fim),
    'despesas_processo_mes', (select coalesce(sum(amount_cents), 0) from public.fin_expenses
                   where office_id = p_office and paid_by = 'escritorio' and paid_on between p_ini and p_fim),
    'despesas_nao_pagas', (select coalesce(sum(amount_cents), 0) from public.fin_expenses
                   where office_id = p_office and paid_by <> 'cliente' and paid_on is null),
    'despesas_nao_pagas_qtd', (select count(*) from public.fin_expenses
                   where office_id = p_office and paid_by <> 'cliente' and paid_on is null),
    'dinheiro_clientes', (select coalesce(sum(client_cents), 0) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar'),
    'repasses_pendentes', (select count(*) from public.fin_levantamentos
                   where office_id = p_office and transfer_status = 'a_repassar' and client_cents > 0),
    'reembolsos_abertos', (select coalesce(sum(open_cents), 0) from public.financial_entries
                   where office_id = p_office and kind = 'receita' and tipo = 'reembolso')
  );
$$;

create or replace function public.fin_serie(p_office uuid, p_ini date, p_fim date)
returns table (mes text, entradas bigint, saidas bigint)
language sql stable security invoker set search_path = '' as $$
  with mov as (
    select p.paid_on as dia,
           case when e.kind = 'receita' then p.amount_cents else 0 end as ent,
           case when e.kind = 'despesa' then p.amount_cents else 0 end as sai
      from public.fin_payments p
      join public.financial_entries e on e.id = p.entry_id
     where p.office_id = p_office and p.paid_on between p_ini and p_fim
    union all
    select x.paid_on, 0, x.amount_cents
      from public.fin_expenses x
     where x.office_id = p_office and x.paid_by = 'escritorio' and x.paid_on between p_ini and p_fim
  )
  select to_char(dia, 'YYYY-MM') as mes, sum(ent)::bigint as entradas, sum(sai)::bigint as saidas
    from mov group by 1 order by 1;
$$;

revoke all on function public.fin_resumo(uuid, date, date, date) from public, anon;
revoke all on function public.fin_serie(uuid, date, date) from public, anon;
grant execute on function public.fin_resumo(uuid, date, date, date) to authenticated, service_role;
grant execute on function public.fin_serie(uuid, date, date) to authenticated, service_role;

-- =====================================================================
-- 20261210000800_1_paridade_escritorio.sql
-- =====================================================================
-- =====================================================================
-- Paridade do Escritório (equipe, funções, acessos, começar do zero)
--  1. perm_preset(): espelho da nova matriz de src/lib/permissions.ts (FUNCOES_PADRAO), com as
--     permissões finas por ação (processo.cliente, documento.enviar, pub.decidir, board.conferir,
--     fin.despesas, importacao.desfazer, equipe.email...).
--  2. Funções gravadas pelo escritório (office_roles.perms): ganham as permissões novas derivadas das
--     que já tinham, para ninguém perder o que já fazia.
--  3. office_members.can_finance recalculado pela nova matriz (exceção > função gravada > padrão).
--  4. fin_expenses: quem tem só "fin.despesas" lança e vê as próprias despesas.
--  5. reset_office_areas(): novas áreas "documentos" e "importacoes"; apagar publicações sem apagar
--     prazos só desfaz o vínculo.
-- Idempotente: pode rodar mais de uma vez. Nenhuma tabela nova.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Matriz padrão das funções (mudou a lista no TypeScript? atualize aqui também)
-- ---------------------------------------------------------------------
create or replace function public.perm_preset(p_key text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select case p_key
    when 'socio' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir','prazo.passar',
      'processo.criar','processo.editar','processo.excluir','processo.cliente','processo.responsavel_cadastro','processo.responsavel',
      'documento.enviar','documento.gerir_outros','peca.selar',
      'cliente.ver','cliente.editar','cliente.excluir','cliente.consentimento','cliente.juntar','cliente.exportar','cliente.anonimizar',
      'anotacao.remover_outros','cliente.whatsapp',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.configurar','board.modelos',
      'fin.ver','fin.lancar','fin.baixar','fin.excluir','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','equipe.convidar','equipe.gerenciar','funcoes.editar','equipe.acompanhar','equipe.email',
      'oab.gerenciar','captura.buscar','captura.todas','ia.configurar','preferencias.editar',
      'plano.ver','plano.gerenciar','auditoria.ver','dados.exportar','dados.importar','importacao.desfazer']
    when 'advogado' then array[
      'pub.ver','pub.triar','pub.decidir',
      'prazo.lancar','prazo.confirmar','prazo.ajustar','prazo.baixar','prazo.descartar','prazo.responsavel','prazo.reabrir',
      'processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','cliente.consentimento','cliente.whatsapp',
      'documento.enviar','peca.selar',
      'agenda.editar','tarefa.editar','tarefa.excluir','tarefa.outros',
      'board.conferir','board.protocolar_direto','board.modelos',
      'fin.despesas','equipe.ver','captura.buscar','dados.importar']
    when 'estagiario' then array[
      'pub.ver','pub.triar','prazo.lancar','prazo.baixar','processo.criar','processo.editar',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'secretaria' then array[
      'pub.ver','prazo.lancar','processo.criar','processo.editar','processo.cliente','processo.responsavel_cadastro',
      'cliente.ver','cliente.editar','documento.enviar','agenda.editar','tarefa.editar',
      'fin.despesas','equipe.ver','captura.buscar']
    when 'financeiro' then array[
      'pub.ver','cliente.ver','cliente.editar','documento.enviar',
      'fin.ver','fin.lancar','fin.baixar','fin.despesas','fin.contratos','fin.exportar','fin.configurar',
      'equipe.ver','captura.buscar']
    else null
  end;
$$;

revoke all on function public.perm_preset(text) from public, anon;
grant execute on function public.perm_preset(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Funções gravadas: acrescenta as permissões finas derivadas das antigas (só soma, nunca tira)
-- ---------------------------------------------------------------------
create or replace function public._paridade_perms_derivadas(p text[])
returns text[] language sql immutable set search_path = '' as $$
  select array(select distinct x from unnest(
    p
    || case when p @> array['processo.editar','cliente.editar'] then array['processo.cliente'] else '{}'::text[] end
    || case when p @> array['processo.criar','cliente.editar'] then array['processo.responsavel_cadastro'] else '{}'::text[] end
    || case when p && array['processo.editar','cliente.editar'] then array['documento.enviar'] else '{}'::text[] end
    || case when 'prazo.confirmar' = any(p) then array['pub.decidir','prazo.responsavel','prazo.reabrir','peca.selar',
                                                     'board.conferir','board.protocolar_direto','cliente.whatsapp','cliente.consentimento']
            else '{}'::text[] end
    || case when 'cliente.excluir' = any(p) then array['cliente.juntar','cliente.anonimizar','anotacao.remover_outros'] else '{}'::text[] end
    || case when p @> array['cliente.excluir','dados.exportar'] then array['cliente.exportar'] else '{}'::text[] end
    || case when 'processo.excluir' = any(p) then array['documento.gerir_outros'] else '{}'::text[] end
    || case when 'tarefa.excluir' = any(p) then array['tarefa.outros','board.modelos'] else '{}'::text[] end
    || case when 'preferencias.editar' = any(p) then array['board.configurar'] else '{}'::text[] end
    || case when 'oab.gerenciar' = any(p) then array['captura.todas'] else '{}'::text[] end
    || case when 'dados.importar' = any(p) then array['importacao.desfazer'] else '{}'::text[] end
    || case when 'equipe.convidar' = any(p) then array['equipe.email'] else '{}'::text[] end
    || case when p && array['fin.ver','fin.lancar'] then array['fin.despesas'] else '{}'::text[] end
    || case when 'fin.lancar' = any(p) then array['fin.contratos'] else '{}'::text[] end
    || case when 'fin.ver' = any(p) then array['fin.exportar'] else '{}'::text[] end
    || case when 'fin.excluir' = any(p) then array['fin.configurar'] else '{}'::text[] end
  ) as x order by x);
$$;

do $$
begin
  if to_regclass('public.office_roles') is not null then
    update public.office_roles r
       set perms = public._paridade_perms_derivadas(r.perms), updated_at = now()
     where not (r.perms @> public._paridade_perms_derivadas(r.perms));
  end if;
end $$;

drop function if exists public._paridade_perms_derivadas(text[]);

-- ---------------------------------------------------------------------
-- 3. can_finance pela nova matriz (titular e sócios continuam liberados pela própria can_finance())
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'office_members' and column_name = 'can_finance')
     and to_regclass('public.office_roles') is not null
     and to_regclass('public.member_permissions') is not null then
    -- protect_member_finance() desfaz a mudança de can_finance fora de service_role/sócio (a migração roda sem JWT):
    -- desliga o gatilho só durante este UPDATE (na mesma transação; se algo falhar, volta tudo).
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members disable trigger office_members_protect_finance;
    end if;
    update public.office_members m
       set can_finance = coalesce(
             (select mp.allowed from public.member_permissions mp
               where mp.office_id = m.office_id and mp.user_id = m.user_id and mp.perm = 'fin.ver'),
             'fin.ver' = any(coalesce(
               (select r.perms from public.office_roles r
                 where r.office_id = m.office_id and r.key = coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset(coalesce(nullif(m.function_key, ''), 'advogado')),
               public.perm_preset('advogado'))))
     where m.role = 'member';
    if exists (select 1 from pg_trigger where tgname = 'office_members_protect_finance' and tgrelid = 'public.office_members'::regclass) then
      alter table public.office_members enable trigger office_members_protect_finance;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Despesas: "fin.despesas" lança e vê as próprias despesas, sem abrir o resto do financeiro
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.fin_expenses') is null then return; end if;

  -- restritivas (somam com AND): passam a aceitar quem só lança despesas, limitado ao que a pessoa gravou
  drop policy if exists "fin_expenses: função permite ler" on public.fin_expenses;
  create policy "fin_expenses: função permite ler" on public.fin_expenses as restrictive for select to authenticated
    using (public.has_perm(office_id, 'fin.ver') or public.is_platform_admin()
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite lançar" on public.fin_expenses;
  create policy "fin_expenses: função permite lançar" on public.fin_expenses as restrictive for insert to authenticated
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  drop policy if exists "fin_expenses: função permite editar" on public.fin_expenses;
  create policy "fin_expenses: função permite editar" on public.fin_expenses as restrictive for update to authenticated
    using (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
           or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()))
    with check (public.has_perm(office_id, 'fin.lancar') or public.has_perm(office_id, 'fin.baixar')
                or (public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid()));

  -- permissivas: membros sem acesso ao financeiro (can_finance) mas com "fin.despesas"
  drop policy if exists "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas lê as suas" on public.fin_expenses for select to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas insere" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas insere" on public.fin_expenses for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());

  drop policy if exists "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses;
  create policy "fin_expenses: quem lança despesas edita as suas" on public.fin_expenses for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas') and created_by = auth.uid())
    with check (public.is_member(office_id) and public.has_perm(office_id, 'fin.despesas')
                and public.office_has_access(office_id) and created_by = auth.uid());
end $$;

-- ---------------------------------------------------------------------
-- 5. Começar do zero: documentos, histórico de importações e publicações sem levar os prazos
-- ---------------------------------------------------------------------
create or replace function public.reset_office_areas(p_office uuid, p_areas text[], p_refetch boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  n int;
  m int;
  t text;
begin
  if not exists (
    select 1 from public.office_members om
     where om.office_id = p_office and om.user_id = auth.uid() and om.role = 'owner'
  ) or not public.is_active_user() then
    raise exception 'Só o titular pode apagar dados do escritório.' using errcode = '42501';
  end if;

  if 'financeiro' = any(p_areas) then
    delete from public.financial_entries where office_id = p_office;
    get diagnostics n = row_count;
    foreach t in array array['fin_levantamentos', 'fin_expenses', 'fin_contracts'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('financeiro', n);
  end if;
  if 'tarefas' = any(p_areas) then
    delete from public.tasks where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('tarefas', n);
  end if;
  if 'agenda' = any(p_areas) then
    delete from public.events where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('agenda', n);
  end if;
  if 'prazos' = any(p_areas) then
    delete from public.deadlines where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('prazos', n);
  end if;
  if 'publicacoes' = any(p_areas) then
    -- prazos que ficam perdem só o vínculo com a publicação apagada
    if not ('prazos' = any(p_areas)) and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deadlines' and column_name = 'publication_id') then
      execute 'update public.deadlines set publication_id = null where office_id = $1 and publication_id is not null' using p_office;
    end if;
    delete from public.publications where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('publicacoes', n);
    if p_refetch then
      update public.oabs set first_backfill_done = false, synced_until = null where office_id = p_office;
      if exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'oabs' and column_name = 'djen_stuck_day') then
        execute 'update public.oabs set djen_stuck_day = null, djen_stuck_runs = 0, djen_stuck_page = null,
                        djen_dias_pulados = ''{}''::date[] where office_id = $1' using p_office;
      end if;
    end if;
  end if;
  if 'documentos' = any(p_areas) then
    -- só as linhas: os arquivos no Storage são removidos pelo servidor (resetOfficeAreas) antes desta chamada
    n := 0;
    foreach t in array array['process_documents', 'client_documents'] loop
      if to_regclass('public.' || t) is not null then
        execute format('delete from public.%I where office_id = $1', t) using p_office;
        get diagnostics m = row_count; n := n + m;
      end if;
    end loop;
    v := v || jsonb_build_object('documentos', n);
  end if;
  if 'processos' = any(p_areas) then
    delete from public.processes where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('processos', n);
  end if;
  if 'clientes' = any(p_areas) then
    delete from public.clients where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('clientes', n);
  end if;
  if 'importacoes' = any(p_areas) and to_regclass('public.import_batches') is not null then
    -- processos e clientes importados ficam (import_batch_id vira null)
    delete from public.import_batches where office_id = p_office;
    get diagnostics n = row_count; v := v || jsonb_build_object('importacoes', n);
  end if;

  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  values (p_office, auth.uid(), 'office.reset', 'office', p_office::text, jsonb_build_object('areas', p_areas, 'apagados', v));
  return v;
end $$;

revoke all on function public.reset_office_areas(uuid, text[], boolean) from public, anon;
grant execute on function public.reset_office_areas(uuid, text[], boolean) to authenticated, service_role;

-- =====================================================================
-- 20261210000900_1_paridade_ajuda.sql
-- =====================================================================
-- =====================================================================
-- Paridade: Ajuda e Avisos
--  1) support_tickets.category: as 5 opções novas do "Sobre o quê"
--     (publicacoes, processos, agenda, cobranca, outro; padrão 'outro').
--     As antigas (duvida, prazo, captura, sugestao, erro) continuam aceitas: há chamados gravados com elas.
--  2) event_reminders.kind ganha 'vespera' (compromisso de dia inteiro avisado na véspera, às 18h).
--  3) task_reminders: idempotência do aviso da manhã de tarefas que vencem hoje, amanhã ou já venceram.
--     Tabela de controle: RLS ligado e SEM políticas => só a service role acessa
--     (mesmo padrão de deadline_reminders e event_reminders).
--  Preferências novas ficam em profiles.prefs (sem coluna nova):
--     notify_support               boolean (padrão true)  push quando o suporte responde
--     lembrete_dia_inteiro_modo    text    (padrão 'dia_8h') dia_8h | dia_resumo | vespera_18h | vespera_e_dia | nao
--     lembrete_agenda_min          agora aceita 10 (10, 15, 30, 60, 120, 1440; padrão 30)
-- Idempotente: pode rodar de novo.
-- =====================================================================

-- 1) Categorias do suporte
do $$
declare
  c record;
begin
  -- Remove o CHECK antigo da coluna category (nome gerado pelo Postgres), qualquer que seja o nome.
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
     where con.conrelid = 'public.support_tickets'::regclass
       and con.contype = 'c'
       and att.attname = 'category'
       and con.conname <> 'support_tickets_category_check_v2'
  loop
    execute format('alter table public.support_tickets drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_category_check_v2' and conrelid = 'public.support_tickets'::regclass) then
    alter table public.support_tickets add constraint support_tickets_category_check_v2
      check (category in ('publicacoes','processos','agenda','cobranca','outro','duvida','prazo','captura','sugestao','erro'));
  end if;
end $$;
alter table public.support_tickets alter column category set default 'outro';

-- 2) Aviso de compromisso de dia inteiro na véspera
do $$
declare
  c record;
begin
  if to_regclass('public.event_reminders') is null then
    return; -- migração 20261208000200_1 ainda não rodou: o cron segue sem avisos de compromisso
  end if;
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
     where con.conrelid = 'public.event_reminders'::regclass
       and con.contype = 'c'
       and att.attname = 'kind'
       and con.conname <> 'event_reminders_kind_check_v2'
  loop
    execute format('alter table public.event_reminders drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'event_reminders_kind_check_v2' and conrelid = 'public.event_reminders'::regclass) then
    alter table public.event_reminders add constraint event_reminders_kind_check_v2
      check (kind in ('antes', 'dia_inteiro', 'vespera'));
  end if;
end $$;

-- 3) Aviso da manhã das tarefas que vencem
create table if not exists public.task_reminders (
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('hoje', 'amanha', 'vencida')),
  sent_on date not null,
  created_at timestamptz not null default now(),
  primary key (task_id, user_id, kind, sent_on)
);
create index if not exists task_reminders_sent_on_idx on public.task_reminders (sent_on);

alter table public.task_reminders enable row level security;
revoke all on public.task_reminders from anon, authenticated;
grant all on public.task_reminders to service_role;

comment on table public.task_reminders is
  'Avisos da manhã de tarefas que vencem (hoje, amanhã, vencida) já enviados pelo cron de lembretes. Só a service role acessa.';

-- Apoio à consulta do cron (tarefas abertas com vencimento)
create index if not exists tasks_due_open_idx on public.tasks (due_date)
  where due_date is not null and col <> 'feito';

-- Limpeza junto com a dos compromissos (registros antigos não servem mais para a idempotência)
create or replace function public.task_reminders_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.task_reminders where created_at < now() - interval '60 days';
$$;
revoke all on function public.task_reminders_cleanup() from public, anon, authenticated;
grant execute on function public.task_reminders_cleanup() to service_role;

-- =====================================================================
-- 20261210001000_1_paridade_integracao.sql
-- =====================================================================
-- =====================================================================
-- Paridade: integração das permissões finas (20261210000800_1_paridade_escritorio)
-- As telas e ações passam a aceitar, além de sócios, quem tem a permissão na função:
--  1. board.configurar  -> board_settings (configurar o quadro)
--  2. board.modelos     -> task_labels (editar/aposentar etiquetas) e checklist_templates (modelos)
--  3. fin.configurar    -> fin_settings (Pix, recibo, mensagem e avisos de cobrança)
-- Só soma políticas permissivas (as de sócio continuam). As restritivas existentes
-- (acesso do escritório, usuário ativo) seguem valendo. Idempotente. Nenhuma tabela nova.
-- =====================================================================

-- ---------- 1. Configuração do quadro ----------
do $$
begin
  if to_regclass('public.board_settings') is null then return; end if;
  drop policy if exists "board_settings: função permite configurar (insert)" on public.board_settings;
  create policy "board_settings: função permite configurar (insert)" on public.board_settings for insert to authenticated
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar') and public.office_has_access(office_id));
  drop policy if exists "board_settings: função permite configurar (update)" on public.board_settings;
  create policy "board_settings: função permite configurar (update)" on public.board_settings for update to authenticated
    using (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'))
    with check (public.is_member(office_id) and public.has_perm(office_id, 'board.configurar'));
end $$;

-- ---------- 2. Etiquetas e modelos de checklist ----------
do $$
begin
  if to_regclass('public.task_labels') is not null then
    drop policy if exists "task_labels: função permite editar" on public.task_labels;
    create policy "task_labels: função permite editar" on public.task_labels for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;

  if to_regclass('public.checklist_templates') is not null then
    drop policy if exists "checklist_templates: função permite criar" on public.checklist_templates;
    create policy "checklist_templates: função permite criar" on public.checklist_templates for insert to authenticated
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos') and public.office_has_access(office_id));
    drop policy if exists "checklist_templates: função permite editar" on public.checklist_templates;
    create policy "checklist_templates: função permite editar" on public.checklist_templates for update to authenticated
      using (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'))
      with check (public.is_member(office_id) and public.has_perm(office_id, 'board.modelos'));
  end if;
end $$;

-- ---------- 3. Configurações do financeiro ----------
-- Precisa também do acesso ao financeiro (can_finance), como na leitura.
do $$
begin
  if to_regclass('public.fin_settings') is null then return; end if;
  drop policy if exists "fin_settings: função permite configurar (insert)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (insert)" on public.fin_settings for insert to authenticated
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar')
                and public.office_has_access(office_id));
  drop policy if exists "fin_settings: função permite configurar (update)" on public.fin_settings;
  create policy "fin_settings: função permite configurar (update)" on public.fin_settings for update to authenticated
    using (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'))
    with check (public.is_member(office_id) and public.can_finance(office_id) and public.has_perm(office_id, 'fin.configurar'));
end $$;

notify pgrst, 'reload schema';

-- =====================================================================
-- 20261210001100_1_revisao_board.sql
-- =====================================================================
-- =====================================================================
-- Revisão do Board: permissões finas de conferência valendo também no banco.
--  - assinar a conferência (conferido_por) exige "board.conferir" (sócio/titular sempre podem);
--  - "board.protocolar_direto" estende a exceção dos sócios: com "Sócios dispensam conferência"
--    ligado, quem tem a permissão cumpre o prazo sem conferência de outra pessoa.
-- Corpo completo de public.deadlines_regras (última definição: 20261206000005_board.sql) com as duas
-- mudanças acima. Idempotente: create or replace + drop/create do gatilho.
-- Depende de public.has_perm (20261207000001_seguranca.sql).
-- =====================================================================

create or replace function public.deadlines_regras()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cfg jsonb;
  v_exigir boolean;
  v_dispensa boolean;
  v_socio boolean;
  v_membros int;
  v_user uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role' or v_user is null;
begin
  -- assinatura da conferência
  if not v_service then
    if new.conferido_por is distinct from old.conferido_por and new.conferido_por is not null then
      -- só se confere um prazo que está (ou estava) na coluna de conferência
      if old.etapa is distinct from 'conferir' and new.etapa is distinct from 'conferir' then
        raise exception 'Só dá para conferir um prazo que está na conferência.' using errcode = 'P0001';
      end if;
      -- função da pessoa (Escritório › Funções): sócio e titular passam pelo has_perm
      if not public.has_perm(new.office_id, 'board.conferir') then
        raise exception 'Sua função não permite conferir prazos.' using errcode = 'P0001';
      end if;
      new.conferido_por := v_user;
      new.conferido_em := now();
    end if;
    if new.enviado_conferencia_por is distinct from old.enviado_conferencia_por then
      if new.enviado_conferencia_por is not null then
        new.enviado_conferencia_por := v_user;
      elsif new.etapa not in ('a_fazer','fazendo') then
        -- quem enviou para conferência não some sem o prazo voltar para o começo
        new.enviado_conferencia_por := old.enviado_conferencia_por;
      end if;
    end if;
  end if;
  if new.conferido_por is null then new.conferido_em := null; end if;

  -- status e etapa juntos
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' then
    new.etapa := 'concluido';
    new.done_at := coalesce(new.done_at, now());
  elsif old.status = 'cumprido' and new.status is distinct from 'cumprido' then
    if new.etapa = 'concluido' then new.etapa := 'fazendo'; end if;
    new.done_at := null;
  elsif new.etapa = 'concluido' and new.status = 'confirmado' then
    new.status := 'cumprido';
    new.done_at := coalesce(new.done_at, now());
  end if;

  -- voltar para o começo invalida a conferência
  if new.etapa in ('a_fazer','fazendo') and old.etapa is distinct from new.etapa then
    new.conferido_por := null;
    new.conferido_em := null;
    new.enviado_conferencia_por := null;
  end if;

  if new.etapa is distinct from old.etapa then
    new.etapa_desde := now();
  end if;

  -- regra de conferência ao cumprir
  if new.status = 'cumprido' and old.status is distinct from 'cumprido' and not v_service then
    select config into v_cfg from public.board_settings where office_id = new.office_id;
    v_exigir := coalesce((v_cfg->>'exigirConferencia')::boolean, true);
    v_dispensa := coalesce((v_cfg->>'sociosDispensam')::boolean, true);
    v_socio := exists (select 1 from public.office_members m where m.office_id = new.office_id and m.user_id = v_user and m.role in ('owner','admin'));
    select count(*) into v_membros from public.office_members m where m.office_id = new.office_id;
    if not v_exigir then
      if not v_socio then
        raise exception 'Só sócios marcam prazo como cumprido.' using errcode = 'P0001';
      end if;
    elsif not ((v_dispensa and (v_socio or public.has_perm(new.office_id, 'board.protocolar_direto')))
               or v_membros <= 1
               or (new.conferido_por is not null
                   and new.conferido_por is distinct from new.enviado_conferencia_por
                   and new.conferido_por is distinct from new.assigned_to)) then
      raise exception 'Prazo sem conferência por outra pessoa.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.deadlines_regras() from public, anon;
drop trigger if exists deadlines_regras on public.deadlines;
create trigger deadlines_regras before update on public.deadlines
  for each row execute function public.deadlines_regras();
