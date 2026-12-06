import { createHmac, timingSafeEqual } from "node:crypto";


/**
 * Confere o cabeçalho Stripe-Signature (esquema v1: HMAC-SHA256 de "t.corpo" com o segredo do endpoint),
 * em tempo constante, com tolerância de 5 minutos. O corpo precisa ser o texto cru recebido.
 */
export function verifyWebhookSignature(rawBody: string, header: string | null, now = Date.now(), secretEnv = process.env.STRIPE_WEBHOOK_SECRET) {
  const secrets = (secretEnv ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!secrets.length || !header) return false;
  let t = 0; const sigs: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = Number(v);
    else if (k === "v1") sigs.push(v);
  }
  if (!t || !sigs.length || Math.abs(now / 1000 - t) > 300) return false;
  for (const secret of secrets) {
    const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex"), "utf8");
    for (const s of sigs) {
      const got = Buffer.from(s, "utf8");
      if (got.length === expected.length && timingSafeEqual(got, expected)) return true;
    }
  }
  return false;
}
