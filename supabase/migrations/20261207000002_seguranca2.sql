-- =====================================================================
-- Segurança, 2ª rodada (pendências da auditoria que cruzavam áreas)
--  P1-11 subscriptions: no máximo UMA tentativa de assinatura no cartão em aberto (pending/future) por escritório
--  P1-4  trial_registry: chaves antigas de OAB com zeros à esquerda normalizadas ('oab:UF:0123' -> 'oab:UF:123')
--  P1-2  clients: leitura pela sessão exige cliente.ver (política RESTRICTIVE); busca de processos
--        continua com o nome do cliente mesmo quando quem grava não tem cliente.ver
--  P0-1  office_has_access(): nega escrita quando o período pago + carência acabou, mesmo antes do cron
--  extra purge_chat_sessions(dias): limpeza do chat do site, só pela service role
-- Depende de 20261207000001_seguranca.sql (has_perm, is_end_user etc.).
-- Idempotente: pode rodar de novo. A service role (servidor, crons, webhooks) ignora RLS e não é afetada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. P1-11: uma tentativa de assinatura no CARTÃO em aberto por escritório
--
--    Por que só pending/future (e não também active/paid/past_due):
--    na troca de plano o fluxo é, de propósito, "a assinatura paga continua até a nova ser confirmada"
--    (src/app/api/checkout/route.ts) e o webhook (src/app/api/webhooks/pagarme/route.ts) primeiro marca
--    a nova como "active" e só depois cancela as antigas (cancelOtherSubs, que também cancela no
--    Pagar.me). Um índice único sobre todas as situações vivas barraria o próprio checkout da troca de
--    plano (paga + nova pendente) e a ativação pelo webhook (23505, e o webhook ficaria repetindo).
--
--    Por que só cartão: é a assinatura recorrente, que cobra sozinha. No Pix, o clique duplo gera o MESMO
--    pedido no Pagar.me (chave de idempotência por minuto); com o índice, a segunda requisição falharia no
--    INSERT da assinatura e o checkout cancelaria (cancelCharge) a cobrança que a primeira requisição já
--    entregou ao cliente. Pix pendente não cobra sozinho, expira, o cron cancela, e o webhook cancela as
--    outras tentativas quando um Pix é pago.
--    O checkout já cancela as pendentes antes de criar outra; o índice garante isso também com duas abas.
-- ---------------------------------------------------------------------

-- Duplicadas já existentes (cartão): fica a tentativa mais recente (a mesma regra do checkout); as mais
-- antigas viram "canceled" sem período (nunca foram pagas) e ficam na auditoria para conferência no Pagar.me.
do $$
declare n int;
begin
  with ranked as (
    select s.id,
           row_number() over (partition by s.office_id order by s.created_at desc, s.id desc) as rn
      from public.subscriptions s
     where s.status in ('pending', 'future') and s.payment_method = 'credit_card'
  ), canceladas as (
    update public.subscriptions s
       set status = 'canceled', canceled_at = now(), updated_at = now(), current_period_end = null
      from ranked r
     where s.id = r.id and r.rn > 1
    returning s.id, s.office_id, s.pagarme_subscription_id, s.payment_method, s.plan
  )
  insert into public.activity_log (office_id, user_id, action, entity, entity_id, meta)
  select c.office_id, null, 'subscription.duplicada_cancelada', 'subscription', c.id::text,
         jsonb_build_object('pagarme_subscription_id', c.pagarme_subscription_id, 'payment_method', c.payment_method,
                            'plan', c.plan,
                            'motivo', 'Outra tentativa de assinatura no cartão mais recente estava em aberto. Confira no Pagar.me se esta ainda cobra.')
    from canceladas c;
  get diagnostics n = row_count;
  if n > 0 then
    raise notice 'subscriptions: % tentativa(s) de cartão duplicada(s) cancelada(s) (ver activity_log subscription.duplicada_cancelada).', n;
  end if;
end $$;

drop index if exists public.subscriptions_uma_tentativa_aberta_uniq;  -- versão anterior deste arquivo (cartão e Pix)
create unique index if not exists subscriptions_uma_tentativa_cartao_uniq
  on public.subscriptions (office_id) where status in ('pending', 'future') and payment_method = 'credit_card';

