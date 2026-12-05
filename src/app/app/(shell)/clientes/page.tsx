import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { Download } from "lucide-react";
import { brl } from "@/lib/plans";
import { formatDoc, maskPhone } from "@/lib/doc";
import { PageHeader, Empty, dm } from "@/components/app/bits";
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
  const { rows, contagem, verFin, q, erro } = await listarClientes(ctx, { q: sp.q ?? "", filtro });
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
      <PageHeader title="Clientes" sub="Quem o escritório representa, com processos, prazos e valores em aberto.">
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
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger-50 px-3 py-2 text-sm text-danger">{ERRO_EXPORTAR[sp.exportar]}</p>
      )}
      {erro && <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger-50 px-3 py-2 text-sm text-danger">Não foi possível carregar a lista de clientes agora. Atualize a página em instantes.</p>}
      <div className="mb-4">
        <NewPanel label="Novo cliente" open={!!sp.novo}>
          <ClientForm />
        </NewPanel>
      </div>
      <form className="mb-3 flex flex-wrap gap-2" action="/app/clientes" role="search">
        <input name="q" defaultValue={q} className="input w-72" placeholder="Nome, CPF/CNPJ, telefone ou e-mail" aria-label="Buscar cliente" />
        {filtro !== "todos" && <input type="hidden" name="f" value={filtro} />}
        <button className="btn-ghost">Buscar</button>
        {q && <Link href={href(filtro, false)} className="btn-link self-center">Limpar busca</Link>}
      </form>
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Filtros">
        {FILTROS.filter(([k]) => verFin || k !== "vencido").map(([k, label]) => (
          <Link key={k} href={href(k)} aria-current={filtro === k ? "page" : undefined}
            className={`badge px-3 py-1 text-ui ${filtro === k ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink hover:bg-sunken"}`}>
            {label}<span className={`tabular ${filtro === k ? "" : "text-muted"}`}>{contagem[k]}</span>
          </Link>
        ))}
      </nav>
      {rows.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {rows.slice(0, 300).map((c) => (
            <li key={c.id} className="card relative p-5 hover:bg-sunken">
              <Link href={`/app/clientes/${c.id}`} className="text-[1.0625rem] font-semibold text-ink after:absolute after:inset-0 hover:underline">{c.name}</Link>
              <p className="mt-0.5 text-small tabular text-muted">{[c.document ? formatDoc(c.document) : "", c.phone ? maskPhone(c.phone) : "", c.email].filter(Boolean).join(" · ") || "sem contato"}</p>
              {c.procs.length > 0 && (
                <ul className="relative z-10 mt-3 flex flex-wrap gap-1.5">
                  {c.procs.slice(0, 4).map((p) => <li key={p.id}><Link href={`/app/processos/${p.id}`} className="badge mono border-line bg-sheet text-ink-2 hover:bg-sunken">{p.numero_mask}</Link></li>)}
                  {c.procs.length > 4 && <li className="self-center text-caption tabular text-muted">+{c.procs.length - 4}</li>}
                </ul>
              )}
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {c.prazo && <span className="text-danger">Prazo <span className="mono">{dm(c.prazo)}</span></span>}
                {c.vencido > 0 && <span className="text-danger">Vencido: <strong className="mono font-semibold">{brl(c.vencido)}</strong></span>}
                {c.aVencer > 0 && <span className="text-ink-2">A vencer: <strong className="mono font-semibold text-ink">{brl(c.aVencer)}</strong></span>}
              </div>
              {c.notes && <p className="mt-2 line-clamp-2 text-sm text-ink-2">{c.notes}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>
          {q ? <><p className="font-semibold text-ink">Nenhum cliente encontrado para “{q}”.</p><p className="mt-1">Busque por parte do nome, CPF/CNPJ, telefone ou e-mail.</p><p className="mt-3"><Link href={href(filtro, false)} className="btn-ghost">Limpar busca</Link></p></>
            : filtro === "todos" ? <><p className="font-semibold text-ink">{VAZIO.todos}</p><p className="mt-3"><Link href="/app/clientes?novo=1" className="btn-brand">Cadastrar o primeiro cliente</Link></p></>
            : <><p>{VAZIO[filtro]}</p><p className="mt-3"><Link href={href("todos")} className="btn-ghost">Ver todos</Link></p></>}
        </Empty>
      )}
      {rows.length > 300 && <p className="hint mt-3 tabular">Mostrando 300 de {rows.length}. Refine a busca.</p>}
    </>
  );
}
