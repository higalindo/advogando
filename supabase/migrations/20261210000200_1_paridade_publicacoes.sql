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
