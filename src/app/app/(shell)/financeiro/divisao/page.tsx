import type { Metadata } from "next";
import Link from "@/components/link";
import { Download } from "lucide-react";
import { hojeBR } from "@/lib/sync";
import { PageHeader, Empty } from "@/components/app/bits";
import { Quadro } from "@/components/illustrations";
import { finBadges, finContext } from "@/components/app/financeiro/guard";
import { FinNav } from "@/components/app/financeiro/fin-nav";
import { PrintButton } from "@/components/app/financeiro/print-button";
import { periodo } from "@/components/app/financeiro/reports";
import { brl, monthRange, shiftMonth } from "@/components/app/financeiro/money";
import { AvisoMigracaoEncargos } from "../_ui/avisos";
import { divisaoAmpla, relatorioDivisao } from "../_lib/relatorios";
import { pctTexto } from "../_lib/encargos";

export const metadata: Metadata = { title: "Divisão de honorários" };

const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Divisão de honorários por pessoa e período: recebido (parte registrada em cada recebimento) e a receber
 * (projeção sobre o saldo em aberto). Titular, sócios e quem cuida de contratos veem todos; os demais membros
 * do escritório veem só a própria parte (mesmo sem acesso ao resto do financeiro).
 */
export default async function Divisao({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string; pessoa?: string; ver?: string }> }) {
  const sp = await searchParams;
  const ctx = await finContext();
  const badges = ctx.canFinance ? await finBadges(ctx) : {};
  const ampla = divisaoAmpla(ctx);
  const hoje = hojeBR();
  const { de, ate, aviso } = periodo(sp.de, sp.ate, hoje);
  const pessoa = ampla && sp.pessoa && UUID.test(sp.pessoa) ? sp.pessoa : null;
  const ver = sp.ver === "a_receber" || sp.ver === "recebido" ? sp.ver : "todos";
  const rel = await relatorioDivisao(ctx.office.id, de, ate, ampla ? pessoa : ctx.user.id).catch(() => null);
  const q = (patch: Record<string, string | null | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ de, ate, pessoa, ver: ver === "todos" ? null : ver, ...patch })) if (v) u.set(k, v);
    return `/app/financeiro/divisao?${u.toString()}`;
  };
  const csvHref = `/app/financeiro/divisao/csv?${new URLSearchParams({ de, ate, ...(pessoa ? { pessoa } : {}) }).toString()}`;
  const podeExportar = ampla ? ctx.fin.exportar : true;
  const mes = hoje.slice(0, 7);
  const atalhos: [string, string, string][] = [
    ["Este mês", ...monthRange(mes)],
    ["Mês passado", ...monthRange(shiftMonth(mes, -1))],
    ["Este ano", `${hoje.slice(0, 4)}-01-01`, monthRange(`${hoje.slice(0, 4)}-12`)[1]],
    ["Últimos 12 meses", monthRange(shiftMonth(mes, -11))[0], monthRange(mes)[1]],
  ];
  const linhas = (rel?.linhas ?? []).filter((l) => ver === "todos" || l.situacao === ver)
    .filter((l) => !pessoa || l.user_id === pessoa)
    .sort((a, b) => (a.data ?? "").localeCompare(b.data ?? "") || a.pessoa.localeCompare(b.pessoa, "pt-BR"));
  const pessoas = (rel?.pessoas ?? []).filter((p) => !pessoa || p.chave === pessoa);
  const totalRecebido = pessoas.reduce((s, p) => s + p.recebido, 0);
  const totalAReceber = pessoas.reduce((s, p) => s + p.aReceber, 0);

  return (
    <>
      <PageHeader title="Financeiro" overline="Divisão de honorários"
        sub={<>{ampla ? "A parte de cada pessoa nos honorários recebidos e a receber." : "A sua parte nos honorários recebidos e a receber."} <span className="font-voice">Cada um sabe o que é seu.</span></>} />
      {ctx.canFinance && <AvisoMigracaoEncargos ctx={ctx} />}
      {ctx.canFinance && <FinNav current="relatorios" badges={badges} />}
      <section id="relatorio" className="space-y-4" aria-labelledby="div-titulo">
        <style>{`@media print { body * { visibility: hidden !important; } #relatorio, #relatorio * { visibility: visible !important; } #relatorio { position: absolute; left: 0; top: 0; width: 100%; } #relatorio .card { border: 0 !important; box-shadow: none !important; overflow: visible !important; } @page { size: landscape; margin: 12mm; } }`}</style>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="div-titulo" className="text-title-2 text-ink">{ampla ? "Divisão por pessoa" : "Minha parte"}</h2>
            <p className="mt-1 text-sm text-ink-2">
              Recebido: parte registrada em cada recebimento do período. A receber: saldo em aberto com vencimento até a data final, pela divisão atual.
              {ctx.canFinance && ctx.fin.configurar && <> Ajuste em <Link href="/app/financeiro/configuracoes" className="btn-link">Configurações</Link> ou em cada contrato.</>}
            </p>
          </div>
          {ctx.canFinance && <Link href={`/app/financeiro/relatorios?de=${de}&ate=${ate}`} className="btn-link text-sm print:hidden">Todos os relatórios</Link>}
        </div>

        <form key={`${de}|${ate}|${pessoa}|${ver}`} action="/financeiro/divisao" className="card flex flex-wrap items-end gap-3 p-4 print:hidden">
          <label className="text-sm font-medium text-ink">De<input type="date" name="de" defaultValue={de} className="input mt-1" /></label>
          <label className="text-sm font-medium text-ink">Até<input type="date" name="ate" defaultValue={ate} className="input mt-1" /></label>
          <label className="text-sm font-medium text-ink">Mostrar
            <select name="ver" defaultValue={ver} className="input mt-1">
              <option value="todos">Recebido e a receber</option><option value="recebido">Só recebido</option><option value="a_receber">Só a receber</option>
            </select>
          </label>
          {ampla && rel && rel.pessoas.length > 0 && (
            <label className="text-sm font-medium text-ink">Pessoa
              <select name="pessoa" defaultValue={pessoa ?? ""} className="input mt-1">
                <option value="">Todas</option>
                {rel.pessoas.filter((p) => p.chave !== "escritorio").map((p) => <option key={p.chave} value={p.chave}>{p.pessoa}</option>)}
              </select>
            </label>
          )}
          <button className="btn-primary">Ver</button>
          <span className="ml-auto flex flex-wrap gap-2">
            {podeExportar && rel?.disponivel && <a href={csvHref} className="btn-ghost"><Download size={14} aria-hidden className="mr-1 inline" />Exportar CSV</a>}
            <PrintButton label="Imprimir ou salvar PDF" />
          </span>
          <div className="flex w-full flex-wrap items-center gap-2">
            <span className="text-small text-muted">Atalhos:</span>
            {atalhos.map(([l, d, a]) => <Link key={l} href={q({ de: d, ate: a })} className="inline-flex min-h-8 items-center rounded-full border border-line bg-canvas px-3 py-1 text-small font-medium text-ink-2 transition-quick hover:bg-sheet hover:text-ink">{l}</Link>)}
          </div>
        </form>
        <p className="text-sm text-ink-2">Período: <span className="mono">{dmy(de)}</span> a <span className="mono">{dmy(ate)}</span>{aviso && <span className="text-warn"> ({aviso})</span>}</p>

        {!rel ? (
          <Empty ilustracao={<Quadro size={112} />} title="O relatório não saiu.">Não foi possível montar a divisão. Tente um período menor ou recarregue.</Empty>
        ) : !rel.disponivel ? (
          <Empty ilustracao={<Quadro size={112} />} title="Divisão de honorários indisponível.">
            {ctx.isSocio ? "Falta aplicar a migração do financeiro (veja o aviso acima)." : "Peça a um(a) sócio(a) para ligar a divisão de honorários."}
          </Empty>
        ) : !linhas.length ? (
          <Empty ilustracao={<Quadro size={120} />} title={rel.semRegra && ampla ? "Nenhuma divisão configurada." : "Nada neste período."}>
            {rel.semRegra && ampla ? "Defina a divisão padrão em Financeiro › Configurações ou em cada contrato. Os recebimentos a partir daí entram aqui." : "Escolha outro intervalo nos atalhos acima."}
          </Empty>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
              {pessoas.map((p) => (
                <div key={p.chave} className="card p-5">
                  <p className="eyebrow truncate" title={p.pessoa}>{p.pessoa}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-2">
                    <div><dt className="text-caption text-muted">Recebido</dt><dd className="mono text-[1.25rem] font-semibold text-brand-700">{brl(p.recebido)}</dd></div>
                    <div><dt className="text-caption text-muted">A receber</dt><dd className="mono text-[1.25rem] font-semibold text-ink">{brl(p.aReceber)}</dd></div>
                  </dl>
                </div>
              ))}
            </div>
            <div className="card relative max-w-full overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">Divisão de honorários de {dmy(de)} a {dmy(ate)}</caption>
                <thead>
                  <tr>
                    <th scope="col">Data</th><th scope="col">Situação</th><th scope="col">Pessoa</th><th scope="col">Descrição</th><th scope="col">Cliente</th>
                    <th scope="col" className="text-right">%</th><th scope="col" className="text-right">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.slice(0, 2000).map((l, i) => (
                    <tr key={i}>
                      <td className="text-data whitespace-nowrap">{dmy(l.data)}</td>
                      <td>{l.situacao === "recebido" ? <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Recebido</span> : <span className="badge rounded-md border-line bg-sunken text-muted">A receber</span>}</td>
                      <td>{l.pessoa}</td><td>{l.descricao}</td><td>{l.cliente}</td>
                      <td className="text-data text-right">{pctTexto(l.pct, 2)}%</td>
                      <td className="text-data whitespace-nowrap text-right">{brl(l.valor)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-line bg-sunken font-semibold text-ink">
                  <tr>
                    <td colSpan={5}>Total ({linhas.length}){linhas.length > 2000 ? " · a tabela mostra as 2.000 primeiras linhas; o CSV traz todas" : ""}</td>
                    <td colSpan={2} className="text-data whitespace-nowrap text-right">
                      {ver !== "a_receber" && <span className="block">recebido {brl(totalRecebido)}</span>}
                      {ver !== "recebido" && <span className="block">a receber {brl(totalAReceber)}</span>}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}
