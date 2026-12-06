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
