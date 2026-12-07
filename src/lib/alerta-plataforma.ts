import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimitKey } from "@/lib/security";
import { sendPush } from "@/lib/push";
import { enviarEmail } from "@/lib/email";
import { escaparHtml } from "@/lib/email-templates";

/**
 * Alertas operacionais para os admins da plataforma (PLATFORM_ADMIN_EMAILS): push nos aparelhos de quem
 * é admin (profiles.is_platform_admin) e e-mail (Resend; sem RESEND_API_KEY, não envia e segue).
 * Deduplicação: no máximo 1 alerta por tipo a cada 6 h (rate_limits, sem migração nova).
 * Nunca lança. Não inclui segredos, só o nome do cron e a mensagem de erro (cortada).
 */

const DEDUP_SEGUNDOS = 6 * 3600;
/**
 * Reserva em memória da instância: se o banco do rate limit estiver fora (o caso típico de alerta), o
 * rateLimitKey deixa passar (fail-open). Sem esta trava, cada rodada de cada cron mandaria um e-mail.
 * Com ela, cada instância manda no máximo 1 alerta por tipo a cada 6 h, mesmo com o banco caído.
 */
const ultimoEnvioLocal = new Map<string, number>();

function emailsAdmins() {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@"));
}

export async function alertarAdmins(tipo: string, titulo: string, texto: string): Promise<{ enviado: boolean; motivo?: string }> {
  try {
    const emails = emailsAdmins();
    if (!emails.length) return { enviado: false, motivo: "sem-admins" };
    // Se o banco do rate limit falhar, deixa passar: melhor um alerta repetido que nenhum.
    const agora = Date.now();
    const local = ultimoEnvioLocal.get(tipo);
    if (local && agora - local < DEDUP_SEGUNDOS * 1000) return { enviado: false, motivo: "repetido" };
    if (!(await rateLimitKey("alerta-plataforma", tipo, 1, DEDUP_SEGUNDOS, { failClosed: false }))) return { enviado: false, motivo: "repetido" };
    ultimoEnvioLocal.set(tipo, agora);

    const corpo = texto.slice(0, 1500);
    const { data: perfis } = await createAdminClient().from("profiles")
      .select("id, email, is_platform_admin, is_blocked").in("email", emails);
    const ids = ((perfis ?? []) as { id: string; is_platform_admin: boolean; is_blocked: boolean }[])
      .filter((p) => p.is_platform_admin && !p.is_blocked).map((p) => String(p.id));
    await sendPush(ids, { title: `Advogando · ${titulo}`.slice(0, 120), body: corpo.slice(0, 240), url: "/admin", tag: `alerta:${tipo}` }, { urgency: "high", ttl: 6 * 3600 });

    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2933">
<p style="font-size:16px;font-weight:bold">${escaparHtml(titulo)}</p>
<pre style="white-space:pre-wrap;font-family:inherit">${escaparHtml(corpo)}</pre>
<p style="color:#7b8794;font-size:12px">Alerta automático do Advogando (tipo: ${escaparHtml(tipo)}). Próximo alerta deste tipo só daqui a 6 h.</p></div>`;
    await Promise.all(emails.map((to) => enviarEmail({
      to, subject: `[Advogando] ${titulo}`.slice(0, 150), html, text: `${titulo}\n\n${corpo}\n\nAlerta automático (tipo: ${tipo}). Próximo alerta deste tipo só daqui a 6 h.`, tag: "alerta",
    }).catch(() => null)));
    return { enviado: true };
  } catch (e) {
    console.error("alerta plataforma", (e as Error)?.message);
    return { enviado: false, motivo: "erro" };
  }
}

/**
 * Envolve o GET de um cron: exceção vira resposta 500 e alerta aos admins (tipo "cron:<nome>"); resposta 5xx
 * devolvida pelo próprio cron (erro capturado lá dentro) também alerta.
 * Uso: `export const GET = comAlertaDeFalha("billing", executar);`
 */
export function comAlertaDeFalha(nome: string, fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      const res = await fn(req);
      // Crons que capturam o próprio erro (financeiro, billing, comprovantes acumulam erros) respondem 5xx sem
      // lançar: também avisam os admins, com o começo da resposta (só contagens e mensagens de erro, sem segredos).
      if (res.status >= 500) {
        let corpo = "";
        try { corpo = (await res.clone().text()).slice(0, 500); } catch { /* sem corpo */ }
        await alertarAdmins(`cron:${nome}`, `Cron ${nome} terminou com erro`, `O cron /api/cron/${nome} respondeu ${res.status}:\n${corpo}`);
      }
      return res;
    } catch (e) {
      const msg = ((e as Error)?.message ?? String(e)).slice(0, 500);
      console.error(`[cron ${nome}] falhou`, msg);
      await alertarAdmins(`cron:${nome}`, `Cron ${nome} falhou`, `O cron /api/cron/${nome} lançou uma exceção:\n${msg}`);
      return NextResponse.json({ error: "falha", cron: nome }, { status: 500 });
    }
  };
}
