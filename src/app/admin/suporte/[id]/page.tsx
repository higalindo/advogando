import Link from "@/components/link";
import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { planName } from "@/lib/plans";
import { CATEGORIA_LABEL, anexosDe } from "@/app/app/(shell)/ajuda/suporte/status";
import { AnexosList } from "@/app/app/(shell)/ajuda/suporte/anexos";
import { ArrowLeft } from "lucide-react";
import { dt } from "../../ui";
import { StaffReply, StaffStatus } from "../reply";

export const metadata = { title: "Chamado" };

type Ticket = { id: string; office_id: string; user_id: string; subject: string; category: string; status: string; context: Record<string, string> | null; created_at: string };
type Msg = { id: string; author_id: string | null; from_staff: boolean; body: string; created_at: string; attachments?: unknown };

export default async function ChamadoAdmin({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <p className="text-small">Chamado inválido. <Link href="/admin/suporte" className="underline">Voltar</Link></p>;
  const sb = createAdminClient();
  const { data: t } = await sb.from("support_tickets").select("id, office_id, user_id, subject, category, status, context, created_at").eq("id", id).maybeSingle();
  const ticket = t as Ticket | null;
  if (!ticket) return <p className="text-small">Chamado não encontrado. <Link href="/admin/suporte" className="underline">Voltar</Link></p>;
  const mcols = "id, author_id, from_staff, body, created_at";
  const [m1, { data: off }, { data: prof }] = await Promise.all([
    sb.from("support_messages").select(`${mcols}, attachments`).eq("ticket_id", id).order("created_at", { ascending: true }).limit(500),
    sb.from("offices").select("id, name, plan, status").eq("id", ticket.office_id).maybeSingle(),
    sb.from("profiles").select("full_name, email").eq("id", ticket.user_id).maybeSingle(),
  ]);
  // Sem a coluna de anexos (migração antiga): lê só o texto.
  const m2 = m1.error ? await sb.from("support_messages").select(mcols).eq("ticket_id", id).order("created_at", { ascending: true }).limit(500) : null;
  const msgs = ((m2 ? m2.data : m1.data) ?? []) as Msg[];
  const ctxEntries = Object.entries(ticket.context ?? {});

  return (
    <div className="space-y-5">
      <Link href="/admin/suporte" className="inline-flex items-center gap-1 rounded-sm text-ui text-ink-2 underline-offset-4 hover:text-ink hover:underline"><ArrowLeft className="size-4" aria-hidden />Chamados</Link>
      <div>
        <p className="eyebrow">Chamado · {CATEGORIA_LABEL[ticket.category] ?? ticket.category}</p>
        <h1 className="mt-2 text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{ticket.subject}</h1>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          <ol className="space-y-3" aria-label="Mensagens">
            {msgs.map((m) => (
              <li key={m.id} className={`card p-5 ${m.from_staff ? "border-brand/30 bg-brand-50/40" : ""}`}>
                <p className="text-caption text-muted"><strong className="text-small font-semibold text-ink">{m.from_staff ? "Suporte" : (prof?.full_name || prof?.email || "Cliente")}</strong> · <time className="tabular">{dt(m.created_at)}</time></p>
                <p className="mt-2 whitespace-pre-wrap break-words text-body text-ink">{m.body}</p>
                <AnexosList ticketId={ticket.id} anexos={anexosDe(m.attachments)} />
              </li>
            ))}
          </ol>
          <StaffReply id={ticket.id} />
        </div>
        <aside className="card h-fit space-y-4 p-5 text-small lg:sticky lg:top-32">
          {/* Selo e seletor ficam juntos no cliente (o selo muda na hora). key: a resposta da equipe muda a situação no servidor e o componente reinicia com ela. */}
          <StaffStatus key={ticket.status} id={ticket.id} status={ticket.status} />
          <dl className="space-y-3 border-t border-line pt-4">
            <div><dt className="text-caption text-muted">Categoria</dt><dd>{CATEGORIA_LABEL[ticket.category] ?? ticket.category}</dd></div>
            <div><dt className="text-caption text-muted">Aberto em</dt><dd className="text-data">{dt(ticket.created_at)}</dd></div>
            <div><dt className="text-caption text-muted">Escritório</dt><dd>{off?.name ?? "—"} <span className="text-caption text-muted">({off?.plan ? planName(off.plan) : "—"} · {off?.status})</span></dd></div>
            <div><dt className="text-caption text-muted">Quem abriu</dt><dd>{prof?.full_name || "—"}<span className="block text-caption text-muted">{prof?.email}</span></dd></div>
            {ctxEntries.map(([k, v]) => (
              <div key={k}><dt className="text-caption text-muted">{k}</dt><dd className="text-data break-all">{String(v)}</dd></div>
            ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}
