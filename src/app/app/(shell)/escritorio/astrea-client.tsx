"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Archive } from "lucide-react";
import { lerBackupAstrea, ERRO_ZIP, MAX_ASTREA_BYTES, type BackupAstrea, type ParteImport } from "@/lib/import/astrea";
import { inflateNoNavegador, navegadorDescompacta, ZipError } from "@/lib/import/zip";
import { KIND_LABEL, type ImportKind, type PreviewResult, type PreviewStatus } from "@/lib/import/schema";
import { undoImport } from "../../_actions/escritorio";
import { zipUmArquivo } from "./zip-store";
import { confirmar } from "@/components/app/confirmar";

/** Mesma cota de gravações por hora da rota /api/import para partes do Astrea. */
const LIMITE_HORA = 60;

const STATUS_LABEL: Record<PreviewStatus, string> = { novo: "Entra", duplicado: "Já existe", erro: "Com erro" };
const STATUS_CLS: Record<PreviewStatus, string> = {
  novo: "border-brand/30 bg-brand-50 text-brand-700", duplicado: "border-line bg-sunken text-muted", erro: "border-danger/30 bg-danger-50 text-danger",
};

type Estado = {
  prev?: PreviewResult & { missing?: string };
  done?: { batchId: string; created: number; clientsCreated: number; skipped: number };
  desfeito?: string;
  err?: string;
};

