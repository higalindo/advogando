-- Advogando: migrações de paridade de 08/12/2026, em ordem.
-- Cole este arquivo inteiro no SQL Editor do Supabase (Dashboard › SQL Editor › New query) e clique em Run.
-- Todas são idempotentes: pode rodar de novo sem problema. Já estão também em supabase/tudo.sql.
-- Conteúdo: 20261208000200_1_lembretes_agenda.sql, 20261208000300_1_publicacoes.sql, 20261208000500_1_processos_clientes.sql, 20261208000600_1_indicacao_e_repasse.sql, 20261208000700_1_djen_monitoramento.sql.
-- Depende das migrações anteriores (20261207000002_seguranca2.sql e antes).

-- =====================================================================
-- 20261208000200_1_lembretes_agenda.sql
-- =====================================================================
-- =====================================================================
-- Lembretes de compromissos da agenda (cron /api/cron/lembretes)
--  - event_reminders: registro de cada aviso de compromisso enviado (idempotência).
--    A chave inclui starts_at: se o compromisso mudar de horário, avisa de novo para o novo horário.
--  - Preferências ficam em profiles.prefs (sem coluna nova):
--      lembrete_agenda        boolean  (padrão true)   liga/desliga os avisos de compromissos
--      lembrete_agenda_min    int      (padrão 60)     antecedência em minutos (15, 30, 60, 120, 1440)
--      lembrete_dia_inteiro   boolean  (padrão true)   avisa de manhã os compromissos de dia inteiro
--      resumo_hora_propria    boolean  (sem valor = regra antiga) true: usa profiles.digest_hour;
--                                      false: segue offices.settings.avisos.resumo_hora
-- Tabela de controle: RLS ligado e SEM políticas => só a service role acessa (mesmo padrão de deadline_reminders).
-- Idempotente: pode rodar de novo.
-- =====================================================================

create table if not exists public.event_reminders (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('antes', 'dia_inteiro')),
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, kind, starts_at)
);
create index if not exists event_reminders_created_idx on public.event_reminders (created_at);

alter table public.event_reminders enable row level security;
revoke all on public.event_reminders from anon, authenticated;
grant all on public.event_reminders to service_role;

comment on table public.event_reminders is
  'Avisos de compromisso já enviados pelo cron de lembretes (um por compromisso, pessoa, tipo e horário). Só a service role acessa.';

-- Apoio à consulta do cron (compromissos das próximas horas, fora os de prazo)
create index if not exists events_upcoming_idx on public.events (starts_at)
  where deadline_id is null and kind <> 'prazo';

-- Limpeza: registros com mais de 60 dias não servem mais para a idempotência
create or replace function public.event_reminders_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.event_reminders where created_at < now() - interval '60 days';
$$;
revoke all on function public.event_reminders_cleanup() from public, anon, authenticated;
grant execute on function public.event_reminders_cleanup() to service_role;

-- Tribunais distintos dos processos de cada escritório (frase do próximo feriado no resumo da manhã).
-- Evita o cron ler todos os processos só para achar os tribunais. Só a service role chama.
create or replace function public.office_tribunais(p_offices uuid[])
returns table (office_id uuid, tribunal text) language sql stable security invoker set search_path = '' as $$
  select distinct p.office_id, upper(p.tribunal)
  from public.processes p
  where p.office_id = any(p_offices) and p.tribunal is not null and p.tribunal <> '';
$$;
revoke all on function public.office_tribunais(uuid[]) from public, anon, authenticated;
grant execute on function public.office_tribunais(uuid[]) to service_role;


-- =====================================================================
-- 20261208000300_1_publicacoes.sql
-- =====================================================================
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


-- =====================================================================
-- 20261208000500_1_processos_clientes.sql
-- =====================================================================
-- =====================================================================
-- Processos e clientes (grupo processos-clientes)
--  1. Área "imobiliario" (11ª área) no check de processes.area
--  2. Clientes: pessoa física/jurídica e qualificação (RG, estado civil, profissão,
--     nacionalidade, endereço, razão social, nome fantasia, representante)
--  3. Eventos ligados a um cliente (events.client_id), para atendimentos
-- Idempotente: pode rodar mais de uma vez. As tabelas já têm RLS por escritório
-- (clients, events, processes); as colunas novas herdam essas políticas.
-- =====================================================================

