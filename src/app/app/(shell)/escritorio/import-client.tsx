"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Upload } from "lucide-react";
import { decodeBytes, parseCSV } from "@/lib/import/csv";
import { FIELDS, KIND_LABEL, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, type ImportKind, type Mapping, type PreviewResult, type PreviewStatus } from "@/lib/import/schema";
import { undoImport } from "../../_actions/escritorio";
import { confirmar } from "@/components/app/confirmar";

const STATUS_LABEL: Record<PreviewStatus, string> = { novo: "Entra", duplicado: "Já existe", erro: "Com erro" };
const STATUS_CLS: Record<PreviewStatus, string> = {
  novo: "border-brand/30 bg-brand-50 text-brand-700", duplicado: "border-line bg-sunken text-muted", erro: "border-danger/30 bg-danger-50 text-danger",
};

/** Mesmo limite de src/lib/import/xlsx.ts (MAX_XLSX_BYTES), que é só de servidor. */
const MAX_XLSX_UPLOAD = 2_000_000;

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function post(body: Record<string, unknown>) {
  const r = await fetch("/api/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, j };
}

export function ImportPanel() {
  const router = useRouter();
  const [kind, setKind] = useState<ImportKind>("clientes");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [criarClientes, setCriarClientes] = useState(true);
  const [prev, setPrev] = useState<(PreviewResult & { missing?: string }) | null>(null);
  const [filtro, setFiltro] = useState<PreviewStatus | "todos">("todos");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ batchId: string; created: number; clientsCreated: number; skipped: number } | null>(null);
  const [undoMsg, setUndoMsg] = useState<string | null>(null);
  const [sheetInfo, setSheetInfo] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const headers = useMemo(() => (file ? parseCSV(file.text, { maxRows: 1 })[0] ?? [] : []), [file]);

  const preview = (f: { name: string; text: string }, m: Mapping | null, k: ImportKind, cc: boolean) => {
    setErr(null); setDone(null); setUndoMsg(null);
    start(async () => {
      const { ok, j } = await post({ op: "preview", kind: k, fileName: f.name, text: f.text, mapping: m, criarClientes: cc });
      if (!ok) { setPrev(null); setErr(j.error ?? "Não foi possível ler a planilha."); return; }
      setPrev(j); setMapping(j.mapping); setFiltro(j.counts?.erro ? "erro" : "todos");
    });
  };

  const onFile = async (f: File | undefined) => {
    setErr(null); setPrev(null); setMapping(null); setDone(null);
    if (!f) { setFile(null); return; }
    if (/\.zip$/i.test(f.name)) { setFile(null); setErr("Backup do Astrea (.zip)? Use a seção “Vindo do Astrea?” logo abaixo."); return; }
    if (/\.(xls|ods|numbers)$/i.test(f.name)) { setFile(null); setErr("Lemos .xlsx e .csv. No Excel ou no LibreOffice: Arquivo › Salvar como › Pasta de trabalho do Excel (.xlsx) ou CSV."); return; }
    if (/\.xlsx$/i.test(f.name)) {
      if (f.size > MAX_XLSX_UPLOAD) { setFile(null); setErr("Planilha grande demais (até 2 MB). Divida em partes ou salve como CSV."); return; }
      const data = toBase64(await f.arrayBuffer());
      start(async () => {
        const { ok, j } = await post({ op: "xlsx", fileName: f.name, data });
        if (!ok || typeof j.text !== "string") { setFile(null); setErr(j.error ?? "Não conseguimos ler esta planilha."); return; }
        const loaded = { name: f.name, text: j.text as string };
        setFile(loaded);
        setSheetInfo(j.sheet ? `Lemos a primeira aba: ${j.sheet}.` : "Lemos a primeira aba da planilha.");
        preview(loaded, null, kind, criarClientes);
      });
      return;
    }
    if (f.size > MAX_IMPORT_BYTES) { setFile(null); setErr("Arquivo grande demais (até 3 MB). Divida em partes."); return; }
    const text = decodeBytes(await f.arrayBuffer());
    const loaded = { name: f.name, text };
    setFile(loaded);
    setSheetInfo(null);
    preview(loaded, null, kind, criarClientes);
  };

  const commit = () => {
    if (!file || !prev) return;
    setErr(null);
    start(async () => {
      const { ok, j } = await post({ op: "commit", kind, fileName: file.name, text: file.text, mapping, criarClientes });
      if (!ok) { setErr(j.error ?? "Não foi possível importar."); return; }
      setDone(j); setPrev(null); setFile(null); router.refresh();
    });
  };

  const rows = (prev?.rows ?? []).filter((r) => filtro === "todos" || r.status === filtro);
  const campos = FIELDS[kind];

  return (
    <div className="space-y-4">
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="label">O que você vai importar</legend>
        {(["clientes", "processos"] as ImportKind[]).map((k) => (
          <label key={k} className={`btn cursor-pointer border ${kind === k ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink hover:bg-sunken"}`}>
            <input type="radio" name="kind" className="sr-only" checked={kind === k}
              onChange={() => { setKind(k); setMapping(null); if (file) preview(file, null, k, criarClientes); }} />
            {KIND_LABEL[k]}
          </label>
        ))}
      </fieldset>

      <div className="rounded-[14px] border-2 border-dashed border-line-strong/30 bg-sheet/60 p-6 text-center">
        <Upload className="mx-auto text-muted" size={22} aria-hidden />
        <label htmlFor="imp-file" className="mt-2 block text-sm font-semibold">Escolha a planilha (.xlsx ou .csv)</label>
        <input id="imp-file" type="file" accept=".csv,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="mx-auto mt-2 block w-full max-w-full text-sm"
          onChange={(e) => onFile(e.target.files?.[0])} aria-describedby="imp-file-h" />
        <p id="imp-file-h" className="hint">Primeira linha com os títulos das colunas. No .xlsx, lemos a primeira aba. Até {MAX_IMPORT_ROWS.toLocaleString("pt-BR")} linhas. Nada é gravado antes de você confirmar.</p>
      </div>
      {sheetInfo && file && <p role="status" className="text-small text-muted">{sheetInfo}</p>}

      {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
      {pending && <p role="status" className="text-sm text-muted">Conferindo…</p>}

      {done && (
        <div role="status" className="card border-brand/40 bg-brand-50 p-4 text-sm">
          <p className="font-semibold">Importação concluída: {done.created} {kind === "clientes" ? "cliente(s)" : "processo(s)"}{done.clientsCreated ? ` e ${done.clientsCreated} cliente(s) novo(s)` : ""}.</p>
          {done.skipped > 0 && <p className="text-muted">{done.skipped} linha(s) ficaram de fora (repetidas ou com erro).</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-ghost" disabled={pending} onClick={async () => {
              if (!(await confirmar({ titulo: "Desfazer esta importação?", texto: "Tudo o que ela criou é apagado, inclusive o que foi editado depois.", ok: "Desfazer", perigo: true }))) return;
              start(async () => { const r = await undoImport(done.batchId); if (r.ok) { setUndoMsg(`Desfeito: ${r.apagados} item(ns) apagados.`); setDone(null); router.refresh(); } else setUndoMsg(r.error); });
            }}>Desfazer importação</button>
          </div>
        </div>
      )}
      {undoMsg && <p role="status" className="text-sm">{undoMsg}</p>}

      {file && prev && (
        <section aria-labelledby="imp-map" className="card p-4">
          <h3 id="imp-map" className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Colunas</h3>
          <p className="text-sm text-muted">Reconhecemos as colunas pelos títulos. Confira e ajuste se precisar.</p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {campos.map((f) => (
              <div key={f.key}>
                <label className="label" htmlFor={`map-${f.key}`}>{f.label}{f.required && <span className="text-danger"> *</span>}</label>
                <select id={`map-${f.key}`} className="input" value={mapping?.[f.key] ?? ""} aria-invalid={prev.missing === f.key}
                  onChange={(e) => {
                    const m = { ...(mapping ?? {}), [f.key]: e.target.value === "" ? null : Number(e.target.value) };
                    setMapping(m); preview(file, m, kind, criarClientes);
                  }}>
                  <option value="">Não importar</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                </select>
                {f.hint && <p className="hint">{f.hint}</p>}
              </div>
            ))}
          </div>
          {kind === "processos" && (
            <label className="mt-3 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={criarClientes}
                onChange={(e) => { setCriarClientes(e.target.checked); preview(file, mapping, kind, e.target.checked); }} />
              <span>Cadastrar clientes que ainda não existem (pelo nome na coluna Cliente)</span>
            </label>
          )}
        </section>
      )}

      {file && prev && !prev.missing && (
        <section aria-labelledby="imp-prev" className="card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="imp-prev" className="mr-auto font-display text-[1.0625rem] font-semibold leading-6 text-ink">Prévia · {prev.total} linha(s)</h3>
            {(["todos", "novo", "duplicado", "erro"] as const).map((s) => (
              <button key={s} type="button" aria-pressed={filtro === s} onClick={() => setFiltro(s)}
                className={`badge cursor-pointer ${filtro === s ? "border-ink bg-ink text-sheet" : "border-line"}`}>
                {s === "todos" ? `Todas (${prev.total})` : `${STATUS_LABEL[s]} (${prev.counts[s]})`}
              </button>
            ))}
          </div>
          {kind === "processos" && prev.clientesNovos > 0 && <p className="mt-2 text-sm text-ink-2">{prev.clientesNovos} cliente(s) novo(s) serão cadastrados.</p>}
          <div className="relative mt-3 max-h-96 overflow-auto rounded-lg border border-line">
            <table className="data-table">
              <thead className="sticky top-0 z-[1]"><tr><th scope="col" className="px-3 py-2">Linha</th><th scope="col" className="px-3 py-2">Item</th><th scope="col" className="px-3 py-2">Situação</th></tr></thead>
              <tbody>
                {rows.slice(0, 500).map((r) => (
                  <tr key={r.line}>
                    <td className="mono p-2 text-xs text-muted">{r.line}</td>
                    <td className="break-words p-2 [overflow-wrap:anywhere]"><span className="font-medium">{r.label}</span>{r.sub && <span className="block text-small font-normal text-muted">{r.sub}</span>}</td>
                    <td className="p-2"><span className={`badge ${STATUS_CLS[r.status]}`}>{STATUS_LABEL[r.status]}</span>{r.msg && <span className="block text-small font-normal text-muted">{r.msg}</span>}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={3} className="p-4 text-center text-muted">Nenhuma linha neste filtro.</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > 500 && <p className="hint">Mostrando as 500 primeiras.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" disabled={pending || !prev.counts.novo} onClick={commit}>
              {pending ? "Importando…" : prev.counts.novo ? `Importar ${prev.counts.novo} ${kind === "clientes" ? "cliente(s)" : "processo(s)"}` : "Nada novo para importar"}
            </button>
            <p className="text-small text-muted">Linhas repetidas ou com erro ficam de fora. Dá para desfazer por 7 dias.</p>
          </div>
        </section>
      )}
      {file && prev?.missing && <p role="alert" className="text-sm text-danger">Indique a coluna de {campos.find((c) => c.key === prev.missing)?.label} para ver a prévia.</p>}
    </div>
  );
}

export function UndoImportButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending}
        onClick={async () => {
          if (!(await confirmar({ titulo: "Desfazer esta importação?", texto: "Tudo o que ela criou é apagado, inclusive o que foi editado depois.", ok: "Desfazer", perigo: true }))) return;
          setErr(null); start(async () => { const r = await undoImport(id); if (r.ok) router.refresh(); else setErr(r.error); });
        }}>
        {pending ? "Desfazendo…" : "Desfazer"}
      </button>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
    </span>
  );
}