async function post(body: Record<string, unknown>) {
  const r = await fetch("/api/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}

/**
 * Importação do backup do Astrea (.zip): abre o arquivo no navegador (ou no servidor, se o navegador não souber),
 * acha as planilhas de contatos e de processos e usa a mesma prévia, gravação e desfazer da importação de planilha.
 */
export function AstreaImport() {
  const router = useRouter();
  const [lendo, setLendo] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [backup, setBackup] = useState<(BackupAstrea & { arquivo: string }) | null>(null);
  const [estado, setEstado] = useState<Record<string, Estado>>({});
  const [ativa, setAtiva] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [limite, setLimite] = useState(false);

  const set = (k: string, e: Estado) => setEstado((s) => ({ ...s, [k]: e }));

  const onFile = async (f: File | undefined) => {
    setErr(null); setBackup(null); setEstado({}); setAtiva(null); setLimite(false);
    if (!f) return;
    const xlsx = /\.xlsx$/i.test(f.name);
    if (!/\.zip$/i.test(f.name) && !xlsx) { setErr("Escolha o arquivo .zip do backup, sem descompactar, ou uma planilha .xlsx do Astrea."); return; }
    if (f.size > MAX_ASTREA_BYTES) { setErr(ERRO_ZIP["too-big"]); return; }
    setLendo(true);
    try {
      let r: BackupAstrea;
      if (navegadorDescompacta()) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // planilha avulsa: embrulha num .zip sem compressão e usa o mesmo leitor do backup
        r = await lerBackupAstrea(xlsx ? zipUmArquivo(f.name, bytes) : bytes, inflateNoNavegador);
      } else {
        const corpo = xlsx ? new Blob([zipUmArquivo(f.name, new Uint8Array(await f.arrayBuffer())) as BlobPart], { type: "application/zip" }) : f;
        const res = await fetch("/api/import/astrea", { method: "POST", headers: { "content-type": "application/zip" }, body: corpo });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) { setErr(j.error ?? "Não conseguimos ler este backup."); return; }
        r = j as BackupAstrea;
      }
      if (!r.planilhas.some((p) => p.kind)) setErr("Não achamos planilhas de contatos nem de processos neste .zip.");
      setBackup({ ...r, arquivo: f.name });
    } catch (e) {
      const code = e instanceof ZipError ? e.message : "";
      setErr(ERRO_ZIP[code] ?? "Não conseguimos ler este backup. Confira se é o .zip exportado pelo Astrea.");
    } finally {
      setLendo(false);
    }
  };

  const nomeArquivo = (p: ParteImport) => `Astrea: ${p.nome}`.slice(0, 120);

  const conferir = (k: string, kind: ImportKind, p: ParteImport) => {
    setAtiva(k);
    start(async () => {
      const { ok, status, j } = await post({ op: "preview", kind, fileName: nomeArquivo(p), text: p.text, criarClientes: true, origem: "astrea" });
      if (status === 429) setLimite(true);
      set(k, ok ? { prev: j } : { err: j.error ?? "Não foi possível conferir." });
    });
  };
  const importar = (k: string, kind: ImportKind, p: ParteImport) => {
    start(async () => {
      const { ok, status, j } = await post({ op: "commit", kind, fileName: nomeArquivo(p), text: p.text, criarClientes: true, origem: "astrea" });
      if (status === 429) setLimite(true);
      set(k, ok ? { done: j } : { ...estado[k], err: j.error ?? "Não foi possível importar." });
      if (ok) router.refresh();
    });
  };
  const desfazer = async (k: string, batchId: string) => {
    if (!(await confirmar({ titulo: "Desfazer esta importação?", texto: "Tudo o que ela criou é apagado, inclusive o que foi editado depois.", ok: "Desfazer", perigo: true }))) return;
    start(async () => {
      const r = await undoImport(batchId);
      set(k, r.ok ? { desfeito: `Desfeito: ${r.apagados} item(ns) apagados.` } : { ...estado[k], err: r.error });
      if (r.ok) router.refresh();
    });
  };

  // Partes que ainda não foram importadas (para retomar depois, se a cota da hora acabar).
  const pendentes = (backup?.planilhas ?? []).flatMap((pl) => pl.kind
    ? pl.partes.flatMap((p, i) => (estado[`${pl.arquivo}#${i}`]?.done ? [] : [pl.partes.length > 1 ? `${pl.arquivo} (parte ${i + 1})` : pl.arquivo]))
    : []);
  const totalPartes = (backup?.planilhas ?? []).reduce((s, pl) => s + (pl.kind ? pl.partes.length : 0), 0);

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border-2 border-dashed border-line-strong/30 bg-sheet/60 p-6 text-center">
        <Archive className="mx-auto text-muted" size={22} aria-hidden />
        <label htmlFor="astrea-file" className="mt-2 block text-sm font-semibold">Escolha o backup do Astrea (.zip ou .xlsx, até 30 MB)</label>
        <input id="astrea-file" type="file" accept=".zip,.xlsx,application/zip,application/x-zip-compressed,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mx-auto mt-2 block w-full max-w-full text-sm"
          onChange={(e) => onFile(e.target.files?.[0])} aria-describedby="astrea-file-h" disabled={lendo} />
        <p id="astrea-file-h" className="hint">O arquivo é aberto aqui no seu navegador. Nada é gravado antes de você conferir e confirmar cada planilha.</p>
      </div>
      {lendo && <p role="status" className="text-sm text-muted">Abrindo o backup…</p>}
      {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}

      {backup && (
        <section aria-labelledby="astrea-achados" className="space-y-3">
          <h3 id="astrea-achados" className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">O que achamos em {backup.arquivo}</h3>
          <p className="text-sm text-ink-2">Importe primeiro os contatos e depois os processos: assim cada processo já se liga ao cliente certo.</p>
          {totalPartes > LIMITE_HORA && (
            <p className="rounded-lg bg-sunken px-3 py-2 text-small text-ink-2">Este backup tem {totalPartes} partes. Dá para importar até {LIMITE_HORA} partes por hora; o que faltar fica para depois. Esta tela mostra o que ainda não entrou.</p>
          )}
          {limite && pendentes.length > 0 && (
            <div role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-small text-danger">
              <p className="font-semibold">Chegamos ao limite de importações desta hora.</p>
              <p className="mt-1">O que já entrou está salvo. Volte daqui a uma hora, abra o mesmo backup e importe só o que falta ({pendentes.length}): as linhas que já existem aparecem como repetidas e não entram de novo.</p>
              <ul className="mt-1 list-disc pl-5">{pendentes.slice(0, 30).map((n) => <li key={n} className="[overflow-wrap:anywhere]">{n}</li>)}</ul>
              {pendentes.length > 30 && <p>e mais {pendentes.length - 30}.</p>}
            </div>
          )}
          <ul className="space-y-3">
            {backup.planilhas.map((pl) => (
              <li key={pl.arquivo} className="card p-4 text-sm">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{pl.arquivo}</span>
                  {pl.kind
                    ? <span className="badge border-brand/30 bg-brand-50 text-brand-700">{KIND_LABEL[pl.kind]} · {pl.linhas} linha(s)</span>
                    : <span className="badge border-line bg-sunken text-muted">Não entra</span>}
                </div>
                {pl.motivo && <p className="mt-1 text-small text-muted">{pl.motivo}</p>}
                {pl.aviso && <p className="mt-1 rounded-lg bg-sunken px-2 py-1 text-small text-ink-2">{pl.aviso}</p>}
                {pl.colunas.length > 0 && <p className="mt-1 text-small text-muted">Colunas reconhecidas: {pl.colunas.join(", ")}.</p>}
                {pl.kind && pl.partes.map((p, i) => {
                  const k = `${pl.arquivo}#${i}`;
                  const st = estado[k] ?? {};
                  const kind = pl.kind as ImportKind;
                  return (
                    <div key={k} className="mt-3 rounded-lg border border-line p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mr-auto text-xs text-ink-2">{pl.partes.length > 1 ? `Parte ${i + 1} de ${pl.partes.length} · ` : ""}{p.linhas} linha(s)</span>
                        {!st.done && !st.desfeito && (
                          <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending} onClick={() => conferir(k, kind, p)}>
                            {pending && ativa === k && !st.prev ? "Conferindo…" : st.prev ? "Conferir de novo" : "Conferir"}
                          </button>
                        )}
                      </div>
                      {st.err && <p role="alert" className="mt-2 text-small text-danger">{st.err}</p>}
                      {st.prev && !st.done && (
                        st.prev.missing
                          ? <p role="alert" className="mt-2 text-small text-danger">Faltou uma coluna obrigatória nesta planilha. Exporte de novo pelo Astrea com todas as colunas.</p>
                          : <Previa prev={st.prev} kind={kind} pending={pending} onImportar={() => importar(k, kind, p)} />
                      )}
                      {st.done && (
                        <div role="status" className="mt-2 rounded-lg bg-brand-50 p-3 text-xs">
                          <p className="font-semibold">Importado: {st.done.created} {kind === "clientes" ? "cliente(s)" : "processo(s)"}{st.done.clientsCreated ? ` e ${st.done.clientsCreated} cliente(s) novo(s)` : ""}.</p>
                          {st.done.skipped > 0 && <p className="text-muted">{st.done.skipped} linha(s) ficaram de fora (repetidas ou com erro).</p>}
                          <button type="button" className="btn-ghost mt-2 px-3 py-1.5 text-small" disabled={pending} onClick={() => desfazer(k, st.done!.batchId)}>Desfazer esta parte</button>
                        </div>
                      )}
                      {st.desfeito && <p role="status" className="mt-2 text-small">{st.desfeito}</p>}
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
          {backup.ignorados.length > 0 && (
            <details className="text-small text-muted">
              <summary className="cursor-pointer">{backup.ignorados.length} arquivo(s) que não são planilha ficaram de fora (documentos, PDFs, imagens)</summary>
              <ul className="mt-1 list-disc pl-5">{backup.ignorados.slice(0, 50).map((n) => <li key={n} className="[overflow-wrap:anywhere]">{n}</li>)}</ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

function Previa({ prev, kind, pending, onImportar }: { prev: PreviewResult; kind: ImportKind; pending: boolean; onImportar: () => void }) {
  const [filtro, setFiltro] = useState<PreviewStatus | "todos">(prev.counts.erro ? "erro" : "todos");
  const rows = prev.rows.filter((r) => filtro === "todos" || r.status === filtro);
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        {(["todos", "novo", "duplicado", "erro"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={filtro === s} onClick={() => setFiltro(s)}
            className={`badge cursor-pointer ${filtro === s ? "border-ink bg-ink text-sheet" : "border-line"}`}>
            {s === "todos" ? `Todas (${prev.total})` : `${STATUS_LABEL[s]} (${prev.counts[s]})`}
          </button>
        ))}
      </div>
      {kind === "processos" && prev.clientesNovos > 0 && <p className="mt-2 text-small text-ink-2">{prev.clientesNovos} cliente(s) que não achamos serão cadastrados pelo nome.</p>}
      <div className="relative mt-2 max-h-72 overflow-auto rounded-lg border border-line">
        <table className="data-table text-small">
          <thead className="sticky top-0 z-[1]"><tr><th scope="col" className="px-3 py-2">Linha</th><th scope="col" className="px-3 py-2">Item</th><th scope="col" className="px-3 py-2">Situação</th></tr></thead>
          <tbody>
            {rows.slice(0, 300).map((r) => (
              <tr key={r.line}>
                <td className="mono p-2 text-muted">{r.line}</td>
                <td className="p-2 [overflow-wrap:anywhere]"><span className="font-medium">{r.label}</span>{r.sub && <span className="block text-muted">{r.sub}</span>}</td>
                <td className="p-2"><span className={`badge ${STATUS_CLS[r.status]}`}>{STATUS_LABEL[r.status]}</span>{r.msg && <span className="block text-muted">{r.msg}</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={3} className="p-3 text-center text-muted">Nenhuma linha neste filtro.</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > 300 && <p className="hint">Mostrando as 300 primeiras.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={pending || !prev.counts.novo} onClick={onImportar}>
          {pending ? "Importando…" : prev.counts.novo ? `Importar ${prev.counts.novo} ${kind === "clientes" ? "cliente(s)" : "processo(s)"}` : "Nada novo para importar"}
        </button>
        <p className="text-small text-muted">Repetidos e linhas com erro ficam de fora. Dá para desfazer por 7 dias.</p>
      </div>
    </div>
  );
}
