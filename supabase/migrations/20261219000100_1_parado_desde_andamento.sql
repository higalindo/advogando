-- Achado 2: "parado_desde" passa a considerar também o último andamento do DataJud (igual à ficha e ao aviso semanal).
-- Nova migração sugerida: supabase/migrations/20261219000100_1_parado_desde_andamento.sql
-- create or replace (sem drop) preserva os grants; colunas, ordem e tipos idênticos aos de 20261210000500_1_paridade_processos.sql.
-- Só muda a linha de parado_desde. Aplicado em produção em 07/12/2026 (colado no SQL Editor).
create or replace view public.process_overview with (security_invoker = true) as
select
  p.id, p.office_id, p.numero, p.numero_mask, p.tribunal, p.classe, p.orgao, p.area, p.etapa, p.status, p.polo,
  p.valor_causa_cents, p.client_id, c.name as client_name, p.responsible_id, p.created_at, p.search_text,
  p.nome_curto,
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
  coalesce(greatest(u.ultima, (p.ultimo_andamento_at at time zone 'America/Sao_Paulo')::date),
           (p.created_at at time zone 'America/Sao_Paulo')::date) as parado_desde,
  (p.status <> 'arquivado' and p.etapa <> 'encerrado' and (
     coalesce(s.sugeridos, 0) > 0
     or (d.data_fim is not null and d.data_fim <= (now() at time zone 'America/Sao_Paulo')::date + 7)
     or (d.meta_interna is not null and d.meta_interna <= (now() at time zone 'America/Sao_Paulo')::date)
  )) as precisa,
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