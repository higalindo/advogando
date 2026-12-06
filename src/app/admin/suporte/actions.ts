"use server";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/auth";
import { sendPush } from "@/lib/push";
import { adminGuard, SEM_PERMISSAO } from "../guard";

type R = { ok: true } | { ok: false; error: string };
const fail = (error: string): R => ({ ok: false, error });
const idRe = /^[0-9a-f-]{36}$/i;

// Toda ação confere admin da plataforma (banco + lista de e-mails do ambiente) antes de usar a service role.
async function guard() {
  return adminGuard();
}

/** Atualiza as telas do admin e o selo "Ajuda" da barra lateral do app (chamados com resposta não vista). */
function revalidar(ticketId: string) {
  revalidatePath("/admin/suporte");
  revalidatePath(`/admin/suporte/${ticketId}`);
  revalidatePath("/app", "layout");
}

/** Resposta da equipe: grava a mensagem (o gatilho marca "respondido") e avisa quem abriu, no sino e no celular. */
export async function staffReply(ticketId: string, body: string): Promise<R> {
  const g = await guard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  if (!idRe.test(ticketId)) return fail("Chamado inválido.");
  const text = String(body ?? "").trim();
  if (!text) return fail("Escreva a resposta.");
  if (text.length > 5000) return fail("Resposta muito longa (máx. 5.000 caracteres).");
  const { data: t, error: eT } = await sb.from("support_tickets").select("id, office_id, user_id, subject").eq("id", ticketId).maybeSingle();
  if (eT) return fail("Não foi possível ler o chamado.");
  if (!t) return fail("Chamado não encontrado.");
  const { error } = await sb.from("support_messages").insert({ ticket_id: t.id, author_id: ctx.user.id, from_staff: true, body: text });
  if (error) return fail("Não foi possível enviar.");
  const link = `/app/ajuda/suporte/${t.id}`;
  const title = "O suporte respondeu";
  const resumo = `${t.subject}: ${text.slice(0, 120)}${text.length > 120 ? "…" : ""}`;
  // kind pode não existir se a migração não rodou: tenta com e sem.
  const notif = { user_id: t.user_id, office_id: t.office_id, title, body: resumo, link };
  const { error: e1 } = await sb.from("notifications").insert({ ...notif, kind: "suporte" });
  if (e1) await sb.from("notifications").insert(notif);
  // Push: respeita "Respostas do suporte" (profiles.prefs.notify_support; padrão ligado) e não mostra o texto da resposta.
  try {
    const { data: pf } = await sb.from("profiles").select("prefs").eq("id", t.user_id).maybeSingle();
    const prefs = (pf as { prefs?: Record<string, unknown> | null } | null)?.prefs;
    if (!prefs || prefs.notify_support !== false) {
      await sendPush([t.user_id], { title, body: `${t.subject.slice(0, 120)}. Toque para ler a resposta.`, url: link });
    }
  } catch { /* aviso é melhor esforço */ }
  try { await logActivity(t.office_id, ctx.user.id, "admin.support.replied", "support_ticket", t.id); } catch { /* log é melhor esforço */ }
  revalidar(t.id);
  return { ok: true };
}

export async function staffSetStatus(ticketId: string, status: "aberto" | "respondido" | "resolvido"): Promise<R> {
  const g = await guard();
  if (!g) return fail(SEM_PERMISSAO);
  const { ctx, sb } = g;
  if (!idRe.test(ticketId)) return fail("Chamado inválido.");
  if (!["aberto", "respondido", "resolvido"].includes(status)) return fail("Situação inválida.");
  const { data, error } = await sb.from("support_tickets").update({ status }).eq("id", ticketId).select("id, office_id");
  if (error) return fail("Não foi possível atualizar.");
  if (!data?.length) return fail("Chamado não encontrado.");
  try { await logActivity(data[0].office_id ?? null, ctx.user.id, "admin.support.status", "support_ticket", ticketId, { status }); } catch { /* log é melhor esforço */ }
  revalidar(ticketId);
  return { ok: true };
}
