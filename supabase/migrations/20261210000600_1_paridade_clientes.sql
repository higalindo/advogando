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
