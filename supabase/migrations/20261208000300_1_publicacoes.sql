-- =====================================================================
-- Publicações (2026-12-08)
--  1. Categorias finas: sentença, decisão, despacho, acórdão, citação e edital, além das 5 de antes
--     (prazo, leia_decida, pauta, so_ciencia, outros). O sync continua gravando só as 5; o gatilho
--     refina a categoria a partir de ai_json.categoria_fina (leitura da IA) ou do tipo de documento do DJEN.
--  2. Contadores da caixa com filtro de vara/órgão (pub_contagens) e lista de órgãos (pub_orgaos).
--  3. Segunda conferência do prazo no tribunal, por outra pessoa (deadlines.segunda_conferencia_por/_em).
-- Idempotente. As tabelas já têm RLS por escritório (is_member / has_perm); nenhuma tabela nova.
-- As funções de leitura são SECURITY INVOKER (respeitam o RLS) e ainda conferem is_member.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Categorias finas
-- ---------------------------------------------------------------------
alter table public.publications add column if not exists categoria text;

alter table public.publications drop constraint if exists publications_categoria_check;
alter table public.publications add constraint publications_categoria_check
  check (categoria is null or categoria in (
    'prazo','sentenca','decisao','despacho','acordao','citacao','pauta','leia_decida','so_ciencia','edital','outros'
  ));

comment on column public.publications.categoria is
  'prazo (intimação com prazo) | sentenca | decisao | despacho | acordao | citacao | pauta | leia_decida | so_ciencia | edital | outros. '
  'Pré-classificador do sync ou leitura da IA (refinada por ai_json.categoria_fina); o usuário pode mudar.';

