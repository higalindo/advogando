import type { Metadata } from "next";
import Link from "@/components/link";
import { ArrowLeft, Download } from "lucide-react";
import { hojeBR } from "@/lib/sync";
import { PageHeader, Empty } from "@/components/app/bits";
import { Quadro } from "@/components/illustrations";
import { finBadges, finContext } from "@/components/app/financeiro/guard";
import { FinNav, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { PrintButton } from "@/components/app/financeiro/print-button";
import { RELATORIOS, gerarRelatorio, periodo, relatorioDe, type Relatorio, type RelatorioTipo } from "@/components/app/financeiro/reports";
import { brl, monthRange, shiftMonth } from "@/components/app/financeiro/money";

export const metadata: Metadata = { title: "Relatórios financeiros" };

const dmy = (iso: string) => iso.split("-").reverse().join("/");

const RELATORIOS_EXTRAS = [
  { href: "/app/financeiro/relatorios/composicao", titulo: "Recebimentos com encargos", desc: "Valor original, multa, juros e desconto de cada recebimento, e o total que entrou." },
  { href: "/app/financeiro/divisao", titulo: "Divisão de honorários", desc: "A parte de cada sócio ou advogado: recebido no período e a receber." },
];

export default async function Relatorios({ searchParams }: { searchParams: Promise<{ r?: string; relatorio?: string; de?: string; ate?: string }> }) {
  const sp = await searchParams;
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const badges = await finBadges(ctx);
  const hoje = hojeBR();
  const tipo = relatorioDe(sp.relatorio ?? sp.r);
  const { de, ate, aviso } = periodo(sp.de, sp.ate, hoje);
  const q = (r: string, d: string, a: string) => `/app/financeiro/relatorios?relatorio=${r}&de=${d}&ate=${a}`;

  const header = (
    <>
      <PageHeader title="Financeiro" overline="Relatórios" sub={<>Período de até 24 meses, para conferir, imprimir ou baixar em CSV. <span className="font-voice">Os números do escritório, sem planilha.</span></>} />
      <FinNav current="relatorios" badges={badges} />
    </>
  );

  // Índice: um cartão por relatório, com "Abrir". O período padrão é o mês atual.
  if (!tipo) {
    return (
      <>
        {header}
        <section aria-labelledby="rel-indice" className="space-y-4">
          <div>
            <h2 id="rel-indice" className="text-title-2 text-ink">Relatórios do financeiro</h2>
            <p className="mt-1 text-sm text-ink-2">Escolha um relatório. Ele abre no mês atual e você ajusta o período (até 24 meses).</p>
          </div>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.entries(RELATORIOS) as [RelatorioTipo, { titulo: string; desc: string }][]).map(([k, v]) => (
              <li key={k} className="card flex flex-col p-5">
                <h3 className="text-title-3 text-ink">{v.titulo}</h3>
                <p className="mt-1 flex-1 text-small text-ink-2">{v.desc}</p>
                <div className="mt-4"><Link href={q(k, de, ate)} className="btn-ghost px-3 py-1.5 text-small" aria-label={`Abrir ${v.titulo}`}>Abrir</Link></div>
              </li>
            ))}
            {/* Relatórios de encargos e divisão (páginas próprias; dependem da migração 20261214000400_1) */}
            {RELATORIOS_EXTRAS.map((v) => (
              <li key={v.href} className="card flex flex-col p-5">
                <h3 className="text-title-3 text-ink">{v.titulo}</h3>
                <p className="mt-1 flex-1 text-small text-ink-2">{v.desc}</p>
                <div className="mt-4"><Link href={`${v.href}?de=${de}&ate=${ate}`} className="btn-ghost px-3 py-1.5 text-small" aria-label={`Abrir ${v.titulo}`}>Abrir</Link></div>
              </li>
            ))}
          </ul>
        </section>
      </>
    );
  }

  const rel: Relatorio | null = await gerarRelatorio(ctx.supabase, ctx.office.id, tipo, de, ate, hoje).catch(() => null);
  const falha = !rel;

  const mes = hoje.slice(0, 7);
  const atalhos: [string, string, string][] = [
    ["Este mês", ...monthRange(mes)],
    ["Mês passado", ...monthRange(shiftMonth(mes, -1))],
    ["Últimos 3 meses", monthRange(shiftMonth(mes, -2))[0], hoje],
    ["Este ano", `${hoje.slice(0, 4)}-01-01`, hoje],
    ["Últimos 12 meses", monthRange(shiftMonth(mes, -11))[0], hoje],
  ];
  const anterior = monthRange(shiftMonth(de.slice(0, 7), -1));
  const fmt = (money: boolean | undefined, date: boolean | undefined, v: string | number | null | undefined) =>
    v === null || v === undefined || v === "" ? "—" : money && typeof v === "number" ? brl(v) : date && typeof v === "string" ? dmy(v) : String(v);

  return (
    <>
      {header}
      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <nav aria-label="Relatórios" className="print:hidden">
          <Link href={`/app/financeiro/relatorios?de=${de}&ate=${ate}`} className="btn-link mb-3 inline-flex items-center gap-1 text-sm"><ArrowLeft size={14} aria-hidden />Todos os relatórios</Link>
          <ul className="space-y-1">
            {Object.entries(RELATORIOS).map(([k, v]) => (
              <li key={k}>
                <Link href={q(k, de, ate)} aria-current={tipo === k ? "page" : undefined}
                  className={`block rounded-lg border px-3 py-2.5 text-ui transition-quick ${tipo === k ? "border-line bg-sheet text-ink shadow-sheet" : "border-transparent text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
                  {v.titulo}
                </Link>
              </li>
            ))}
            {RELATORIOS_EXTRAS.map((v) => (
              <li key={v.href}>
                <Link href={`${v.href}?de=${de}&ate=${ate}`} className="block rounded-lg border border-transparent px-3 py-2.5 text-ui text-ink-2 transition-quick hover:bg-sheet/60 hover:text-ink">{v.titulo}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <section id="relatorio" aria-labelledby="rel-titulo" className="min-w-0 space-y-4">
          {/* Na impressão (ou "Salvar como PDF"), só o relatório aparece, sem menu nem filtros */}
          <style>{`@media print { body * { visibility: hidden !important; } #relatorio, #relatorio * { visibility: visible !important; } #relatorio { position: absolute; left: 0; top: 0; width: 100%; } #relatorio .card { border: 0 !important; box-shadow: none !important; overflow: visible !important; } @page { size: landscape; margin: 12mm; } }`}</style>
          <p className="hidden text-sm print:block">{ctx.office.name}</p>
          <div>
            <h2 id="rel-titulo" className="text-title-2 text-ink">{RELATORIOS[tipo].titulo}</h2>
            <p className="mt-1 text-sm text-ink-2">{RELATORIOS[tipo].desc}</p>
          </div>
          {/* key: as datas não são controladas; sem remontar, os atalhos mudariam o relatório mas não os campos */}
          <form key={`${tipo}|${de}|${ate}`} action="/financeiro/relatorios" className="card flex flex-wrap items-end gap-3 p-4 print:hidden">
            <input type="hidden" name="relatorio" value={tipo} />
            <label className="text-sm font-medium text-ink">De<input type="date" name="de" defaultValue={de} className="input mt-1" /></label>
            <label className="text-sm font-medium text-ink">Até<input type="date" name="ate" defaultValue={ate} className="input mt-1" /></label>
            <button className="btn-primary">Ver</button>
            <span className="ml-auto flex flex-wrap gap-2">
              {ctx.fin.exportar && <a href={`/api/financeiro/export?r=${tipo}&de=${de}&ate=${ate}`} className="btn-ghost"><Download size={14} aria-hidden className="mr-1 inline" />Exportar CSV</a>}
              <PrintButton label="Imprimir ou salvar PDF" />
            </span>
            <div className="flex w-full flex-wrap items-center gap-2">
              <span className="text-small text-muted">Atalhos:</span>
              {atalhos.map(([l, d, a]) => <Link key={l} href={q(tipo, d, a)} className="inline-flex min-h-8 items-center rounded-full border border-line bg-canvas px-3 py-1 text-small font-medium text-ink-2 transition-quick hover:bg-sheet hover:text-ink">{l}</Link>)}
            </div>
          </form>
          <p className="text-sm text-ink-2">Período: <span className="mono">{dmy(de)}</span> a <span className="mono">{dmy(ate)}</span>{aviso && <span className="text-warn"> ({aviso})</span>}</p>

          {falha || !rel ? (
            <Empty ilustracao={<Quadro size={112} />} title="O relatório não saiu.">Não foi possível gerar o relatório. Tente um período menor ou recarregue.</Empty>
          ) : rel.linhas.length ? (
            <div className="card relative max-w-full overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">{rel.titulo} de {dmy(de)} a {dmy(ate)}</caption>
                <thead>
                  <tr>{rel.colunas.map((c) => <th key={c.key} scope="col" className={c.money || c.align === "right" ? "text-right" : ""}>{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  {rel.linhas.map((l, i) => (
                    <tr key={i}>
                      {rel.colunas.map((c) => (
                        <td key={c.key} className={`${c.money || c.align === "right" ? "text-data whitespace-nowrap text-right" : c.date ? "text-data whitespace-nowrap" : ""} ${c.money && typeof l[c.key] === "number" && (l[c.key] as number) < 0 ? "text-danger" : ""}`}>
                          {fmt(c.money, c.date, l[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-line bg-sunken font-semibold text-ink">
                  <tr>
                    {rel.colunas.map((c, i) => (
                      <td key={c.key} className={c.money || c.align === "right" ? "text-data whitespace-nowrap text-right font-semibold" : ""}>
                        {i === 0 ? `Total (${rel.linhas.length})` : c.key in rel.totais && (c.money || c.key === "pagamentos") ? fmt(c.money, false, rel.totais[c.key]) : ""}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <Empty ilustracao={<Quadro size={120} />} title="Nada neste período."
              action={<Link href={q(tipo, anterior[0], anterior[1])} className="btn-ghost">Ver o mês anterior</Link>}>
              Escolha outro intervalo nos atalhos acima ou ajuste as datas.
            </Empty>
          )}
        </section>
      </div>
    </>
  );
}