-- Usado por office_has_access() (item 4): pagamentos por escritório.
create index if not exists payments_office_status_idx on public.payments (office_id, status);

-- ---------------------------------------------------------------------
-- 2. P1-4: trial_registry com a chave canônica da OAB (oabKey() em src/lib/oab.ts):
--    'oab:' || UF maiúscula || ':' || só dígitos, sem zeros à esquerda.
--    Só chaves 'oab:UF:NUM' (as travas 'lock:onboarding:%', 'email:%' e 'doc:%' não são tocadas).
--    Se a chave normalizada já existe (ou duas antigas viram a mesma), fica a mais antiga e as mais
--    novas são apagadas: o bloqueio de segundo teste continua igual.
-- ---------------------------------------------------------------------
with c as (
  select t.key, t.created_at,
         'oab:' || upper(btrim(split_part(t.key, ':', 2))) || ':'
           || regexp_replace(regexp_replace(split_part(t.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
    from public.trial_registry t
   where t.key ~ '^oab:[^:]+:[^:]+$'
), r as (
  select c.key,
         row_number() over (partition by c.canon order by c.created_at, (c.key = c.canon) desc, c.key) as rn
    from c
   where c.canon !~ ':$'          -- número só com zeros: deixa como está
)
delete from public.trial_registry t
 using r
 where t.key = r.key and r.rn > 1;

update public.trial_registry t
   set key = x.canon
  from (
    select t2.key,
           'oab:' || upper(btrim(split_part(t2.key, ':', 2))) || ':'
             || regexp_replace(regexp_replace(split_part(t2.key, ':', 3), '\D', '', 'g'), '^0+', '') as canon
      from public.trial_registry t2
     where t2.key ~ '^oab:[^:]+:[^:]+$'
  ) x
 where t.key = x.key
   and x.canon !~ ':$'
   and x.canon <> x.key;

-- ---------------------------------------------------------------------
-- 3. P1-2: leitura de clientes exige cliente.ver (defesa em profundidade; as telas já conferem)
--    RESTRICTIVE: soma (AND) com "clients: membros leem". Titular e sócio sempre passam (has_perm).
--    Exceção: o cliente que a própria pessoa acabou de cadastrar (15 min). Sem ela, quem tem
--    cliente.editar/processo.criar/dados.importar mas não cliente.ver não conseguiria:
--      - cadastrar cliente novo no formulário de processo ou na importação (INSERT ... RETURNING id
--        precisa passar na política de leitura);
--      - desfazer o cliente recém-criado quando o processo falha (DELETE com WHERE também precisa).
--    created_at não é escolhido pelo usuário (keep_creation_columns, migração anterior).
--
--    publications NÃO recebe a mesma trava, de propósito: pub.ver está em todas as funções padrão e
--    fluxos legítimos de quem não tem pub.ver gravam em publications pela sessão com UPDATE ... WHERE
--    (que também passa pelas políticas de leitura): ligar as publicações ao processo recém-cadastrado
--    (linkProcess em src/app/app/_actions/processos.ts), ligar na importação (src/app/api/import) e
--    marcar a publicação como lida ao confirmar o prazo (src/app/app/actions.ts). Com a trava, essas
--    gravações deixariam de acontecer sem erro. As telas e ações já exigem pub.ver para ler.
-- ---------------------------------------------------------------------
drop policy if exists "clients: função permite ler" on public.clients;
create policy "clients: função permite ler" on public.clients as restrictive for select to authenticated
  using (public.has_perm(office_id, 'cliente.ver')
         or public.is_platform_admin()
         or (created_by = auth.uid() and created_at > now() - interval '15 minutes'));

-- A busca de processos (processes.search_text) inclui o nome do cliente. O gatilho rodava com o RLS de
-- quem grava: com a trava acima, quem não tem cliente.ver apagaria o nome do cliente da busca ao editar
-- o processo (e a sócia deixaria de achá-lo pelo nome). Agora roda como dono da tabela, mas só lê
-- cliente e partes do MESMO escritório do processo.
create or replace function public.processes_search_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := btrim(regexp_replace(
    coalesce(new.numero, '') || ' ' ||
    public.norm_busca(concat_ws(' ',
      new.numero_mask, new.tribunal, new.classe, new.orgao,
      (select c.name from public.clients c where c.id = new.client_id and c.office_id = new.office_id),
      (select string_agg(pp.nome, ' ') from public.process_parties pp
        where pp.process_id = new.id and pp.office_id = new.office_id))),
    '\s+', ' ', 'g'));
  return new;
end $$;
revoke all on function public.processes_search_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. P0-1: office_has_access() também confere o período pago
--    Mesma regra de enforceBillingAccess() (src/lib/pagarme.ts) + subscriptionGrantsAccess()
--    (src/lib/plans.ts), usada pelo cron de cobrança (src/app/api/cron/billing/route.ts):
--     - teste: trialing com trial_ends_at no futuro (igual a antes);
--     - active/past_due: libera se
--         a) o escritório nunca cobrou nada (nenhuma assinatura que já cobrou e nenhum pagamento
--            confirmado): cortesia ou ajuste manual; checkout pendente/abandonado não conta;
--         b) o último ajuste manual do admin (activity_log 'admin.office.plan_changed') é posterior à
--            última movimentação de assinatura que já cobrou;
--         c) alguma assinatura que já cobrou ainda cobre hoje:
--            ativa/paga: fim do período (ou criação + 1 mês) + folga do cartão + carência;
--            past_due: fim do período (ou início do atraso) + folga do cartão + carência;
--            cancelada: só até o fim do período pago.
--    Constantes de src/lib/plans.ts: BILLING_GRACE_DAYS = 5, CARD_RENEWAL_TOLERANCE_DAYS = 2.
--    Mudou lá? Mude aqui também.
--    Efeito: entre o fim da carência e a próxima rodada do cron (diária), as escritas pela sessão já
--    são recusadas pelo banco; o cron continua sendo quem muda offices.status.
-- ---------------------------------------------------------------------
create or replace function public.office_billing_ok(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with billed as (
    select s.status, s.payment_method, s.current_period_end, s.created_at, s.updated_at, s.canceled_at
      from public.subscriptions s
     where s.office_id = o
       and (s.status in ('active', 'paid', 'past_due') or (s.status = 'canceled' and s.current_period_end is not null))
  )
  select
    -- a) nunca cobrou
    (not exists (select 1 from billed)
       and not exists (select 1 from public.payments p
                        where p.office_id = o and p.status in ('paid', 'refunded', 'chargedback')))
    -- b) ajuste manual do admin depois da última movimentação de assinatura
    or coalesce(
         (select max(a.created_at) from public.activity_log a
           where a.office_id = o and a.action = 'admin.office.plan_changed')
         > coalesce((select max(greatest(b.created_at, b.updated_at, b.canceled_at)) from billed b), '-infinity'::timestamptz),
         false)
    -- c) período pago (+ carência) ainda vale
    or exists (
         select 1 from billed b
          where case
                  when b.status = 'canceled' then b.current_period_end > now()
                  when b.status in ('active', 'paid') then
                    coalesce(b.current_period_end, b.created_at + interval '1 month')
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  when b.status = 'past_due' then
                    coalesce(b.current_period_end, b.updated_at)
                      + case when b.payment_method = 'credit_card' then interval '2 days' else interval '0 days' end
                      + interval '5 days' > now()
                  else false
                end);
$$;
revoke all on function public.office_billing_ok(uuid) from public, anon, authenticated;
grant execute on function public.office_billing_ok(uuid) to service_role;

create or replace function public.office_has_access(o uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offices f
     where f.id = o
       and ((f.status = 'trialing' and f.trial_ends_at > now())
            or (f.status in ('active', 'past_due') and public.office_billing_ok(f.id))));
$$;
revoke all on function public.office_has_access(uuid) from public, anon;
grant execute on function public.office_has_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Limpeza do chat do site (LGPD): só a service role (cron/servidor) executa
-- ---------------------------------------------------------------------
create or replace function public.purge_chat_sessions(p_dias int)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_dias is null or p_dias < 1 or p_dias > 3650 then
    raise exception 'Informe de 1 a 3650 dias.' using errcode = '22023';
  end if;
  delete from public.chat_sessions where updated_at < now() - make_interval(days => p_dias);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_chat_sessions(int) from public, anon, authenticated;
grant execute on function public.purge_chat_sessions(int) to service_role;

-- PostgREST: recarrega o cache do esquema
notify pgrst, 'reload schema';
