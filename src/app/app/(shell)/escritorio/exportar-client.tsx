"use client";
import { useState, useTransition } from "react";
import { Download, RefreshCw } from "lucide-react";
import { pedirExportacao } from "../../_actions/escritorio";

const dataBR = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

/**
 * Pedido do arquivo completo: registra o pedido (limite por dia, validade em dias) e libera o download
 * do pacote até a data. O pacote é montado na hora do download pela rota /api/export.
 */
export function PedidoExportacao({ ate: ateInicial, documentosInicial, restam: restamInicial, socio, limiteDia, validadeDias }: {
  ate: string | null; documentosInicial: boolean; restam: number; socio: boolean; limiteDia: number; validadeDias: number;
}) {
  const [ate, setAte] = useState(ateInicial);
  const [docs, setDocs] = useState(socio ? documentosInicial : false);
  const [restam, setRestam] = useState(restamInicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const valido = !!ate && Date.parse(ate) > Date.now();

  const gerar = () => start(async () => {
    setErro(null);
    const r = await pedirExportacao({ documentos: docs });
    if (!r.ok) { setErro(r.error); return; }
    setAte(r.ate); setRestam(r.restam);
  });

  return (
    <div className="mt-5 rounded-lg border border-line p-4 text-sm">
      <p className="font-semibold text-ink">Arquivo completo</p>
      <p className="mt-1 text-small text-muted">Peça o arquivo e baixe quando quiser, por {validadeDias} dias. Dá para pedir até {limiteDia} vezes por dia.</p>
      {socio && (
        <label className="mt-3 flex min-h-11 items-center gap-2 text-ink-2">
          <input type="checkbox" className="h-4 w-4 accent-[var(--color-brand)]" checked={docs} onChange={(e) => setDocs(e.target.checked)} disabled={pending} />
          Incluir os documentos guardados
        </label>
      )}
      {valido ? (
        <div role="status" className="mt-3 rounded-lg bg-brand-50 p-3">
          <p className="font-semibold text-ink">Pronto. Dá para baixar até {dataBR(ate!)}.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <a className="btn-primary" href={`/api/export?format=zip&documentos=${docs ? 1 : 0}`}><Download size={15} aria-hidden /> Baixar</a>
            <button type="button" className="btn-ghost" onClick={gerar} disabled={pending || restam <= 0}><RefreshCw size={15} aria-hidden /> {pending ? "Gerando…" : "Gerar de novo"}</button>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <button type="button" className="btn-primary" onClick={gerar} disabled={pending || restam <= 0}>{pending ? "Gerando…" : "Gerar arquivo"}</button>
        </div>
      )}
      <p className="mt-2 text-small text-muted" aria-live="polite">
        {restam > 0 ? `Hoje ainda ${restam === 1 ? "cabe 1 pedido" : `cabem ${restam} pedidos`}.` : "Os pedidos de hoje acabaram. Amanhã dá para pedir de novo."}
      </p>
      {erro && <p role="alert" className="mt-1 text-small text-danger">{erro}</p>}
    </div>
  );
}
