import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { SITE } from "@/lib/site";
import { SUPORTE_PRAZO_RESPOSTA, suporteWhatsapp } from "@/lib/suporte";
import { PageHeader, Empty, SectionHeader, relTime } from "@/components/app/bits";
import { CaixaEntrada } from "@/components/illustrations";
import { NewPanel } from "@/components/app/action";
import { TicketForm } from "./form";
import { STATUS_LABEL, STATUS_CLS, CATEGORIA_LABEL } from "./status";

export const metadata: Metadata = { title: "Suporte" };

type Ticket = { id: string; subject: string; category: string; status: string; last_message_at: string; created_at: string; user_id: string };

const REF_RE = /^(publicacao|prazo|processo|cliente):[0-9a-f-]{36}$/i;

export default async function Suporte({ searchParams }: {
  searchParams: Promise<{ novo?: string; assunto?: string; mensagem?: string; categoria?: string; ref?: string; de?: string; ver?: string }>;
}) {
  const sp = await searchParams;
  const { supabase, office, user, role } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  const ver = socio && sp.ver === "escritorio" ? "escritorio" : "minhas";

  let q = supabase.from("support_tickets").select("id, subject, category, status, last_message_at, created_at, user_id").eq("office_id", office.id);
  if (ver === "minhas") q = q.eq("user_id", user.id);
  const { data, error } = await q.order("last_message_at", { ascending: false }).limit(100);
  const tickets = (data ?? []) as Ticket[];

  // Nomes de quem abriu (na visão do escritório)
  const nomes = new Map<string, string>();
  if (ver === "escritorio" && tickets.length) {
    const ids = [...new Set(tickets.map((t) => t.user_id))];
    const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
    for (const p of (ps ?? []) as { id: string; full_name: string | null; email: string }[]) nomes.set(p.id, p.full_name || p.email);
  }

  const defaults = {
    subject: (sp.assunto ?? "").slice(0, 140),
    body: (sp.mensagem ?? "").slice(0, 2000),
    category: sp.categoria,
    ref: sp.ref && REF_RE.test(sp.ref) ? sp.ref : undefined,
    page: sp.de && sp.de.startsWith("/app/") ? sp.de.slice(0, 200) : undefined,
  };
  const now = Date.now();
  const wa = suporteWhatsapp();

  if (error) {
    return (
      <>
        <Link href="/app/ajuda" className="btn-link inline-flex items-center gap-1"><ArrowLeft size={14} aria-hidden />Ajuda</Link>
        <PageHeader title="Suporte" />
        <Empty ilustracao={<CaixaEntrada size={120} />} title="Fale com a gente por e-mail" action={<a href={`mailto:${SITE.email}`} className="btn-primary">{SITE.email}</a>}>
          A central de chamados ainda não está disponível nesta conta. Escreva para o suporte por e-mail.
        </Empty>
      </>
    );
  }

  return (
    <>
      <Link href="/app/ajuda" className="btn-link inline-flex items-center gap-1"><ArrowLeft size={14} aria-hidden />Ajuda</Link>
      <PageHeader overline="Central de ajuda" title="Suporte" sub={`Conversas com a equipe do Advogando. ${SUPORTE_PRAZO_RESPOSTA} Você recebe aviso quando houver resposta.`} />
      {wa && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <a href={wa.href} target="_blank" rel="noopener noreferrer" className="btn-ghost"><MessageCircle size={16} strokeWidth={1.5} aria-hidden />Falar no WhatsApp</a>
          {wa.horario && <span className="text-small text-muted">Atendimento: {wa.horario}</span>}
        </p>
      )}
      <div className="mb-6">
        <NewPanel label="Abrir chamado" open={!!sp.novo}>
          <TicketForm defaults={defaults} />
        </NewPanel>
      </div>
      {socio && (
        <nav className="mb-4 inline-flex gap-1 rounded-full border border-line bg-sunken/70 p-1" aria-label="Quais chamados">
          {([["minhas", "Meus chamados", "/app/ajuda/suporte"], ["escritorio", "Do escritório", "/app/ajuda/suporte?ver=escritorio"]] as const).map(([k, l, h]) => (
            <Link key={k} href={h} aria-current={ver === k ? "page" : undefined}
              className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${ver === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>{l}</Link>
          ))}
        </nav>
      )}
      {tickets.length ? (
        <>
        <SectionHeader title="Chamados" count={tickets.length} />
        <ul className="card divide-y divide-line overflow-hidden">
          {tickets.map((t) => (
            <li key={t.id}>
              <Link href={`/app/ajuda/suporte/${t.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5 transition-quick hover:bg-sunken/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand">
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm ${t.status === "respondido" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{t.subject}</p>
                  <p className="text-small text-muted">
                    {CATEGORIA_LABEL[t.category] ?? t.category}
                    {ver === "escritorio" && <> · {nomes.get(t.user_id) ?? "Equipe"}</>}
                    {" · "}atualizado <span className="font-mono tabular-nums">{relTime(t.last_message_at, now)}</span>
                  </p>
                </div>
                <span className={`badge ${STATUS_CLS[t.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[t.status] ?? t.status}</span>
              </Link>
            </li>
          ))}
        </ul>
        </>
      ) : (
        <Empty ilustracao={<CaixaEntrada size={120} />} title="Nenhum chamado por aqui" action={<Link href="/app/ajuda/suporte?novo=1" className="btn-primary">Abrir chamado</Link>}>
          {ver === "escritorio" ? "Ninguém do escritório abriu chamado ainda." : "Você ainda não abriu nenhum chamado."}
        </Empty>
      )}
    </>
  );
}
