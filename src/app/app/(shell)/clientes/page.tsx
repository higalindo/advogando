import Link from "@/components/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { Download } from "lucide-react";
import { brl } from "@/lib/plans";
import { formatDoc, maskPhone } from "@/lib/doc";
import { PageHeader, Empty } from "@/components/app/bits";
import { Lupa, Pessoas } from "@/components/illustrations";
import { SeloPrazo, segTrilho, SegLink, SegContagem } from "../processos/visual";
import { NovoCliente } from "./novo-cliente";
import { BuscaClientes } from "./busca";
import { iniciais } from "./regras";
import { FILTROS, lerFiltro, listarClientes, type Filtro } from "./dados";
import { can } from "@/lib/permissions";
import { SemAcesso } from "../publicacoes/_components/sem-acesso";

export const metadata: Metadata = { title: "Clientes" };

const VAZIO: Record<Filtro, string> = {
  todos: "Nenhum cliente cadastrado.",
  prazo7: "Nenhum cliente com prazo nos próximos 7 dias.",
  vencido: "Nenhum cliente com valor vencido.",
  sem_contato: "Todos os clientes têm telefone ou e-mail.",
  sem_processo: "Todos os clientes têm processo ligado.",
};

/** Aviso quando a planilha não sai (a rota /app/clientes/exportar volta para cá com ?exportar=). */
const ERRO_EXPORTAR: Record<string, string> = {
  negado: "Sua função não permite baixar a planilha. Fale com um(a) sócio(a).",
  limite: "Muitas planilhas baixadas nesta hora. Tente de novo mais tarde.",
  falha: "Não foi possível gerar a planilha agora. Tente de novo em instantes.",
  grande: "A carteira passou de 50.000 clientes e não cabe numa planilha só. Baixe por partes, usando a busca ou um filtro.",
};

