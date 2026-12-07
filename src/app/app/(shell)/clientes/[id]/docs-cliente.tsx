"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { FileText, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { confirmar } from "@/components/app/confirmar";
import { deleteClientDocumentV2 } from "../../../_actions/clientes";
import { DOC_ACEITA, DOC_BUCKET, DOC_COTA_BYTES, DOC_MAX_BYTES, tamanhoLegivel, tipoPelaExtensao } from "../regras";

export type DocCliente = { id: string; name: string; mime: string; size_bytes: number; created_at: string; created_by: string | null };

const dataBR = (ts: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ts));

async function erroDe(res: Response, padrao: string) {
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return j?.error ?? padrao;
}

/** Envia um arquivo: o servidor prepara a URL assinada, o navegador manda direto ao Storage e o servidor confere. */
async function enviar(clientId: string, file: File): Promise<string | null> {
  if (!file.size) return `${file.name}: arquivo vazio.`;
  if (file.size > DOC_MAX_BYTES) return `${file.name}: maior que 30 MB.`;
  if (!tipoPelaExtensao(file.name)) return `${file.name}: envie PDF, imagem (JPG, PNG, HEIC), Word, Excel ou texto.`;
  const url = `/app/clientes/${clientId}/documentos`;
  try {
    const prep = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ etapa: "url", name: file.name, size: file.size }) });
    if (!prep.ok) return `${file.name}: ${await erroDe(prep, "não foi possível preparar o envio.")}`;
    const { path, token, contentType } = (await prep.json()) as { path: string; token: string; contentType: string };
    const up = await createClient().storage.from(DOC_BUCKET).uploadToSignedUrl(path, token, file, { contentType });
    if (up.error) return `${file.name}: não foi possível enviar. Tente de novo.`;
    const conf = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ etapa: "confirmar", path, name: file.name }) });
    if (!conf.ok) return `${file.name}: ${await erroDe(conf, "não foi possível guardar.")}`;
    return null;
  } catch {
    return `${file.name}: falha de conexão.`;
  }
}

/** Aba Documentos: envio (botão ou arrastar), lista com abrir/apagar e o espaço usado pelo escritório. */
export function DocumentosCliente({ clientId, docs, usado, podeEnviar, gerirOutros, userId, indisponivel = false }: {
  clientId: string; docs: DocCliente[]; usado: number; podeEnviar: boolean;
  /** Pode remover documento enviado por outra pessoa (documento.gerir_outros). */
  gerirOutros: boolean; userId: string; indisponivel?: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erros, setErros] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const uid = useId();
  const pct = Math.min(100, Math.round((usado / DOC_COTA_BYTES) * 1000) / 10);

  const enviarTodos = async (files: File[]) => {
    if (!files.length) return;
    setErros([]);
    const falhas: string[] = [];
    for (const f of files) {
      setEnviando(f.name);
      const e = await enviar(clientId, f);
      if (e) falhas.push(e);
    }
    setEnviando(null);
    setErros(falhas);
    if (input.current) input.current.value = "";
    router.refresh();
  };

  return (
    <section aria-labelledby={`${uid}-t`} className="space-y-4">
      <h2 id={`${uid}-t`} className="text-overline text-ink-2">Documentos do cliente{docs.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {docs.length}</span> : null}</h2>
      {indisponivel && <p className="hint">Os documentos ficam disponíveis depois da atualização do banco.</p>}
      {podeEnviar && !indisponivel && (
        <div
          onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
          onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); if (!enviando) void enviarTodos([...e.dataTransfer.files]); }}
          className={`card flex flex-wrap items-center gap-4 border-dashed p-5 transition-quick ${arrastando ? "border-brand bg-brand-50" : ""}`}>
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-sunken text-ink-2"><Upload size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-ui font-semibold text-ink">Enviar arquivo</p>
            <p id={`${uid}-h`} className="hint">PDF, imagem (JPG, PNG, HEIC), Word, Excel ou texto, até 30 MB. Arraste para cá ou escolha no computador.</p>
          </div>
          <input ref={input} id={`${uid}-f`} type="file" multiple accept={DOC_ACEITA} className="sr-only" aria-describedby={`${uid}-h`}
            onChange={(e) => void enviarTodos([...(e.currentTarget.files ?? [])])} disabled={!!enviando} />
          <label htmlFor={`${uid}-f`} className={`btn-ghost cursor-pointer has-[:focus-visible]:outline-2 ${enviando ? "pointer-events-none opacity-60" : ""}`}>
            {enviando ? "Enviando…" : "Escolher arquivo"}
          </label>
          {enviando && <p role="status" className="basis-full text-small text-muted">Enviando {enviando}…</p>}
          {erros.length > 0 && <ul role="alert" className="basis-full space-y-0.5 text-small text-danger">{erros.map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
      )}
      {docs.length ? (
        <ul className="card divide-y divide-line">
          {docs.map((d) => (
            <li key={d.id} className="flex min-h-11 items-center gap-3 px-5 py-3">
              <FileText size={16} aria-hidden className="shrink-0 text-muted" />
              <a href={`/app/clientes/${clientId}/documentos?doc=${d.id}`} className="min-w-0 flex-1 truncate text-ui text-ink hover:underline" title={d.name}>{d.name}</a>
              <span className="whitespace-nowrap text-caption text-muted"><span className="font-mono tabular-nums">{tamanhoLegivel(d.size_bytes)}</span> · <span className="font-mono tabular-nums">{dataBR(d.created_at)}</span></span>
              {((podeEnviar && d.created_by === userId) || gerirOutros) && (
                <button type="button" className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-danger" aria-label={`Apagar ${d.name}`} disabled={pending}
                  onClick={async () => {
                    if (!(await confirmar(`Apagar "${d.name}"? O arquivo sai do sistema.`))) return;
                    start(async () => {
                      const r = await deleteClientDocumentV2(d.id).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
                      if (!r.ok) setErros([r.error]); else router.refresh();
                    });
                  }}>
                  <Trash2 size={15} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : !indisponivel ? (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-5 font-voice text-[0.9375rem] leading-6">Nenhum documento deste cliente ainda. Procuração, contrato de honorários e o que ele mandar ficam guardados aqui.</p>
      ) : null}
      {!indisponivel && (
        <div>
          <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuemin={0} aria-valuemax={DOC_COTA_BYTES} aria-valuenow={usado}
            aria-label="Espaço usado pelo escritório" aria-valuetext={`${tamanhoLegivel(usado)} de ${tamanhoLegivel(DOC_COTA_BYTES)}`}>
            <div className={`h-full rounded-full ${pct >= 90 ? "bg-danger" : "bg-brand"}`} style={{ width: `${Math.max(pct, usado ? 1 : 0)}%` }} />
          </div>
          <p className="hint mt-1.5"><span className="font-mono tabular-nums">{tamanhoLegivel(usado)}</span> de <span className="font-mono tabular-nums">{tamanhoLegivel(DOC_COTA_BYTES)}</span> usados pelo escritório.</p>
        </div>
      )}
    </section>
  );
}
