import "server-only";
import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/server";

let configured = false;
function setup() {
  if (configured) return true;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? `mailto:${process.env.NEXT_PUBLIC_SITE_EMAIL ?? "contato@advogando.com.br"}`, pub, priv);
  configured = true;
  return true;
}

export type PushOptions = {
  /** Segundos que o serviço de push guarda a mensagem se o aparelho estiver offline (padrão 3600). */
  ttl?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
};

/** Campos que o service worker (public/sw.js) lê. `tag` agrupa avisos do mesmo assunto (ex.: "prazo:<id>"). */
export type PushPayload = { title: string; body: string; url: string; tag?: string; renotify?: boolean; requireInteraction?: boolean };

/** Envia push para os aparelhos dos usuários. Assinaturas expiradas (404/410) são apagadas. Nunca lança. */
export async function sendPush(userIds: string[], payload: PushPayload, opts: PushOptions = {}) {
  if (!userIds.length || !setup()) return;
  const sb = createAdminClient();
  const { data: subs } = await sb.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", userIds);
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload),
        { TTL: opts.ttl ?? 3600, ...(opts.urgency ? { urgency: opts.urgency } : {}) });
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from("push_subscriptions").delete().eq("id", s.id);
    }
  }));
}