export default async function Clientes({ searchParams }: { searchParams: Promise<{ q?: string; c?: string; sem?: string; f?: string; novo?: string; exportar?: string }> }) {
  const sp = await searchParams;
  // Links antigos (Ctrl K) apontavam para ?c=<id>: agora a ficha tem página própria.
  if (sp.c && /^[0-9a-f-]{36}$/i.test(sp.c)) redirect(`/app/clientes/${sp.c}`);
  const ctx = await requireOffice();
  if (!(await can(ctx, "cliente.ver"))) return <SemAcesso titulo="Sem acesso aos clientes" texto="Sua função não permite ver clientes. Peça acesso a um(a) sócio(a)." />;
  const filtro: Filtro = lerFiltro(sp);
  const { rows, contagem, totalCarteira, verFin, hoje, q, erro, truncado, limite } = await listarClientes(ctx, { q: sp.q ?? "", filtro });
  // Mais clientes que o limite da tela: os números valem para os primeiros (por nome) e ganham "+".
  const mais = truncado ? "+" : "";
  const podeExportar = await can(ctx, "dados.exportar");

  const href = (f: Filtro, comBusca = true) => {
    const u = new URLSearchParams();
    if (q && comBusca) u.set("q", q);
    if (f !== "todos") u.set("f", f);
    const s = u.toString();
    return `/app/clientes${s ? `?${s}` : ""}`;
  };

  const semNovo = (() => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (filtro !== "todos") u.set("f", filtro);
    const s = u.toString();
    return `/app/clientes${s ? `?${s}` : ""}`;
  })();

  const exportHref = (formato: "csv" | "xlsx") => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (filtro !== "todos") u.set("f", filtro);
    if (formato === "xlsx") u.set("formato", "xlsx");
    const s2 = u.toString();
    return `/app/clientes/exportar${s2 ? `?${s2}` : ""}`;
  };

  return (
    <>
      <PageHeader title="Clientes"
        overline={<>Carteira <span className="font-mono font-medium tracking-normal">· {totalCarteira ?? `${contagem.todos}${mais}`} {(totalCarteira ?? contagem.todos) === 1 && (totalCarteira != null || !mais) ? "cliente" : "clientes"}</span></>}
        sub={<>Quem o escritório representa, com processos, prazos e valores em aberto. <span className="font-voice">Cada ficha num lugar só.</span></>}>
        {podeExportar && rows.length > 0 && (
          <div className="flex flex-wrap gap-2 max-sm:order-2">
            <a href={exportHref("csv")} className="btn-ghost inline-flex items-center gap-1.5" title="Lista com a busca e o filtro atuais, em CSV">
              <Download size={14} aria-hidden />Baixar CSV
            </a>
            <a href={exportHref("xlsx")} className="btn-ghost inline-flex items-center gap-1.5" title="Lista com a busca e o filtro atuais, em Excel (.xlsx)">
              <Download size={14} aria-hidden />Baixar Excel
            </a>
          </div>
        )}
        <NovoCliente abrir={!!sp.novo} semNovoHref={semNovo} />
      </PageHeader>
      {sp.exportar && Object.prototype.hasOwnProperty.call(ERRO_EXPORTAR, sp.exportar) && (
        <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">{ERRO_EXPORTAR[sp.exportar]}</p>
      )}
      {erro && <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">Não foi possível carregar a lista de clientes agora. Atualize a página em instantes.</p>}
      {truncado && (
        <p role="status" className="mb-4 rounded-[14px] border border-warn/30 bg-warn-50 px-4 py-3 text-small text-ink">
          A carteira tem mais de <span className="font-mono tabular-nums">{limite.toLocaleString("pt-BR")}</span> clientes. A lista, os filtros e os números consideram os primeiros <span className="font-mono tabular-nums">{limite.toLocaleString("pt-BR")}</span> em ordem alfabética. Use a busca para achar os demais. A planilha baixada traz todos.
        </p>
      )}
      <BuscaClientes q={q} filtro={filtro} />
      <nav className={`mb-3 ${segTrilho}`} data-abas="pilula" aria-label="Filtrar clientes">
        {FILTROS.filter(([k]) => verFin || k !== "vencido").map(([k, label]) => (
          <SegLink key={k} href={href(k)} atual={filtro === k}>
            {label}<SegContagem n={contagem[k]} alerta={k === "vencido" && contagem[k] > 0} rotulo={`${contagem[k]} cliente${contagem[k] === 1 ? "" : "s"}`} />
          </SegLink>
        ))}
      </nav>
      <p className="mb-3 text-small text-muted" role="status" aria-live="polite">
        <span className="font-mono tabular-nums">{rows.length}{mais}</span> {rows.length === 1 && !mais ? "cliente" : "clientes"}{q ? <> para “{q}”</> : null}
      </p>
      {rows.length ? (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.slice(0, 300).map((c) => {
            const contato = [c.phone ? maskPhone(c.phone) : "", c.email].filter(Boolean).join(" · ");
            return (
              <li key={c.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 transition-quick focus-within:bg-sunken/60 hover:bg-sunken/60 max-sm:px-4">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 font-display text-[0.9375rem] font-semibold text-brand-700">{iniciais(c.name)}</span>
                <div className="min-w-0 flex-1 basis-56">
                  <Link href={`/app/clientes/${c.id}`} className="text-ui font-semibold text-ink after:absolute after:inset-0 hover:underline">{c.name}</Link>
                  <p className="mt-0.5 truncate text-small text-muted" title={[contato, c.document ? formatDoc(c.document) : ""].filter(Boolean).join(" · ") || undefined}>
                    {contato ? <span className="font-mono text-[0.78rem] tabular-nums">{contato}</span> : <span className={c.semContato ? "italic" : ""}>Sem contato</span>}
                    {c.document ? <span className="font-mono text-[0.78rem] tabular-nums"> · {formatDoc(c.document)}</span> : null}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1.5 text-small max-sm:w-full max-sm:justify-start max-sm:pl-14">
                  {c.procs.length > 0 && (
                    <ul className="relative z-10 flex flex-wrap gap-1.5" aria-label="Processos">
                      {c.procs.slice(0, 2).map((p) => <li key={p.id}><Link href={`/app/processos/${p.id}`} className="group/proc relative inline-flex items-center max-sm:min-h-10"><span className="badge mono rounded-md border-line bg-canvas text-ink-2 group-hover/proc:bg-sunken">{p.numero_mask}</span></Link></li>)}
                      {c.procs.length > 2 && <li className="self-center text-caption tabular text-muted">+{c.procs.length - 2}</li>}
                    </ul>
                  )}
                  {c.prazo && <span className="inline-flex items-center gap-1.5 text-muted">Prazo <SeloPrazo iso={c.prazo} hoje={hoje} /></span>}
                  {c.vencido > 0 && <span className="text-danger">Vencido <strong className="mono font-semibold">{brl(c.vencido)}</strong></span>}
                  {c.aVencer > 0 && <span className="text-ink-2">A vencer <strong className="mono font-semibold text-ink">{brl(c.aVencer)}</strong></span>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        q ? (
          <Empty ilustracao={<Lupa size={120} />} title={<>Nenhum cliente encontrado para “{q}”.</>} action={<Link href={href(filtro, false)} className="btn-ghost">Limpar busca</Link>}>
            Busque por parte do nome, CPF/CNPJ, telefone ou e-mail.
          </Empty>
        ) : filtro === "todos" ? (
          <Empty ilustracao={<Pessoas size={132} />} title={VAZIO.todos} action={<Link href="/app/clientes?novo=1" className="btn-primary">Cadastrar o primeiro cliente</Link>}>
            Os clientes também nascem das partes dos processos, com &quot;É meu cliente&quot;.
          </Empty>
        ) : (
          <Empty ilustracao={<Pessoas size={120} />} title={VAZIO[filtro]} action={<Link href={href("todos")} className="btn-ghost">Ver todos</Link>} />
        )
      )}
      {rows.length > 300 && <p className="hint mt-3">Mostrando <span className="font-mono tabular-nums">300</span> de <span className="font-mono tabular-nums">{rows.length}</span>. Refine a busca.</p>}
    </>
  );
}
