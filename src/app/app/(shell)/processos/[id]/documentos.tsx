"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { prepararEnvioDocumento, confirmarDocumento, apagarDocumento } from "../../../_actions/processos";
import { useConfirmacao } from "../modal";

/** apagavel: o próprio com "documento.enviar", ou de outra pessoa com "documento.gerir_outros" (o servidor confere de novo). */
export type DocFicha = { id: string; name: string; size_bytes: number; created_at: string; autor: string | null; apagavel: boolean };

const COTA = 5 * 1024 ** 3;
const tamanho = (b: number) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`
  : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const dia = (ts: string) => new Date(ts).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * Documentos do processo: arrastar e soltar (ou escolher) até 30 MB por arquivo; o arquivo vai direto
 * do navegador ao Storage por URL assinada e depois é registrado. Em lg: envio e armazenamento à esquerda,
 * tabela (Nome, Tamanho, Enviado em, Por) à direita. No celular, uma coluna com lista.
 */
export function DocumentosDoProcesso({ processId, docs, usados, podeEditar, indisponivel }: {
  processId: string; docs: DocFicha[]; usados: number; podeEditar: boolean; indisponivel: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { perguntar, dialogo } = useConfirmacao();

  const enviar = async (arquivos: File[]) => {
    setErro(null); setOk(null);
    let feitos = 0;
    for (const f of arquivos.slice(0, 10)) {
      setEnviando(f.name);
      const p = await prepararEnvioDocumento(processId, { nome: f.name, tamanho: f.size });
      if (!p.ok) { setErro(`${f.name}: ${p.error}`); break; }
      const { error } = await createClient().storage.from("processos-documentos").uploadToSignedUrl(p.path, p.token, f, { contentType: p.contentType });
      if (error) { setErro(`${f.name}: o envio falhou. Tente de novo.`); break; }
      const c = await confirmarDocumento(processId, { path: p.path, nome: f.name });
      if (!c.ok) { setErro(`${f.name}: ${c.error}`); break; }
      feitos++;
    }
    setEnviando(null);
    if (feitos) { setOk(`${feitos} documento${feitos === 1 ? " enviado" : "s enviados"}.`); start(() => router.refresh()); }
  };

  if (indisponivel) {
    return <p className="rounded-[14px] border border-dashed border-line px-5 py-6 text-small text-muted">Os documentos do processo ficam disponíveis depois da atualização do banco.</p>;
  }

  const apagar = async (d: DocFicha) => {
    const sim = await perguntar({ titulo: "Apagar este documento?", texto: <>&quot;{d.name}&quot; sai do processo e do armazenamento. Não dá para desfazer.</>, confirmar: "Apagar", perigo: true });
    if (!sim) return;
    setErro(null); setOk(null);
    start(async () => { const r = await apagarDocumento(d.id); if (!r.ok) setErro(r.error); else { setOk("Documento apagado."); router.refresh(); } });
  };
  const abrir = (d: DocFicha) => `/app/processos/${processId}/documentos?doc=${d.id}`;
  const acoes = (d: DocFicha) => (
    <span className="flex shrink-0 items-center justify-end gap-1">
      <a href={`${abrir(d)}&baixar=1`} className="btn-ghost px-2.5" aria-label={`Baixar ${d.name}`}><Download size={14} aria-hidden /></a>
      {d.apagavel && (
        <button type="button" className="btn-ghost px-2.5 text-danger" aria-label={`Apagar ${d.name}`} disabled={pending} onClick={() => void apagar(d)}>
          <Trash2 size={14} aria-hidden />
        </button>
      )}
    </span>
  );
  const pct = Math.min(100, (usados / COTA) * 100);

  return (
    <section aria-labelledby="docs-t" className="space-y-4">
      <div>
        <h2 id="docs-t" className="text-overline text-ink-2">Documentos{docs.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {docs.length}</span> : null}</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">Petições, procurações e provas deste processo, num lugar só.</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 [&>*]:min-w-0 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6">
        <div className="space-y-3">
          {podeEditar && (
            <div
              onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
              onDragLeave={() => setArrastando(false)}
              onDrop={(e) => { e.preventDefault(); setArrastando(false); if (!enviando) void enviar([...e.dataTransfer.files]); }}
              className={`flex flex-col items-center gap-2 rounded-[14px] border-2 border-dashed px-5 py-5 text-center ${arrastando ? "border-brand bg-brand-50" : "border-line bg-canvas/40"}`}>
              <Upload size={20} aria-hidden className="text-brand-700" />
              <p className="text-ui text-ink">Arraste arquivos para cá ou</p>
              <button type="button" className="btn-ghost" disabled={!!enviando} onClick={() => input.current?.click()}>Escolher arquivos</button>
              <p className="hint">PDF, imagem, Word, Excel ou texto · até 30 MB cada</p>
              <input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden
                accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv"
                onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) void enviar(fs); }} />
            </div>
          )}
          <p role="status" className="text-small text-brand empty:hidden [overflow-wrap:anywhere]">{enviando ? `Enviando ${enviando}…` : pending ? "Atualizando…" : ok ?? ""}</p>
          {erro && <p role="alert" className="text-small text-danger [overflow-wrap:anywhere]">{erro}</p>}
          <div className="card space-y-2 px-4 py-3.5">
            <p className="eyebrow">Armazenamento</p>
            <p className="text-caption text-muted"><span className="font-mono tabular-nums text-ink">{tamanho(usados)}</span> de 5,0 GB usados pelo escritório</p>
            <div role="progressbar" aria-label="Armazenamento usado pelo escritório" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}
              className="h-1.5 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-brand" style={{ width: `${pct}%` }} /></div>
          </div>
        </div>

        <div className="min-w-0">
          {docs.length ? (
            <>
              <ul className="card divide-y divide-line lg:hidden">
                {docs.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <FileText size={16} aria-hidden className="shrink-0 text-ink-2" />
                    <span className="min-w-0 flex-1">
                      <a href={abrir(d)} target="_blank" rel="noopener" className="block truncate text-ui font-medium text-ink hover:underline">{d.name}</a>
                      <span className="text-caption text-muted"><span className="font-mono">{tamanho(d.size_bytes)}</span> · {dia(d.created_at)}{d.autor ? ` · ${d.autor}` : ""}</span>
                    </span>
                    {acoes(d)}
                  </li>
                ))}
              </ul>
              <div className="card relative hidden max-w-full overflow-x-auto lg:block">
                <table className="data-table">
                  <caption className="sr-only">Documentos do processo</caption>
                  <thead>
                    <tr>
                      <th scope="col">Nome</th>
                      <th scope="col" className="text-right">Tamanho</th>
                      <th scope="col">Enviado em</th>
                      <th scope="col">Por</th>
                      <th scope="col"><span className="sr-only">Ações</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((d) => (
                      <tr key={d.id}>
                        <td className="w-full max-w-0">
                          <span className="flex min-w-0 items-center gap-2">
                            <FileText size={15} aria-hidden className="shrink-0 text-ink-2" />
                            <a href={abrir(d)} target="_blank" rel="noopener" className="truncate font-medium text-ink hover:underline" title={d.name}>{d.name}</a>
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-right font-mono">{tamanho(d.size_bytes)}</td>
                        <td className="whitespace-nowrap font-mono">{dia(d.created_at)}</td>
                        <td className="whitespace-nowrap text-ink-2">{d.autor ?? "—"}</td>
                        <td className="!py-1.5">{acoes(d)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="rounded-[14px] border border-dashed border-line px-5 py-6">
              <p className="font-voice text-[0.9375rem]">Nenhum documento ainda.</p>
              <p className="mt-1 text-small text-muted">Comece pela procuração e pelo contrato de honorários; depois, petições, decisões e provas.{podeEditar ? " Arraste os arquivos para a área de envio." : ""}</p>
            </div>
          )}
        </div>
      </div>
      {dialogo}
    </section>
  );
}