-- ---------- 1. Área imobiliário ----------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'processes_area_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes drop constraint processes_area_check;
  end if;
  alter table public.processes add constraint processes_area_check
    check (area is null or area in ('civel','trabalhista','previdenciario','familia','consumidor','tributario','criminal','empresarial','administrativo','imobiliario','outra'));
end $$;

-- ---------- 2. Clientes: PF/PJ e qualificação ----------
alter table public.clients add column if not exists tipo_pessoa text;
alter table public.clients add column if not exists rg text;
alter table public.clients add column if not exists estado_civil text;
alter table public.clients add column if not exists profissao text;
alter table public.clients add column if not exists nacionalidade text;
alter table public.clients add column if not exists cep text;
alter table public.clients add column if not exists logradouro text;
alter table public.clients add column if not exists endereco_numero text;
alter table public.clients add column if not exists complemento text;
alter table public.clients add column if not exists bairro text;
alter table public.clients add column if not exists cidade text;
alter table public.clients add column if not exists uf text;
alter table public.clients add column if not exists razao_social text;
alter table public.clients add column if not exists nome_fantasia text;
alter table public.clients add column if not exists representante_nome text;
alter table public.clients add column if not exists representante_cpf text;
alter table public.clients add column if not exists representante_cargo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_tipo_pessoa_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_tipo_pessoa_check check (tipo_pessoa is null or tipo_pessoa in ('pf','pj'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_uf_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_uf_check check (uf is null or uf ~ '^[A-Z]{2}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_cep_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_cep_check check (cep is null or cep ~ '^[0-9]{8}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_qualificacao_len_check' and conrelid = 'public.clients'::regclass) then
    alter table public.clients add constraint clients_qualificacao_len_check check (
      coalesce(length(rg), 0) <= 30 and coalesce(length(estado_civil), 0) <= 40 and coalesce(length(profissao), 0) <= 120
      and coalesce(length(nacionalidade), 0) <= 60 and coalesce(length(logradouro), 0) <= 200 and coalesce(length(endereco_numero), 0) <= 20
      and coalesce(length(complemento), 0) <= 120 and coalesce(length(bairro), 0) <= 120 and coalesce(length(cidade), 0) <= 120
      and coalesce(length(razao_social), 0) <= 200 and coalesce(length(nome_fantasia), 0) <= 200 and coalesce(length(representante_nome), 0) <= 160
      and coalesce(length(representante_cpf), 0) <= 14 and coalesce(length(representante_cargo), 0) <= 80
    );
  end if;
end $$;

-- Clientes antigos: tipo pelo documento (11 dígitos = PF, 14 caracteres = PJ)
update public.clients set tipo_pessoa = case when length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) = 14 then 'pj' else 'pf' end
where tipo_pessoa is null and document is not null and length(regexp_replace(document, '[^0-9A-Za-z]', '', 'g')) in (11, 14);

-- ---------- 3. Eventos ligados a um cliente ----------
alter table public.events add column if not exists client_id uuid references public.clients(id) on delete set null;
create index if not exists events_client_idx on public.events (client_id, starts_at desc) where client_id is not null;

-- O cliente do evento precisa ser do mesmo escritório do evento.
create or replace function public.events_client_same_office()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id is not null and not exists (
    select 1 from public.clients c where c.id = new.client_id and c.office_id = new.office_id
  ) then
    raise exception 'cliente de outro escritório' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.events_client_same_office() from public, anon, authenticated;

drop trigger if exists events_client_same_office on public.events;
create trigger events_client_same_office before insert or update of client_id, office_id on public.events
  for each row execute function public.events_client_same_office();

-- PostgREST: recarrega o cache do esquema (colunas novas)
notify pgrst, 'reload schema';


-- =====================================================================
-- 20261208000600_1_indicacao_e_repasse.sql
-- =====================================================================
-- =====================================================================
-- Escritório e Financeiro (rodada de paridade):
--  1. Indique um colega: aceite das regras (quem e quando) e uso automático do crédito na cobrança.
--  2. Levantamentos: repasse desfeito com registro de quando e por quem.
-- Idempotente. O app funciona sem esta migração (esconde ou cai no comportamento anterior).
-- =====================================================================

-- ---------- 1a. Aceite das regras do programa de indicação ----------
alter table public.offices add column if not exists referral_terms_accepted_at timestamptz;
alter table public.offices add column if not exists referral_terms_accepted_by uuid references auth.users(id) on delete set null;
comment on column public.offices.referral_terms_accepted_at is
  'Quando o escritório aceitou as regras do programa de indicação (o link só aparece depois). Gravado pelo servidor.';

-- Só o servidor grava o aceite (a tela chama uma server action com a service role).
create or replace function public.protect_office_referral_terms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_end_user() then
    new.referral_terms_accepted_at := old.referral_terms_accepted_at;
    new.referral_terms_accepted_by := old.referral_terms_accepted_by;
  end if;
  return new;
end $$;
drop trigger if exists offices_protect_referral_terms on public.offices;
create trigger offices_protect_referral_terms before update on public.offices
  for each row execute function public.protect_office_referral_terms();

-- ---------- 1b. Uso do crédito de indicação (1 mês por renovação) ----------
-- Uma linha por ciclo de assinatura em que o crédito foi usado: (subscription_id, cycle_key) é único,
-- então o mesmo ciclo nunca consome dois meses. cycle_key = data (UTC, AAAA-MM-DD) do fim do período coberto.
create table if not exists public.referral_credit_uses (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  cycle_key text not null check (cycle_key ~ '^\d{4}-\d{2}-\d{2}$'),
  method text check (method in ('credit_card', 'pix')),
  old_period_end timestamptz not null,
  new_period_end timestamptz not null,
  -- Cartão: a próxima cobrança no Pagar.me é adiada em 1 mês. 'n/a' para Pix (o Pix do ciclo simplesmente não é gerado).
  pagarme_status text not null default 'n/a' check (pagarme_status in ('n/a', 'pending', 'done', 'failed')),
  pagarme_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subscription_id, cycle_key)
);
create index if not exists referral_credit_uses_office_idx on public.referral_credit_uses (office_id, created_at desc);
create index if not exists referral_credit_uses_pending_idx on public.referral_credit_uses (pagarme_status) where pagarme_status = 'pending';

alter table public.referral_credit_uses enable row level security;
revoke all on public.referral_credit_uses from anon;
revoke insert, update, delete on public.referral_credit_uses from authenticated;
grant select on public.referral_credit_uses to authenticated;
grant all on public.referral_credit_uses to service_role;
drop policy if exists "uso de crédito: membros leem" on public.referral_credit_uses;
create policy "uso de crédito: membros leem" on public.referral_credit_uses for select to authenticated
  using (public.is_member(office_id) or public.is_platform_admin());
-- escrita só pela service role (cron de cobrança), pelas funções abaixo

/**
 * Consome 1 mês de crédito para o ciclo informado, numa transação só:
 *  - confere que a assinatura está ativa e que o fim do período é o do ciclo (p_cycle);
 *  - confere que o ciclo ainda não usou crédito e que o escritório tem crédito;
 *  - registra o uso, tira 1 mês do crédito, empurra o fim do período em 1 mês e grava na trilha.
 * Sem linha de retorno = nada feito (idempotente: chamar de novo no mesmo ciclo não consome outra vez).
 */
create or replace function public.consume_referral_credit(p_sub uuid, p_cycle text, p_method text)
returns table (use_id uuid, old_end timestamptz, new_end timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_credit int;
  v_new timestamptz;
  v_id uuid;
begin
  if p_method not in ('credit_card', 'pix') then return; end if;
  select id, office_id, status, payment_method, current_period_end into s
    from public.subscriptions where id = p_sub for update;
  if not found or s.status <> 'active' or s.current_period_end is null or s.payment_method is distinct from p_method then return; end if;
  if to_char(s.current_period_end at time zone 'UTC', 'YYYY-MM-DD') <> p_cycle then return; end if;
  if exists (select 1 from public.referral_credit_uses u where u.subscription_id = p_sub and u.cycle_key = p_cycle) then return; end if;
  select referral_credit_months into v_credit from public.offices where id = s.office_id for update;
  if coalesce(v_credit, 0) < 1 then return; end if;

  v_new := s.current_period_end + interval '1 month';
  insert into public.referral_credit_uses (office_id, subscription_id, cycle_key, method, old_period_end, new_period_end, pagarme_status)
    values (s.office_id, p_sub, p_cycle, p_method, s.current_period_end, v_new, case when p_method = 'credit_card' then 'pending' else 'n/a' end)
    returning id into v_id;
  update public.offices set referral_credit_months = referral_credit_months - 1 where id = s.office_id;
  update public.subscriptions set current_period_end = v_new, updated_at = now() where id = p_sub;
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    values (s.office_id, null, 'referral.credit_used', 'subscription', p_sub::text,
            jsonb_build_object('ciclo', p_cycle, 'novo_fim', to_char(v_new at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'), 'forma', p_method));
  return query select v_id, s.current_period_end, v_new;
end $$;
revoke all on function public.consume_referral_credit(uuid, text, text) from public, anon, authenticated;
grant execute on function public.consume_referral_credit(uuid, text, text) to service_role;

/**
 * Devolve o mês de crédito de um uso no cartão que não conseguiu adiar a cobrança no Pagar.me.
 * p_revert_period: volta o fim do período ao anterior (quando a cobrança do ciclo não foi paga).
 * Idempotente: só age sobre uso 'pending'.
 */
create or replace function public.refund_referral_credit(p_use uuid, p_reason text, p_revert_period boolean default false)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare u record;
begin
  update public.referral_credit_uses
     set pagarme_status = 'failed', pagarme_error = left(coalesce(p_reason, ''), 300), updated_at = now()
   where id = p_use and pagarme_status = 'pending'
   returning office_id, subscription_id, old_period_end, new_period_end into u;
  if not found then return false; end if;
  update public.offices set referral_credit_months = least(24, referral_credit_months + 1) where id = u.office_id;
  if p_revert_period then
    update public.subscriptions set current_period_end = u.old_period_end, updated_at = now()
     where id = u.subscription_id and current_period_end = u.new_period_end;
  end if;
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
    values (u.office_id, null, 'referral.credit_refunded', 'subscription', u.subscription_id::text,
            jsonb_build_object('motivo', left(coalesce(p_reason, ''), 120)));
  return true;
end $$;
revoke all on function public.refund_referral_credit(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.refund_referral_credit(uuid, text, boolean) to service_role;

comment on column public.offices.referral_credit_months is
  'Meses de crédito de indicação. A cobrança consome 1 por renovação (cron de cobrança: Pix do ciclo não é gerado; cartão tem a próxima cobrança adiada em 1 mês).';

-- ---------- 2. Repasse desfeito (levantamentos) ----------
alter table public.fin_levantamentos add column if not exists transfer_undone_at timestamptz;
alter table public.fin_levantamentos add column if not exists transfer_undone_by uuid references auth.users(id) on delete set null;
comment on column public.fin_levantamentos.transfer_undone_at is
  'Último "desfazer repasse". Com transfer_status = a_repassar, a tela mostra "Desfeito em dd/mm". O histórico completo fica em activity_log (fin.repasse.*).';
create index if not exists fin_levantamentos_desfeito_idx on public.fin_levantamentos (office_id) where transfer_undone_at is not null;

-- ---------------------------------------------------------------------------
-- "Rever as boas-vindas" (Escritório › Primeiros passos): tira a pessoa de
-- offices.onboarding.boas_vindas_ocultas num único UPDATE, sem sobrescrever o resto
-- do jsonb (outra pessoa pode estar gravando onboarding ao mesmo tempo).
-- Só a service role chama (a server action já conferiu sessão e escritório).
-- ---------------------------------------------------------------------------
create or replace function public.office_onboarding_mostrar_boas_vindas(p_office uuid, p_user uuid)
returns void
language sql security definer set search_path = '' as $$
  update public.offices o
     set onboarding = jsonb_set(
           coalesce(o.onboarding, '{}'::jsonb),
           '{boas_vindas_ocultas}',
           coalesce((select jsonb_agg(x) from jsonb_array_elements(o.onboarding->'boas_vindas_ocultas') x
                      where x <> to_jsonb(p_user::text)), '[]'::jsonb))
   where o.id = p_office
     and jsonb_typeof(o.onboarding->'boas_vindas_ocultas') = 'array';
$$;
revoke all on function public.office_onboarding_mostrar_boas_vindas(uuid, uuid) from public, anon, authenticated;
grant execute on function public.office_onboarding_mostrar_boas_vindas(uuid, uuid) to service_role;


-- =====================================================================
-- 20261208000700_1_djen_monitoramento.sql
-- =====================================================================
-- =====================================================================
-- DJEN: monitoramento além da OAB (rodada 2026-12-08, grupo djen)
--  1. publications.id_orgao / orgao (garantia) + índice para filtrar por vara
--  2. processes.polo_origem: de onde veio o polo representado (djen | manual)
--  3. processes.djen_monitor_checked_at: rodízio do cron que consulta por número
--     os processos cadastrados à mão (sem publicação vinda de OAB do escritório)
--  4. possible_publications: "possíveis publicações" achadas por nome do advogado
--     ou do cliente (pendente / aceita / descartada), por escritório, com RLS
--  5. clients.vigiar_nome: vigiar o nome do cliente no DJEN mesmo com processo
--  6. djen_name_watch: rodízio semanal das buscas por nome (só servidor)
--  7. djen_tribunais: cache diário de /comunicacao/tribunal (último envio por tribunal)
--  8. djen_cadernos: versão do caderno por tribunal/dia (detecção de reprocessamento)
-- Idempotente. Escrita das tabelas de apoio só pela service role; nada para anon.
-- =====================================================================

-- ---------- 1. Órgão (vara) na publicação ----------
alter table public.publications add column if not exists id_orgao bigint;
alter table public.publications add column if not exists orgao text;
create index if not exists publications_office_id_orgao_idx
  on public.publications (office_id, id_orgao) where id_orgao is not null;

-- ---------- 2 e 3. Processo: origem do polo e rodízio do monitor por número ----------
alter table public.processes add column if not exists polo_origem text;
alter table public.processes add column if not exists djen_monitor_checked_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'processes_polo_origem_check' and conrelid = 'public.processes'::regclass) then
    alter table public.processes add constraint processes_polo_origem_check
      check (polo_origem is null or polo_origem in ('djen', 'manual', 'ia'));
  end if;
end $$;
create index if not exists processes_djen_monitor_idx
  on public.processes (djen_monitor_checked_at nulls first);

-- ---------- 5. Vigiar nome do cliente ----------
alter table public.clients add column if not exists vigiar_nome boolean not null default false;
comment on column public.clients.vigiar_nome is
  'Busca semanal do nome exato do cliente no DJEN (nomeParte), mesmo que ele já tenha processo.';

-- ---------- 4. Possíveis publicações ----------
create table if not exists public.possible_publications (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.offices(id) on delete cascade,
  origem text not null check (origem in ('advogado', 'cliente')),
  status text not null default 'pendente' check (status in ('pendente', 'aceita', 'descartada')),
  nome_buscado text not null check (char_length(nome_buscado) between 2 and 200),
  client_id uuid references public.clients(id) on delete set null,
  oab_id uuid references public.oabs(id) on delete set null,
  hash text not null,
  djen_id bigint,
  tribunal text,
  orgao text,
  id_orgao bigint,
  tipo_comunicacao text,
  numero_processo text,
  numero_processo_mask text,
  data_disponibilizacao date,
  trecho text,
  item jsonb not null default '{}'::jsonb,       -- comunicação do DJEN como veio (para importar ao aceitar)
  publication_id uuid references public.publications(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (office_id, hash)
);
create index if not exists possible_publications_office_idx
  on public.possible_publications (office_id, status, data_disponibilizacao desc);

alter table public.possible_publications enable row level security;
revoke all on public.possible_publications from anon;
revoke insert, update, delete on public.possible_publications from authenticated;
grant select on public.possible_publications to authenticated;
-- Usuário só muda a decisão: o conteúdo (item, hash, oab_id, publication_id...) é só do servidor.
grant update (status, decided_by, decided_at) on public.possible_publications to authenticated;
grant all on public.possible_publications to service_role;

-- Usuário final: só pendente <-> descartada, e a decisão fica em nome de quem decidiu.
-- "aceita" só pela service role (que importa a publicação ao mesmo tempo).
create or replace function public.possible_publications_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_end_user() then
    return new;
  end if;
  if new.office_id is distinct from old.office_id or new.hash is distinct from old.hash
     or new.item is distinct from old.item or new.oab_id is distinct from old.oab_id
     or new.client_id is distinct from old.client_id or new.publication_id is distinct from old.publication_id then
    raise exception 'Somente a decisão pode ser alterada.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pendente' and new.status = 'descartada') or
       (old.status = 'descartada' and new.status = 'pendente')) then
    raise exception 'Mudança de situação não permitida.' using errcode = '42501';
  end if;
  -- Quem e quando decidiu vêm do servidor: o usuário não escolhe a data nem o autor da decisão.
  if new.status is distinct from old.status then
    new.decided_at := case when new.status = 'descartada' then now() else null end;
    new.decided_by := case when new.status = 'descartada' then auth.uid() else null end;
  else
    new.decided_at := old.decided_at;
    new.decided_by := old.decided_by;
  end if;
  return new;
end $$;
drop trigger if exists possible_publications_guard on public.possible_publications;
create trigger possible_publications_guard before update on public.possible_publications
  for each row execute function public.possible_publications_guard();

drop policy if exists "possible_publications: membros leem" on public.possible_publications;
create policy "possible_publications: membros leem" on public.possible_publications for select to authenticated
  using ((public.is_member(office_id) and public.has_perm(office_id, 'pub.ver')) or public.is_platform_admin());
drop policy if exists "possible_publications: triagem" on public.possible_publications;
create policy "possible_publications: triagem" on public.possible_publications for update to authenticated
  using (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar'))
  with check (public.is_member(office_id) and public.has_perm(office_id, 'pub.triar') and public.office_has_access(office_id));

-- ---------- 6. Rodízio das buscas por nome (só servidor) ----------
create table if not exists public.djen_name_watch (
  tipo text not null check (tipo in ('advogado', 'cliente')),
  nome_norm text not null,
  last_checked_at timestamptz,
  last_found int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tipo, nome_norm)
);
alter table public.djen_name_watch enable row level security;
revoke all on public.djen_name_watch from anon, authenticated;
grant all on public.djen_name_watch to service_role;

-- ---------- 7. Último envio por tribunal (cache diário de /comunicacao/tribunal) ----------
create table if not exists public.djen_tribunais (
  sigla text primary key,
  nome text,
  uf text,
  data_ultimo_envio date,
  ativo boolean,
  updated_at timestamptz not null default now()
);
alter table public.djen_tribunais enable row level security;
revoke all on public.djen_tribunais from anon;
revoke insert, update, delete on public.djen_tribunais from authenticated;
grant select on public.djen_tribunais to authenticated;
grant all on public.djen_tribunais to service_role;
drop policy if exists "djen_tribunais: usuários leem" on public.djen_tribunais;
create policy "djen_tribunais: usuários leem" on public.djen_tribunais for select to authenticated
  using (auth.uid() is not null);

-- ---------- 8. Versão do caderno por tribunal/dia ----------
create table if not exists public.djen_cadernos (
  sigla text not null,
  dia date not null,
  meio text not null default 'D',
  versao text,
  status text,
  total int,
  hash text,
  reprocessado_em timestamptz,
  checked_at timestamptz not null default now(),
  primary key (sigla, dia, meio)
);
alter table public.djen_cadernos enable row level security;
revoke all on public.djen_cadernos from anon, authenticated;
grant all on public.djen_cadernos to service_role;
-- Reprocessamento detectado e reconsulta do dia ainda não concluída (fica marcado até terminar).
alter table public.djen_cadernos add column if not exists pendente_reconsulta boolean not null default false;
create index if not exists djen_cadernos_pendente_idx on public.djen_cadernos (dia) where pendente_reconsulta;
