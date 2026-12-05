import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { CATEGORIA_LABEL, anexosDe } from "@/app/app/(shell)/ajuda/suporte/status";
import { AnexosList } from "@/app/app/(shell)/ajuda/suporte/anexos";
import { H1, dt } from "../../ui";
import { StaffReply, StaffStatus } from "../reply";

export const metadata = { title: "Chamado" };

type Ticket = { id: string; office_id: string; user_id: string; subject: string; category: string; status: string; context: Record<string, string> | null; created_at: string };
type Msg = { id: string; author_id: string | null; from_staff: boolean; body: string; created_at: string; attachments?: unknown };

export default async function ChamadoAdmin({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <p className="text-sm">Chamado inválido. <Link href="/admin/suporte" className="underline">Voltar</Link></p>;
  const sb = createAdminClient();
  const { data: t } = await sb.from("support_tickets").select("id, office_id, user_id, subject, category, status, context, created_at").eq("id", id).maybeSingle();
  const ticket = t as Ticket | null;
  if (!ticket) return <p className="text-sm">Chamado não encontrado. <Link href="/admin/suporte" className="underline">Voltar</Link></p>;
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
      <Link href="/admin/suporte" className="text-sm underline-offset-4 hover:underline">← Chamados</Link>
      <H1>{ticket.subject}</H1>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-3">
          <ol className="space-y-3" aria-label="Mensagens">
            {msgs.map((m) => (
              <li key={m.id} className={`card p-4 ${m.from_staff ? "border-brand/30 bg-brand-50/40" : ""}`}>
                <p className="text-xs text-muted"><strong className="text-ink">{m.from_staff ? "Suporte" : (prof?.full_name || prof?.email || "Cliente")}</strong> · {dt(m.created_at)}</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{m.body}</p>
                <AnexosList ticketId={ticket.id} anexos={anexosDe(m.attachments)} />
              </li>
            ))}
          </ol>
          <StaffReply id={ticket.id} />
        </div>
        <aside className="card space-y-3 p-4 text-sm">
          {/* Selo e seletor ficam juntos no cliente (o selo muda na hora). key: a resposta da equipe muda a situação no servidor e o componente reinicia com ela. */}
          <StaffStatus key={ticket.status} id={ticket.id} status={ticket.status} />
          <dl className="space-y-1.5">
            <div><dt className="text-xs text-muted">Categoria</dt><dd>{CATEGORIA_LABEL[ticket.category] ?? ticket.category}</dd></div>
            <div><dt className="text-xs text-muted">Aberto em</dt><dd>{dt(ticket.created_at)}</dd></div>
            <div><dt className="text-xs text-muted">Escritório</dt><dd>{off?.name ?? "—"} <span className="text-xs text-muted">({off?.plan} · {off?.status})</span></dd></div>
            <div><dt className="text-xs text-muted">Quem abriu</dt><dd>{prof?.full_name || "—"}<span className="block text-xs text-muted">{prof?.email}</span></dd></div>
            {ctxEntries.map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="mono break-all text-xs">{String(v)}</dd></div>
            ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}
