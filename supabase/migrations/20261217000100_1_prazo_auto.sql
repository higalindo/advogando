-- Prazos agendados automaticamente (offices.settings.prazos_publicacao.modo = 'automatico', src/lib/prazos-modo.ts)
-- e fila da IA em escala (vários leitores em paralelo, reserva sem disputa e justa entre escritórios).

-- 1) Prazo que nasceu confirmado pela leitura automática: fica "a revisar" até alguém Manter (revisado_em) ou Descartar.
alter table public.deadlines
  add column if not exists auto_agendado boolean not null default false,
  add column if not exists revisado_em timestamptz,
  add column if not exists revisado_por uuid references auth.users(id) on delete set null;

create index if not exists deadlines_auto_revisar_idx on public.deadlines (office_id, data_fim)
  where auto_agendado and revisado_em is null and status = 'confirmado';

-- 2) Escritórios que já existiam continuam confirmando cada prazo e não veem a pergunta do 1º acesso.
--    Os criados a partir de 06/12/2026 respondem a pergunta na primeira entrada no Hoje.
update public.offices
   set settings = coalesce(settings, '{}'::jsonb)
       || jsonb_build_object('prazos_publicacao', jsonb_build_object('modo', 'confirmar', 'legado', true))
 where created_at < '2026-12-06 03:00:00+00'
   and not (coalesce(settings, '{}'::jsonb) ? 'prazos_publicacao');

-- 3) Fila da IA: cada leitor reserva um lote de uma vez. FOR UPDATE SKIP LOCKED faz dois leitores simultâneos
--    nunca pegarem a mesma publicação; row_number por escritório alterna entre escritórios (um escritório com
--    centenas de publicações não segura os outros). Só o servidor (service role) chama.
create or replace function public.reservar_publicacoes_ia(p_limite int, p_tentativas int default 3)
returns setof uuid
language sql
security definer
set search_path = ''
as $$
  with cand as (
    select x.id
      from (
        select p.id, p.created_at,
               row_number() over (partition by p.office_id order by p.created_at) as rn
          from public.publications p
         where p.ai_status in ('pending', 'error') and p.ai_attempts < p_tentativas and p.ativo
      ) x
     order by x.rn, x.created_at
     limit greatest(1, least(p_limite, 500)) * 3
  ),
  trava as (
    select p.id
      from public.publications p
      join cand on cand.id = p.id
     where p.ai_status in ('pending', 'error') and p.ai_attempts < p_tentativas
     for update of p skip locked
     limit greatest(1, least(p_limite, 500))
  )
  update public.publications p
     set ai_status = 'processing', ai_attempts = p.ai_attempts + 1, ai_processing_at = now()
    from trava
   where p.id = trava.id
  returning p.id;
$$;

revoke all on function public.reservar_publicacoes_ia(int, int) from public, anon, authenticated;
grant execute on function public.reservar_publicacoes_ia(int, int) to service_role;
