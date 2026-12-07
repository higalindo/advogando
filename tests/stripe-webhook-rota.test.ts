import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos, falso, definirFalsos, STRIPE_FALSO } from "./_modulos.ts";
import { supabaseFalso } from "./_supabase-falso.ts";

// Rota do webhook com a assinatura, o processamento e o banco simulados: confere a idempotência pelo id do evento.
apelidos({
  "next/server": "export const NextResponse = { json: (b, i) => new Response(JSON.stringify(b), { status: i?.status ?? 200, headers: { 'content-type': 'application/json' } }) };",
  "@/lib/supabase/server": falso(["createAdminClient"]),
  "@/lib/stripe": STRIPE_FALSO,
  "@/lib/stripe-eventos": falso(["handleStripeEvent"]),
});
const { POST } = await import("../src/app/api/webhooks/stripe/route.ts");

let processados: string[];
let banco: ReturnType<typeof supabaseFalso>;

beforeEach(() => {
  processados = [];
  banco = supabaseFalso({ webhook_events: [] }, { unicos: { webhook_events: ["id"] } });
  definirFalsos({
    createAdminClient: (() => banco.sb) as never,
    verifyWebhookSignature: ((_raw: string, header: string | null) => header === "t=1,v1=ok") as never,
    handleStripeEvent: (async (_sb: unknown, type: string, objId: string) => { processados.push(`${type}:${objId}`); return "ok"; }) as never,
  });
});

const evento = (id: string, type = "invoice.paid", obj = "in_1") => JSON.stringify({ id, type, data: { object: { id: obj } } });
const req = (body: string, assinatura = "t=1,v1=ok") => new Request("https://advogando.io/api/webhooks/stripe", {
  method: "POST", body, headers: { "stripe-signature": assinatura },
});

test("assinatura inválida: 400 e nada processado", async () => {
  const r = await POST(req(evento("evt_1"), "t=1,v1=errada"));
  assert.equal(r.status, 400);
  assert.equal(processados.length, 0);
});

test("payload fora do formato: 400", async () => {
  assert.equal((await POST(req(evento("nao_evt")))).status, 400);
  assert.equal((await POST(req("{lixo"))).status, 400);
  assert.equal(processados.length, 0);
});

test("evento repetido (mesmo id) depois de processado: responde duplicate e não processa de novo", async () => {
  const r1 = await POST(req(evento("evt_A1")));
  assert.equal(r1.status, 200);
  assert.equal(banco.db.webhook_events.length, 1);
  assert.ok(banco.db.webhook_events[0].processed_at);
  const r2 = await POST(req(evento("evt_A1")));
  assert.equal(r2.status, 200);
  assert.deepEqual(await r2.json(), { ok: true, duplicate: true });
  assert.deepEqual(processados, ["invoice.paid:in_1"]);
});

test("evento registrado mas não concluído (falha antes): reprocessa no reenvio", async () => {
  banco.db.webhook_events.push({ id: "evt_B1", type: "invoice.paid", processed_at: null });
  const r = await POST(req(evento("evt_B1")));
  assert.equal(r.status, 200);
  assert.deepEqual(processados, ["invoice.paid:in_1"]);
  assert.ok(banco.db.webhook_events[0].processed_at);
});

test("erro no processamento: 500 (a Stripe reenvia) e o evento fica sem processed_at", async () => {
  definirFalsos({ handleStripeEvent: (async () => { throw new Error("banco fora"); }) as never });
  const r = await POST(req(evento("evt_C1")));
  assert.equal(r.status, 500);
  assert.equal(banco.db.webhook_events[0].processed_at, undefined);
});
