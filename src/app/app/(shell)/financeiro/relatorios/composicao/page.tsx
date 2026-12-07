import type { Metadata } from "next";
import Link from "@/components/link";
import { ArrowLeft, Download } from "lucide-react";
import { hojeBR } from "@/lib/sync";
import { PageHeader, Empty } from "@/components/app/bits";
import { Quadro } from "@/components/illustrations";
import { finBadges, finContext } from "@/components/app/financeiro/guard";
import { FinNav, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { PrintButton } from "@/components/app/financeiro/print-button";
import { periodo } from "@/components/app/financeiro/reports";
import { METODO, brl, monthRange, shiftMonth } from "@/components/app/financeiro/money";
import { AvisoMigracaoEncargos } from "../../_ui/avisos";
import { composicaoRecebimentos } from "../../_lib/relatorios";

export const metadata: Metadata = { title: "Recebimentos com encargos" };

const dmy = (iso: string) => iso.split("-").reverse().join("/");

/** Recebimentos do período com a composição: valor original, multa, juros, desconto e total recebido. */
export default async function Composicao({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string; so?: string }> }) {
  const sp = await searchParams;
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const badges = await finBadges(ctx);
  const hoje = hojeBR();
  const { de, ate, aviso } = periodo(sp.de, sp.ate, hoje);
  const soEncargos = sp.so === "encargos";
  const todas = await composicaoRecebimentos(ctx.supabase, ctx.office.id, de, ate);
  const linhas = (todas ?? []).filter((l) => !soEncargos || l.multa > 0 || l.juros > 0 || l.desconto > 0);
  const soma = (k: "original" | "multa" | "juros" | "desconto" | "total") => linhas.reduce((s, l) => s + l[k], 0);
  const q = (d: string, a: string, so = soEncargos) => `/app/financeiro/relatorios/composicao?de=${d}&ate=${a}${so ? "&so=encargos" : ""}`;
  const mes = hoje.slice(0, 7);
  const atalhos: [string, string, string][] = [
    ["Este mês", ...monthRange(mes)],
    ["Mês passado", ...monthRange(shiftMonth(mes, -1))],
    ["Últimos 3 meses", monthRange(shiftMonth(mes, -2))[0], hoje],
    ["Este ano", `${hoje.slice(0, 4)}-01-01`, hoje],
  ];

  return (
    <>
      <PageHeader title="Financeiro" overline="Relatórios" sub={<>Recebimentos com multa, juros e desconto separados. <span className="font-voice">O que era da parcela e o que veio do atraso.</span></>} />
      <AvisoMigracaoEncargos ctx={ctx} />
      <FinNav current="relatorios" badges={badges} />
      <section id="relatorio" aria-labelledby="comp-titulo" className="min-w-0 space-y-4">
        <style>{`@media print { body * { visibility: hidden !important; } #relatorio, #relatorio * { visibility: visible !important; } #relatorio { position: absolute; left: 0; top: 0; width: 100%; } #relatorio .card { border: 0 !important; box-shadow: none !important; overflow: visible !important; } @page { size: landscape; margin: 12mm; } }`}</style>
        <Link href={`/app/financeiro/relatorios?de=${de}&ate=${ate}`} className="btn-link inline-flex items-center gap-1 text-sm print:hidden"><ArrowLeft size={14} aria-hidden />Todos os relatórios</Link>
        <div>
          <h2 id="comp-titulo" className="text-title-2 text-ink">Recebimentos com encargos</h2>
          <p className="mt-1 text-sm text-ink-2">Valor original (o que abate do título), multa e juros por atraso, desconto e o total que entrou.</p>
        </div>
        <form key={`${de}|${ate}|${soEncargos}`} action="/financeiro/relatorios/composicao" className="card flex flex-wrap items-end gap-3 p-4 print:hidden">
          <label className="text-sm font-medium text-ink">De<input type="date" name="de" defaultValue={de} className="input mt-1" /></label>
          <label className="text-sm font-medium text-ink">Até<input type="date" name="ate" defaultValue={ate} className="input mt-1" /></label>
          <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" name="so" value="encargos" defaultChecked={soEncargos} />Só com multa, juros ou desconto</label>
          <button className="btn-primary">Ver</button>
          <span className="ml-auto flex flex-wrap gap-2">
            {ctx.fin.exportar && todas && <a href={`/app/financeiro/relatorios/composicao/csv?de=${de}&ate=${ate}${soEncargos ? "&so=encargos" : ""}`} className="btn-ghost"><Download size={14} aria-hidden className="mr-1 inline" />Exportar CSV</a>}
            <PrintButton label="Imprimir ou salvar PDF" />
          </span>
          <div className="flex w-full flex-wrap items-center gap-2">
            <span className="text-small text-muted">Atalhos:</span>
            {atalhos.map(([l, d, a]) => <Link key={l} href={q(d, a)} className="inline-flex min-h-8 items-center rounded-full border border-line bg-canvas px-3 py-1 text-small font-medium text-ink-2 transition-quick hover:bg-sheet hover:text-ink">{l}</Link>)}
          </div>
        </form>
        <p className="text-sm text-ink-2">Período: <span className="mono">{dmy(de)}</span> a <span className="mono">{dmy(ate)}</span>{aviso && <span className="text-warn"> ({aviso})</span>}</p>

        {!todas ? (
          <Empty ilustracao={<Quadro size={112} />} title="Relatório indisponível.">A composição dos recebimentos precisa da migração nova do financeiro{ctx.isSocio ? " (veja o aviso acima)" : ""}.</Empty>
        ) : linhas.length ? (
          <div className="card relative max-w-full overflow-x-auto">
            <table className="data-table">
              <caption className="sr-only">Recebimentos com encargos de {dmy(de)} a {dmy(ate)}</caption>
              <thead>
                <tr>
                  <th scope="col">Data</th><th scope="col">Cliente</th><th scope="col">Descrição</th><th scope="col">Forma</th><th scope="col" className="text-right">Recibo nº</th>
                  <th scope="col" className="text-right">Valor original</th><th scope="col" className="text-right">Multa</th><th scope="col" className="text-right">Juros</th>
                  <th scope="col" className="text-right">Desconto</th><th scope="col" className="text-right">Total</th><th scope="col">Encargos</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={l.id}>
                    <td className="text-data whitespace-nowrap">{dmy(l.data)}</td><td>{l.cliente}</td><td>{l.descricao}</td><td>{METODO[l.forma] ?? l.forma}</td>
                    <td className="text-data text-right"><Link href={`/app/financeiro/recibo/${l.id}`} className="btn-link" target="_blank">{l.recibo ?? "—"}</Link></td>
                    <td className="text-data whitespace-nowrap text-right">{brl(l.original)}</td>
                    <td className="text-data whitespace-nowrap text-right">{l.multa ? brl(l.multa) : "—"}</td>
                    <td className="text-data whitespace-nowrap text-right">{l.juros ? brl(l.juros) : "—"}</td>
                    <td className="text-data whitespace-nowrap text-right">{l.desconto ? `− ${brl(l.desconto)}` : "—"}</td>
                    <td className="text-data whitespace-nowrap text-right font-medium">{brl(l.total)}</td>
                    <td className="text-small text-muted">{l.encargos}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-line bg-sunken font-semibold text-ink">
                <tr>
                  <td colSpan={5}>Total ({linhas.length})</td>
                  <td className="text-data whitespace-nowrap text-right">{brl(soma("original"))}</td>
                  <td className="text-data whitespace-nowrap text-right">{brl(soma("multa"))}</td>
                  <td className="text-data whitespace-nowrap text-right">{brl(soma("juros"))}</td>
                  <td className="text-data whitespace-nowrap text-right">− {brl(soma("desconto"))}</td>
                  <td className="text-data whitespace-nowrap text-right">{brl(soma("total"))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <Empty ilustracao={<Quadro size={120} />} title="Nada neste período.">Escolha outro intervalo nos atalhos acima{soEncargos ? " ou inclua os recebimentos sem encargos" : ""}.</Empty>
        )}
      </section>
    </>
  );
}
