import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/security";
import { APP_URL } from "@/lib/site";
import { escaparHtml } from "@/lib/email-templates";
import { conferirSaida, segredoResumoEmail } from "@/lib/resumo-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Deixar de receber" do resumo da manhã por e-mail, sem login (link assinado no rodapé do e-mail).
 *  - GET: só mostra a confirmação com um botão (leitores de link e antivírus de e-mail abrem links sozinhos;
 *    por isso abrir não desliga nada).
 *  - POST: confere a assinatura (HMAC do id da pessoa) e grava profiles.prefs.resumo_email = false.
 *    Também atende o "cancelar com um clique" dos provedores de e-mail (RFC 8058), que chega como POST.
 * Religar: Avisos › Preferências, no app.
 */

const segredo = () => segredoResumoEmail({ RESUMO_EMAIL_SEGREDO: process.env.RESUMO_EMAIL_SEGREDO, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY });

function pagina(titulo: string, corpo: string, status = 200) {
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaparHtml(titulo)}</title></head>`
    + `<body style="margin:0;background:#f5f7fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#3e4c59">`
    + `<main style="max-width:480px;margin:48px auto;padding:28px 32px;background:#fff;border:1px solid #e4e7eb;border-radius:12px;line-height:1.6">`
    + `<p style="margin:0 0 12px;font-weight:700;color:#1f4d3a">Advogando</p><h1 style="margin:0 0 12px;font-size:20px;color:#1f2933">${escaparHtml(titulo)}</h1>${corpo}</main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

const linkPrefs = `<p style="margin:16px 0 0;font-size:14px">Para religar ou escolher outros avisos: <a href="${escaparHtml(`${APP_URL}/app/notificacoes?aba=preferencias`)}" style="color:#1f4d3a">Avisos › Preferências</a>.</p>`;
const invalido = () => pagina("Link inválido", `<p>Este link não vale mais. Desligue o resumo por e-mail em Avisos › Preferências, no app.</p>${linkPrefs}`, 400);

function lerParams(url: URL) {
  return { u: url.searchParams.get("u") ?? "", t: url.searchParams.get("t") ?? "" };
}

export async function GET(req: Request) {
  const { u, t } = lerParams(new URL(req.url));
  if (!conferirSaida(u, t, segredo())) return invalido();
  const acao = `/api/resumo-email/sair?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`;
  return pagina("Deixar de receber o resumo por e-mail?",
    `<p>Você deixa de receber o resumo da manhã por e-mail. Os avisos no app (sino) e no celular continuam como estão.</p>`
    + `<form method="post" action="${escaparHtml(acao)}" style="margin:20px 0 0"><button type="submit" style="padding:12px 22px;border:0;border-radius:8px;background:#1f4d3a;color:#fff;font-weight:600;font-size:15px;cursor:pointer">Deixar de receber</button></form>`
    + linkPrefs);
}

export async function POST(req: Request) {
  if (!(await rateLimit("resumo-email-sair", 30, 600))) return pagina("Muitos pedidos", "<p>Aguarde alguns minutos e tente de novo.</p>", 429);
  const { u, t } = lerParams(new URL(req.url));
  if (!conferirSaida(u, t, segredo())) return invalido();
  const sb = createAdminClient();
  const patch = { resumo_email: false };
  try {
    // Atômico pela função da migração 20261214000200_1; sem ela, lê e grava.
    const { error } = await sb.rpc("profile_prefs_merge_admin", { p_user: u, p_patch: patch });
    if (error) {
      const { data, error: e1 } = await sb.from("profiles").select("prefs").eq("id", u).maybeSingle();
      if (e1) throw new Error("prefs");
      const atual = (data as { prefs?: unknown } | null)?.prefs;
      const base = atual && typeof atual === "object" && !Array.isArray(atual) ? (atual as Record<string, unknown>) : {};
      const { error: e2 } = await sb.from("profiles").update({ prefs: { ...base, ...patch } }).eq("id", u);
      if (e2) throw new Error("prefs");
    }
  } catch {
    return pagina("Não deu certo agora", `<p>Não foi possível salvar agora. Tente de novo em instantes ou desligue em Avisos › Preferências, no app.</p>${linkPrefs}`, 500);
  }
  return pagina("Pronto", `<p>Você não vai mais receber o resumo da manhã por e-mail.</p>${linkPrefs}`);
}
