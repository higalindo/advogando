import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { SITE } from "@/lib/site";
import { SUPORTE_PRAZO_RESPOSTA, suporteWhatsapp } from "@/lib/suporte";
import { PageHeader, Empty, relTime } from "@/components/app/bits";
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
        <Empty action={<a href={`mailto:${SITE.email}`} className="btn-primary">{SITE.email}</a>}>
          A central de chamados ainda não está disponível nesta conta. Escreva para o suporte por e-mail.
        </Empty>
      </>
    );
  }

  return (
    <>
      <Link href="/app/ajuda" className="btn-link inline-flex items-center gap-1"><ArrowLeft size={14} aria-hidden />Ajuda</Link>
      <PageHeader title="Suporte" sub={`Conversas com a equipe do Advogando. ${SUPORTE_PRAZO_RESPOSTA} Você recebe aviso quando houver resposta.`} />
      {wa && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <a href={wa.href} target="_blank" rel="noopener noreferrer" className="btn-ghost"><MessageCircle size={15} aria-hidden />Falar no WhatsApp</a>
          {wa.horario && <span className="text-small text-muted">Atendimento: {wa.horario}</span>}
        </p>
      )}
      <div className="mb-6">
        <NewPanel label="Abrir chamado" open={!!sp.novo}>
          <TicketForm defaults={defaults} />
        </NewPanel>
      </div>
      {socio && (
        <nav className="mb-4 flex gap-2" aria-label="Quais chamados">
          {([["minhas", "Meus chamados", "/app/ajuda/suporte"], ["escritorio", "Do escritório", "/app/ajuda/suporte?ver=escritorio"]] as const).map(([k, l, h]) => (
            <Link key={k} href={h} aria-current={ver === k ? "page" : undefined}
              className={`badge px-3 py-1 text-ui ${ver === k ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink hover:bg-sunken"}`}>{l}</Link>
          ))}
        </nav>
      )}
      {tickets.length ? (
        <ul className="card divide-y divide-line">
          {tickets.map((t) => (
            <li key={t.id}>
              <Link href={`/app/ajuda/suporte/${t.id}`} className="flex flex-wrap items-center gap-3 p-4 hover:bg-sunken">
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm ${t.status === "respondido" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{t.subject}</p>
                  <p className="text-small text-muted">
                    {CATEGORIA_LABEL[t.category] ?? t.category}
                    {ver === "escritorio" && <> · {nomes.get(t.user_id) ?? "Equipe"}</>}
                    {" · "}atualizado {relTime(t.last_message_at, now)}
                  </p>
                </div>
                <span className={`badge ${STATUS_CLS[t.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[t.status] ?? t.status}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty action={<Link href="/app/ajuda/suporte?novo=1" className="btn-primary">Abrir chamado</Link>}>
          {ver === "escritorio" ? "Ninguém do escritório abriu chamado ainda." : "Você ainda não abriu nenhum chamado."}
        </Empty>
      )}
    </>
  );
}
