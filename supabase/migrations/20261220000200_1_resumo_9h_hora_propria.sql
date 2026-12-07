-- Resumo da manhã: o padrão passa a ser 9h de Brasília (antes 10h; o default da coluna era 7).
-- O código (src/lib/lembretes.ts) trata 7h, 9h e 10h SEM a marca profiles.prefs.resumo_hora_propria como
-- "não escolheu hora". Até aqui 9h nunca foi hora de fábrica: quem tem digest_hour = 9 sem a marca escolheu 9h à mão.
-- Esta migração preserva essa escolha (grava a marca) e troca o default da coluna para 9.
-- Aplicar ANTES de publicar o código novo. Roda uma vez só: a trava é o default antigo (7) da coluna; depois da
-- troca para 9, rodar de novo não faz nada (perfis novos com 9 de fábrica não ganham a marca).
do $$
declare
  v_default text;
begin
  select pg_get_expr(d.adbin, d.adrelid) into v_default
    from pg_attribute a
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.profiles'::regclass and a.attname = 'digest_hour' and not a.attisdropped;
  if v_default is not null and regexp_replace(v_default, '[^0-9]', '', 'g') = '7' then
    update public.profiles
       set prefs = coalesce(prefs, '{}'::jsonb) || '{"resumo_hora_propria": true}'::jsonb
     where digest_hour = 9
       and not (coalesce(prefs, '{}'::jsonb) ? 'resumo_hora_propria');
    alter table public.profiles alter column digest_hour set default 9;
  end if;
end $$;