-- Tipo do ato pelo tipo de comunicação/documento do DJEN (espelho de categoriaPeloTipo em src/lib/prazos.ts).
create or replace function public.pub_categoria_pelo_tipo(tc text, td text)
returns text language sql immutable parallel safe set search_path = '' as $$
  with n as (
    select lower(translate(coalesce(tc, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as c,
           lower(translate(coalesce(td, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) as d
  )
  select case
    when n.c ~ '\mcitac' or n.d ~ '\mcitac' then 'citacao'
    when n.c ~ '\medita' or n.d ~ '\medita' then 'edital'
    when n.d ~ '\macordao\M' then 'acordao'
    when n.d ~ '\msentenca\M' then 'sentenca'
    when n.d ~ '\mdecisao\M' then 'decisao'
    when n.d ~ '\mdespacho\M' then 'despacho'
    else null
  end
  from n;
$$;
revoke all on function public.pub_categoria_pelo_tipo(text, text) from public, anon;
grant execute on function public.pub_categoria_pelo_tipo(text, text) to authenticated, service_role;

-- Refina a categoria básica com o tipo do ato (espelho de refinarCategoria em src/lib/prazos.ts).
-- "prazo" vira sentença, decisão, acórdão, citação ou edital; "leia_decida" vira qualquer ato; o resto fica.
create or replace function public.pub_categoria_refinar(atual text, fina text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when atual = 'prazo' and fina in ('sentenca','decisao','acordao','citacao','edital') then fina
    when atual = 'leia_decida' and fina in ('sentenca','decisao','despacho','acordao','citacao','edital') then fina
    else atual
  end;
$$;
revoke all on function public.pub_categoria_refinar(text, text) from public, anon;
grant execute on function public.pub_categoria_refinar(text, text) to authenticated, service_role;

-- Categoria a partir da leitura da IA (ai_json), agora com a categoria fina.
create or replace function public.pub_categoria_from_ai(j jsonb)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when j is null or jsonb_typeof(j) <> 'object' then null
    else public.pub_categoria_refinar(
      case
        when j->>'categoria' in ('leia_decida','prazo','so_ciencia','pauta','outros') then j->>'categoria'
        when j->>'exige_providencia' = 'false' then 'so_ciencia'
        when coalesce(j->>'prazo_dias', '') ~ '^[0-9]+$' then 'prazo'
        else 'leia_decida'
      end,
      coalesce(j->>'categoria_fina', case when j->>'categoria' in ('sentenca','decisao','despacho','acordao','citacao','edital') then j->>'categoria' end))
  end;
$$;
revoke all on function public.pub_categoria_from_ai(jsonb) from public, anon;
grant execute on function public.pub_categoria_from_ai(jsonb) to authenticated, service_role;

-- Ao gravar a leitura (ai_json): sem categoria, deduz; com categoria básica, refina pelo tipo do ato.
-- Só quando ai_json muda: a escolha manual do usuário (update só de categoria) nunca é trocada.
create or replace function public.pub_set_categoria()
returns trigger language plpgsql set search_path = '' as $$
declare
  fina text;
begin
  if new.categoria is null and new.ai_json is not null then
    new.categoria := public.pub_categoria_from_ai(new.ai_json);
  end if;
  if new.categoria in ('prazo','leia_decida')
     and (tg_op = 'INSERT' or new.ai_json is distinct from old.ai_json) then
    fina := case when jsonb_typeof(new.ai_json) = 'object' then new.ai_json->>'categoria_fina' end;
    if fina is null or fina not in ('sentenca','decisao','despacho','acordao','citacao','edital') then
      fina := coalesce(public.pub_categoria_pelo_tipo(new.tipo_comunicacao, new.tipo_documento),
                       case when new.meio = 'E' then 'edital' end);
    end if;
    new.categoria := public.pub_categoria_refinar(new.categoria, fina);
  end if;
  return new;
end $$;
revoke all on function public.pub_set_categoria() from public, anon;

drop trigger if exists publications_set_categoria on public.publications;
create trigger publications_set_categoria
  before insert or update of ai_json on public.publications
  for each row execute function public.pub_set_categoria();

-- Refina as já classificadas (uma vez; rodar de novo não muda nada)
update public.publications p
   set categoria = public.pub_categoria_refinar(p.categoria, coalesce(
         case when jsonb_typeof(p.ai_json) = 'object' then p.ai_json->>'categoria_fina' end,
         public.pub_categoria_pelo_tipo(p.tipo_comunicacao, p.tipo_documento),
         case when p.meio = 'E' then 'edital' end))
 where p.categoria in ('prazo','leia_decida')
   and public.pub_categoria_refinar(p.categoria, coalesce(
         case when jsonb_typeof(p.ai_json) = 'object' then p.ai_json->>'categoria_fina' end,
         public.pub_categoria_pelo_tipo(p.tipo_comunicacao, p.tipo_documento),
         case when p.meio = 'E' then 'edital' end)) <> p.categoria;

-- ---------------------------------------------------------------------
-- 2. Contadores com filtro de vara/órgão e lista de órgãos da caixa
-- ---------------------------------------------------------------------
create index if not exists publications_office_orgao_idx on public.publications (office_id, orgao);

-- Mesmas abas de pub_counts (20261206000003) + filtro por órgão (id_orgao do DJEN ou nome).
-- "decidir" inclui os atos refinados (sentença, decisão, despacho, acórdão, citação, edital), além de "leia_decida".
create or replace function public.pub_contagens(
  p_office uuid,
  p_q text default null,
  p_digits text default null,
  p_trib text default null,
  p_cat text default null,
  p_oab uuid default null,
  p_orgao text default null,
  p_id_orgao bigint default null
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
       and (dig is null or p.numero_processo like '%' || dig || '%')
       and (pat is null
            or p.ai_title ilike pat or p.ai_ato ilike pat or p.tipo_comunicacao ilike pat
            or p.orgao ilike pat or p.numero_processo_mask ilike pat or p.texto ilike pat)
  )
  select jsonb_build_object(
    'novas',       count(*) filter (where ativo and st = 'nova'),
    'prazo',       count(*) filter (where ativo and sug),
    'decidir',     count(*) filter (where ativo and st = 'nova' and categoria in ('leia_decida','sentenca','decisao','despacho','acordao','citacao','edital')),
    'lidas',       count(*) filter (where ativo and st = 'lida'),
    'ciencia',     count(*) filter (where ativo and categoria = 'so_ciencia' and st <> 'descartada'),
    'confirmadas', count(*) filter (where ativo and conf),
    'arquivadas',  count(*) filter (where ativo and st = 'arquivada'),
    'descartadas', count(*) filter (where ativo and st = 'descartada'),
    'canceladas',  count(*) filter (where not ativo),
    'todas',       count(*)
  ) into r
  from base;

  return r;
end $$;

revoke all on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint) from public, anon;
grant execute on function public.pub_contagens(uuid, text, text, text, text, uuid, text, bigint) to authenticated;

-- Varas/órgãos presentes na caixa (filtro dinâmico), com o id do DJEN quando houver.
create or replace function public.pub_orgaos(p_office uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('orgao', t.orgao, 'id_orgao', t.id_orgao, 'n', t.n) order by t.n desc, t.orgao), '[]'::jsonb)
    from (
      -- id do DJEN só quando todas as publicações daquele órgão o têm (as antigas podem não ter)
      select p.orgao, case when count(*) = count(p.id_orgao) and min(p.id_orgao) = max(p.id_orgao) then max(p.id_orgao) end as id_orgao, count(*) as n
        from public.publications p
       where p.office_id = p_office and public.is_member(p_office) and nullif(trim(p.orgao), '') is not null
       group by p.orgao
       order by count(*) desc
       limit 300
    ) t;
$$;

revoke all on function public.pub_orgaos(uuid) from public, anon;
grant execute on function public.pub_orgaos(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Segunda conferência do prazo no tribunal
-- ---------------------------------------------------------------------
alter table public.deadlines add column if not exists segunda_conferencia_por uuid references auth.users(id) on delete set null;
alter table public.deadlines add column if not exists segunda_conferencia_em timestamptz;

comment on column public.deadlines.segunda_conferencia_por is
  'Segunda conferência no tribunal: outra pessoa (não quem confirmou o prazo nem quem fez a 1ª conferência), com prazo.confirmar.';

-- Autor e hora vêm da sessão (não do cliente). Cai sozinha quando a 1ª conferência é desfeita ou a data fatal muda.
create or replace function public.deadline_segunda_conferencia()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.segunda_conferencia_por is null then
    -- Desfazer pelo usuário: só quem conferiu ou um sócio/admin. A queda automática
    -- (1ª conferência desfeita ou data fatal mudada) continua liberada, mais abaixo.
    if public.is_end_user()
       and old.segunda_conferencia_por is not null
       and coalesce(new.conferido_tribunal, false)
       and new.data_fim is not distinct from old.data_fim
       and auth.uid() is distinct from old.segunda_conferencia_por
       and not public.is_office_admin(new.office_id) then
      raise exception 'Só quem fez a segunda conferência (ou um sócio) pode desfazê-la.' using errcode = '42501';
    end if;
    new.segunda_conferencia_em := null;
  elsif old.segunda_conferencia_por is null then
    -- marcando agora
    if public.is_end_user() then
      if auth.uid() is null then
        raise exception 'Sessão inválida.' using errcode = '42501';
      end if;
      new.segunda_conferencia_por := auth.uid();
      new.segunda_conferencia_em := now();
      if not coalesce(new.conferido_tribunal, false) then
        raise exception 'A primeira conferência no tribunal ainda não foi feita.' using errcode = '23514';
      end if;
      if new.segunda_conferencia_por = new.confirmed_by or new.segunda_conferencia_por = new.conferido_tribunal_por then
        raise exception 'A segunda conferência precisa ser de outra pessoa.' using errcode = '23514';
      end if;
      if not public.has_perm(new.office_id, 'prazo.confirmar') then
        raise exception 'Sem permissão para conferir prazos.' using errcode = '42501';
      end if;
    else
      new.segunda_conferencia_em := coalesce(new.segunda_conferencia_em, now());
    end if;
  elsif public.is_end_user() then
    -- já conferida: autor e hora não mudam pelo usuário
    new.segunda_conferencia_por := old.segunda_conferencia_por;
    new.segunda_conferencia_em := old.segunda_conferencia_em;
  end if;

  if not coalesce(new.conferido_tribunal, false) or new.data_fim is distinct from old.data_fim then
    new.segunda_conferencia_por := null;
    new.segunda_conferencia_em := null;
  end if;
  return new;
end $$;
revoke all on function public.deadline_segunda_conferencia() from public, anon;

drop trigger if exists deadlines_segunda_conferencia on public.deadlines;
create trigger deadlines_segunda_conferencia
  before update on public.deadlines
  for each row execute function public.deadline_segunda_conferencia();
