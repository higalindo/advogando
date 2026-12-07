import Link from "@/components/link";
import { ListPlus, Plus } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { ImportPanel, UndoImportButton } from "../import-client";
import { AstreaImport } from "../astrea-client";
import { quando, NEGADO, type EscCtx } from "./types";

type Batch = { id: string; kind: string; file_name: string | null; total: number; created_count: number; clients_created: number; skipped: number; created_at: string; undone_at: string | null; created_by: string | null };

export async function ImportacaoTab({ ctx }: { ctx: EscCtx }) {
  const { office, perms } = ctx;
  if (!perms.has("dados.importar")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const admin = createAdminClient();
  const { data, error } = await admin.from("import_batches").select("id, kind, file_name, total, created_count, clients_created, skipped, created_at, undone_at, created_by")
    .eq("office_id", office.id).order("created_at", { ascending: false }).limit(10);
  const batches = (data ?? []) as Batch[];
  const ids = [...new Set(batches.map((b) => b.created_by).filter((x): x is string => !!x))];
  const { data: ppl } = ids.length ? await admin.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] as { id: string; full_name: string | null; email: string }[] };
  const nome = (id: string | null) => { const p = (ppl ?? []).find((x) => x.id === id); return p?.full_name || p?.email || "—"; };
  const semanaAtras = Date.now() - 7 * 86_400_000;
  const podeDesfazerLote = perms.has("importacao.desfazer");

  return (
    // Duas colunas independentes: os cartões da esquerda ficam com a altura do próprio conteúdo
    // (antes, as linhas da grade esticavam para acompanhar a coluna da direita e sobrava espaço em branco).
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-6">
      <div className="card p-5">
        <h2 className="text-heading text-ink">Importar planilha</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Você confere tudo antes de gravar.</p>
        <p className="mt-2 text-sm text-ink-2">Traga clientes ou processos de outro sistema ou de uma planilha (.xlsx ou .csv). Você confere a prévia antes de gravar e pode desfazer por 7 dias.</p>
        {error ? <p role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn-50 p-3 text-sm text-ink">A importação fica disponível após a atualização do banco.</p> : <div className="mt-4"><ImportPanel /></div>}
      </div>
      {perms.has("processo.criar") && <div className="card flex flex-wrap items-center gap-3 p-5 text-sm">
        <ListPlus size={22} strokeWidth={1.5} className="text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-heading text-ink">Cadastrar vários processos</h2>
          <p className="mt-0.5 text-ink-2">Só tem os números? Cole a lista (um por linha) e o app busca os dados de cada processo.</p>
        </div>
        <Link className="btn-ghost inline-flex items-center gap-1.5" href="/app/processos?varios=1"><Plus size={14} aria-hidden />Cadastrar vários</Link>
      </div>}
      <div className="card p-5">
        <h2 className="text-heading text-ink">Vindo do Astrea? Traga o backup inteiro</h2>
        <p className="mt-1 text-sm text-ink-2">Envie o arquivo .zip do backup como ele veio. Achamos sozinhos as planilhas de contatos e de processos, mostramos a prévia de cada uma e você confirma.</p>
        <details className="mt-3 rounded-lg border border-line px-3 py-2 text-sm">
          <summary className="cursor-pointer py-1 font-semibold text-ink">Como gerar o backup no Astrea</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-2">
            <li>Entre no Astrea com um usuário administrador da conta.</li>
            <li>Vá em <span className="font-semibold">Administração › Escritório › Manutenção de conta</span> e clique em <span className="font-semibold">Exportar os dados</span>.</li>
            <li>O Astrea manda um e-mail com o link do arquivo .zip quando ele fica pronto.</li>
            <li>Baixe o .zip e envie aqui do jeito que veio, sem abrir nem descompactar.</li>
            <li>Importe primeiro os contatos, depois os processos.</li>
          </ol>
          <p className="mt-2 text-small text-muted">Os nomes das telas no Astrea podem mudar. Se não achar a opção, o suporte deles gera o backup.</p>
        </details>
        <details className="mt-2 rounded-lg border border-line px-3 py-2 text-sm">
          <summary className="cursor-pointer py-1 font-semibold text-ink">Prefere trazer só os processos?</summary>
          <p className="mt-2 text-ink-2">No Astrea, abra a lista de processos, use a opção de exportar para Excel e envie a planilha .xlsx aqui embaixo (ou na importação de planilha acima). Os contatos ligados entram como clientes.</p>
        </details>
        {error ? null : <div className="mt-4"><AstreaImport /></div>}
      </div>
      </div>
      <div className="space-y-4">
        <div className="card p-5 text-sm">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">O que entra</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
            <li>Clientes: nome, CPF/CNPJ (validado), e-mail, telefone, observações e, se houver a coluna, tipo de pessoa, RG, estado civil, profissão, nacionalidade e endereço.</li>
            <li>Processos: número CNJ (validado), cliente, tribunal, classe, vara, polo, situação, área, valor da causa, observações.</li>
            <li>Do Astrea: contatos e processos. Pasta, parte contrária, responsável, data de distribuição e etiquetas vão para as observações do processo.</li>
            <li>Processos já cadastrados e clientes repetidos ficam de fora.</li>
            <li>Publicações que já chegaram do mesmo processo são ligadas a ele.</li>
          </ul>
          <h3 className="mt-4 font-display text-[1.0625rem] font-semibold leading-6 text-ink">O que não entra</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
            <li>Prazos, agenda, tarefas, atendimentos, andamentos e financeiro (inclusive do Astrea). Os prazos nascem das publicações; o resto, cadastre no app.</li>
            <li>Documentos, PDFs e imagens do backup.</li>
            <li>Usuários e permissões do outro sistema (convide a equipe em Escritório › Equipe e acessos).</li>
            <li>Outras abas do .xlsx (só a primeira é lida), fórmulas (vale o último valor salvo) e arquivos .xls antigos.</li>
          </ul>
          <p className="mt-3 text-small text-muted">Só tem a lista de números? Use <Link className="underline" href="/app/processos">Processos › Cadastrar vários</Link> e cole.</p>
        </div>
        {batches.length > 0 && (
          <section aria-labelledby="h-lotes" className="card p-5 text-sm">
            <h3 id="h-lotes" className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Importações recentes</h3>
            <ul className="mt-2 divide-y divide-line">
              {batches.map((b) => {
                const podeDesfazer = !b.undone_at && new Date(b.created_at).getTime() > semanaAtras && b.created_count + b.clients_created > 0;
                return (
                  <li key={b.id} className="flex items-start gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink">{b.kind === "clientes" ? "Clientes" : "Processos"} · <span className="font-mono tabular-nums">{b.created_count}</span> criado(s){b.clients_created ? <> + <span className="font-mono tabular-nums">{b.clients_created}</span> cliente(s)</> : ""}</p>
                      <p className="truncate text-small text-muted" title={b.file_name ?? undefined}>{b.file_name ?? "planilha"} · <span className="font-mono tabular-nums">{quando(b.created_at)}</span> · {nome(b.created_by)}</p>
                      {b.undone_at && <p className="text-small text-muted">Desfeita em <span className="font-mono tabular-nums">{quando(b.undone_at)}</span></p>}
                    </div>
                    {podeDesfazer && podeDesfazerLote && <UndoImportButton id={b.id} />}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
