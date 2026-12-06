import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { Empty } from "@/components/app/bits";
import { SUPORTE_PRAZO_RESPOSTA } from "@/lib/suporte";
import { ReplyForm, ResolveButton } from "../form";
import { AnexosList } from "../anexos";
import { MarkTicketSeen } from "./seen";
import { STATUS_LABEL, STATUS_CLS, CATEGORIA_LABEL, anexosDe } from "../status";

export const metadata: Metadata = { title: "Chamado" };

type Ticket = { id: string; subject: string; category: string; status: string; context: Record<string, string> | null; created_at: string; user_id: string; user_unread?: boolean };
type Msg = { id: string; author_id: string | null; from_staff: boolean; body: string; created_at: string; attachments?: unknown };

const fmt = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const REF_HREF: Record<string, (id: string) => string> = {
  publicacao: (id) => `/app/publicacoes/${id}`,
  processo: (id) => `/app/processos/${id}`,
  cliente: (id) => `/app/clientes/${id}`,
  prazo: () => "/app/agenda",
};
const REF_LABEL: Record<string, string> = { publicacao: "a publicação", processo: "o processo", cliente: "o cliente", prazo: "o prazo" };

function Voltar() {
  return <Link href="/app/ajuda/suporte" className="btn-link inline-flex items-center gap-1"><ArrowLeft size={14} aria-hidden />Chamados</Link>;
}

export default async function Chamado({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ novo?: string; anexo?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const naoAchou = (
    <div className="space-y-4">
      <Voltar />
      <Empty action={<Link href="/app/ajuda/suporte" className="btn-ghost">Ver meus chamados</Link>}>Chamado não encontrado.</Empty>
    </div>
  );
  if (!/^[0-9a-f-]{36}$/i.test(id)) return naoAchou;
  const { supabase, office, user, role } = await requireOffice();
  // Colunas user_unread/attachments podem faltar (migração antiga): tenta com elas e cai para sem.
  const tcols = "id, subject, category, status, context, created_at, user_id";
  const t1 = await supabase.from("support_tickets").select(`${tcols}, user_unread`).eq("id", id).eq("office_id", office.id).maybeSingle();
  const t2 = t1.error ? await supabase.from("support_tickets").select(tcols).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const ticket = ((t2 ? t2.data : t1.data) ?? null) as Ticket | null;
  if (!ticket) return naoAchou;
  const mcols = "id, author_id, from_staff, body, created_at";
  const m1 = await supabase.from("support_messages").select(`${mcols}, attachments`).eq("ticket_id", ticket.id).order("created_at", { ascending: true }).limit(500);
  const m2 = m1.error ? await supabase.from("support_messages").select(mcols).eq("ticket_id", ticket.id).order("created_at", { ascending: true }).limit(500) : null;
  const msgs = ((m2 ? m2.data : m1.data) ?? []) as Msg[];

  // Quem abriu viu a resposta: apaga o aviso da lateral (só a própria pessoa; o RLS não deixa o cliente editar o chamado).
  // O layout não é refeito em navegação no cliente: <MarkTicketSeen> chama uma ação que revalida a lateral.
  const marcarVisto = ticket.user_id === user.id && !!ticket.user_unread;
  if (marcarVisto) {
    await createAdminClient().from("support_tickets").update({ user_unread: false }).eq("id", ticket.id).eq("office_id", office.id).eq("user_id", user.id);
  }

  const autores = [...new Set(msgs.filter((m) => !m.from_staff && m.author_id && m.author_id !== user.id).map((m) => m.author_id as string))];
  const nomes = new Map<string, string>();
  if (autores.length) {
    const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", autores);
    for (const p of (ps ?? []) as { id: string; full_name: string | null; email: string }[]) nomes.set(p.id, p.full_name || p.email);
  }
  const resolvido = ticket.status === "resolvido";
  const podeEncerrar = ticket.user_id === user.id || role === "owner" || role === "admin";
  const ref = ticket.context?.ref?.split(":");
  const refHref = ref && REF_HREF[ref[0]] ? REF_HREF[ref[0]](ref[1]) : null;

  return (
    <div className="space-y-5">
      {marcarVisto && <MarkTicketSeen id={ticket.id} />}
      <Voltar />
      {sp.novo && <p role="status" className="rounded-lg border border-brand/30 bg-brand-50 p-3 text-sm text-brand-700">Chamado aberto. {SUPORTE_PRAZO_RESPOSTA} Avisamos no sino e no celular quando houver resposta.</p>}
      {sp.anexo === "falhou" && <p role="alert" className="rounded-lg border border-warn/40 bg-warn-50 p-3 text-sm text-ink">Os arquivos não foram anexados. Envie de novo pela resposta abaixo.</p>}
      <header className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{CATEGORIA_LABEL[ticket.category] ?? ticket.category}</p>
          <h1 className="mt-2 break-words text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{ticket.subject}</h1>
          <p className="mt-2 text-small text-muted">Aberto em <span className="font-mono tabular-nums">{fmt(ticket.created_at)}</span>
            {refHref && <> · sobre <Link href={refHref} className="underline underline-offset-2">{REF_LABEL[ref![0]]}</Link></>}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className={`badge ${STATUS_CLS[ticket.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[ticket.status] ?? ticket.status}</span>
          {podeEncerrar && <ResolveButton id={ticket.id} resolvido={resolvido} />}
        </div>
      </header>

      <ol className="space-y-3" aria-label="Mensagens">
        {msgs.map((m) => {
          const mine = !m.from_staff && m.author_id === user.id;
          const quem = m.from_staff ? "Suporte Advogando" : mine ? "Você" : (m.author_id && nomes.get(m.author_id)) || "Equipe do escritório";
          return (
            <li key={m.id} className={`card max-w-3xl px-5 py-4 ${m.from_staff ? "rounded-tl-md border-brand/30 bg-brand-50/40" : mine ? "ml-auto rounded-tr-md" : "rounded-tl-md"}`}>
              <p className="flex items-center gap-2 text-small text-muted">
                <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border font-display text-[0.8125rem] font-semibold ${m.from_staff ? "border-brand/30 bg-sheet text-brand-700" : "border-line bg-sunken text-ink-2"}`}>{quem.slice(0, 1).toUpperCase()}</span>
                <strong className="text-ink">{quem}</strong> · <time dateTime={m.created_at} className="font-mono tabular-nums">{fmt(m.created_at)}</time>
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink">{m.body}</p>
              <AnexosList ticketId={ticket.id} anexos={anexosDe(m.attachments)} />
            </li>
          );
        })}
      </ol>
      {ticket.status === "aberto" && msgs.length > 0 && !msgs[msgs.length - 1].from_staff && (
        <p className="text-sm text-muted">Recebemos sua mensagem. {SUPORTE_PRAZO_RESPOSTA}</p>
      )}
      <ReplyForm id={ticket.id} resolvido={resolvido} />
    </div>
  );
}
