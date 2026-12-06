import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { Download } from "lucide-react";
import { brl } from "@/lib/plans";
import { formatDoc, maskPhone } from "@/lib/doc";
import { PageHeader, Empty } from "@/components/app/bits";
import { Lupa, Pessoas } from "@/components/illustrations";
import { SeloPrazo, segTrilho, SegLink, SegContagem } from "../processos/visual";
import { NewPanel } from "@/components/app/action";
import { ClientForm } from "./[id]/editor";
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
  negado: "Sua função não permite baixar a planilha. Fale com um sócio.",
  limite: "Muitas planilhas baixadas nesta hora. Tente de novo mais tarde.",
  falha: "Não foi possível gerar a planilha agora. Tente de novo em instantes.",
};

export default async function Clientes({ searchParams }: { searchParams: Promise<{ q?: string; c?: string; sem?: string; f?: string; novo?: string; exportar?: string }> }) {
  const sp = await searchParams;
  // Links antigos (Ctrl K) apontavam para ?c=<id>: agora a ficha tem página própria.
  if (sp.c && /^[0-9a-f-]{36}$/i.test(sp.c)) redirect(`/app/clientes/${sp.c}`);
  const ctx = await requireOffice();
  if (!(await can(ctx, "cliente.ver"))) return <SemAcesso titulo="Sem acesso aos clientes" texto="Sua função não permite ver clientes. Peça acesso a um sócio." />;
  const filtro: Filtro = lerFiltro(sp);
  const { rows, contagem, verFin, hoje, q, erro } = await listarClientes(ctx, { q: sp.q ?? "", filtro });
  const podeExportar = await can(ctx, "dados.exportar");

  const href = (f: Filtro, comBusca = true) => {
    const u = new URLSearchParams();
    if (q && comBusca) u.set("q", q);
    if (f !== "todos") u.set("f", f);
    const s = u.toString();
    return `/app/clientes${s ? `?${s}` : ""}`;
  };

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
        overline={<>Carteira <span className="font-mono font-medium tracking-normal">· {contagem.todos} {contagem.todos === 1 ? "cliente" : "clientes"}</span></>}
        sub={<>Quem o escritório representa, com processos, prazos e valores em aberto. <span className="font-voice">Cada ficha num lugar só.</span></>}>
        {podeExportar && rows.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <a href={exportHref("csv")} className="btn-ghost inline-flex items-center gap-1.5" title="Lista com a busca e o filtro atuais, em CSV">
              <Download size={14} aria-hidden />Baixar CSV
            </a>
            <a href={exportHref("xlsx")} className="btn-ghost inline-flex items-center gap-1.5" title="Lista com a busca e o filtro atuais, em Excel (.xlsx)">
              <Download size={14} aria-hidden />Baixar Excel
            </a>
          </div>
        )}
      </PageHeader>
      {sp.exportar && Object.prototype.hasOwnProperty.call(ERRO_EXPORTAR, sp.exportar) && (
        <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">{ERRO_EXPORTAR[sp.exportar]}</p>
      )}
      {erro && <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">Não foi possível carregar a lista de clientes agora. Atualize a página em instantes.</p>}
      <div className="mb-4">
        <NewPanel label="Novo cliente" open={!!sp.novo}>
          <ClientForm />
        </NewPanel>
      </div>
      <form className="card mb-3 flex flex-wrap items-center gap-2 p-3.5" action="/app/clientes" role="search">
        <input name="q" type="search" defaultValue={q} className="input w-80 max-w-full" placeholder="Nome, CPF/CNPJ, telefone ou e-mail" aria-label="Buscar cliente" />
        {filtro !== "todos" && <input type="hidden" name="f" value={filtro} />}
        <button className="btn-ghost">Buscar</button>
        {q && <Link href={href(filtro, false)} className="btn-link self-center">Limpar busca</Link>}
      </form>
      <nav className={`mb-5 ${segTrilho}`} aria-label="Filtros">
        {FILTROS.filter(([k]) => verFin || k !== "vencido").map(([k, label]) => (
          <SegLink key={k} href={href(k)} atual={filtro === k}>
            {label}<SegContagem n={contagem[k]} alerta={k === "vencido" && contagem[k] > 0} rotulo={`${contagem[k]} cliente${contagem[k] === 1 ? "" : "s"}`} />
          </SegLink>
        ))}
      </nav>
      {rows.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {rows.slice(0, 300).map((c) => (
            <li key={c.id} className="card relative p-5 transition-quick focus-within:shadow-raised hover:-translate-y-px hover:shadow-raised">
              <div className="flex items-start gap-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 font-display text-[1.0625rem] font-semibold text-brand-700">{c.name.trim().charAt(0).toUpperCase() || "?"}</span>
                <div className="min-w-0">
                  <Link href={`/app/clientes/${c.id}`} className="text-title-3 text-[1.0625rem] leading-6 text-ink after:absolute after:inset-0 hover:underline">{c.name}</Link>
                  <p className="mt-0.5 font-mono text-[0.78rem] leading-5 tabular-nums text-muted">{[c.document ? formatDoc(c.document) : "", c.phone ? maskPhone(c.phone) : "", c.email].filter(Boolean).join(" · ") || <span className="font-sans">sem contato</span>}</p>
                </div>
              </div>
              {c.procs.length > 0 && (
                <ul className="relative z-10 mt-3 flex flex-wrap gap-1.5">
                  {c.procs.slice(0, 4).map((p) => <li key={p.id}><Link href={`/app/processos/${p.id}`} className="badge mono rounded-md border-line bg-canvas text-ink-2 hover:bg-sunken">{p.numero_mask}</Link></li>)}
                  {c.procs.length > 4 && <li className="self-center text-caption tabular text-muted">+{c.procs.length - 4}</li>}
                </ul>
              )}
              {(c.prazo || c.vencido > 0 || c.aVencer > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3 text-small">
                  {c.prazo && <span className="inline-flex items-center gap-1.5 text-muted">Prazo <SeloPrazo iso={c.prazo} hoje={hoje} /></span>}
                  {c.vencido > 0 && <span className="text-danger">Vencido <strong className="mono font-semibold">{brl(c.vencido)}</strong></span>}
                  {c.aVencer > 0 && <span className="text-ink-2">A vencer <strong className="mono font-semibold text-ink">{brl(c.aVencer)}</strong></span>}
                </div>
              )}
              {c.notes && <p className="mt-2 line-clamp-2 text-small text-ink-2">{c.notes}</p>}
            </li>
          ))}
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
