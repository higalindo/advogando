import { test } from "node:test";
import assert from "node:assert/strict";
import { enviarViaResend, mascararEmail, montarPedidoResend, remetente, REMETENTE_PADRAO, RESEND_URL } from "../src/lib/email-core.ts";
import { emailAvisoSeguranca, emailBoasVindas, emailVerificacao, escaparHtml } from "../src/lib/email-templates.ts";

const MSG = { to: "maria.souza@gmail.com", subject: "Olá", html: "<p>oi</p>", text: "oi", tag: "boas-vindas", idempotencyKey: "boas-vindas/u1" };

test("payload do Resend: remetente, destinatário, cabeçalhos e chave de idempotência", () => {
  const { url, init } = montarPedidoResend(MSG, { apiKey: "re_teste", from: null });
  assert.equal(url, RESEND_URL);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer re_teste");
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.headers["Idempotency-Key"], "boas-vindas/u1");
  const body = JSON.parse(init.body);
  assert.deepEqual(body, {
    from: REMETENTE_PADRAO, to: ["maria.souza@gmail.com"], subject: "Olá", html: "<p>oi</p>", text: "oi",
    tags: [{ name: "categoria", value: "boas-vindas" }],
  });
  const outro = JSON.parse(montarPedidoResend({ ...MSG, subject: "A\r\nBcc: x@y.com", tag: "tag inválida!" }, { apiKey: "k", from: "Escritório <a@b.com>\r\n" }).init.body);
  assert.equal(outro.from, "Escritório <a@b.com>");
  assert.doesNotMatch(outro.subject, /[\r\n]/);
  assert.equal(outro.tags, undefined);
  assert.equal(montarPedidoResend({ ...MSG, idempotencyKey: undefined }, { apiKey: "k" }).init.headers["Idempotency-Key"], undefined);
  assert.equal(remetente(""), REMETENTE_PADRAO);
});

test("sem RESEND_API_KEY: não envia, avisa no log (sem o e-mail completo) e não lança", async () => {
  const logs: string[] = [];
  let chamou = false;
  const r = await enviarViaResend(MSG, { apiKey: "", fetch: (async () => { chamou = true; return new Response("{}"); }) as typeof fetch, log: (_n, t) => logs.push(t) });
  assert.deepEqual(r, { enviado: false, motivo: "sem-chave" });
  assert.equal(chamou, false);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /maria\.souza@gmail\.com/);
  assert.match(logs[0], /ma\*\*\*@gm\*\*\*\.com/);
});

test("envio: sucesso, erro HTTP, falha de rede e tempo esgotado nunca lançam", async () => {
  const logs: string[] = [];
  const log = (_n: string, t: string) => { logs.push(t); };
  let pedido: { url: string; init: RequestInit } | null = null;
  const ok = await enviarViaResend(MSG, { apiKey: "k", log, fetch: (async (url: string, init: RequestInit) => { pedido = { url, init }; return new Response(JSON.stringify({ id: "abc" }), { status: 200 }); }) as unknown as typeof fetch });
  assert.deepEqual(ok, { enviado: true, id: "abc" });
  assert.equal(pedido!.url, RESEND_URL);
  assert.ok(pedido!.init.signal, "com prazo (AbortSignal)");

  const http = await enviarViaResend(MSG, { apiKey: "k", log, fetch: (async () => new Response("{}", { status: 422 })) as typeof fetch });
  assert.deepEqual(http, { enviado: false, motivo: "erro" });

  const rede = await enviarViaResend(MSG, { apiKey: "k", log, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
  assert.deepEqual(rede, { enviado: false, motivo: "erro" });

  const lento = await enviarViaResend(MSG, {
    apiKey: "k", log, timeoutMs: 20,
    fetch: ((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))))) as unknown as typeof fetch,
  });
  assert.deepEqual(lento, { enviado: false, motivo: "timeout" });

  const invalido = await enviarViaResend({ ...MSG, to: "não é e-mail" }, { apiKey: "k", log, fetch: (async () => new Response("{}")) as typeof fetch });
  assert.deepEqual(invalido, { enviado: false, motivo: "invalido" });
  for (const l of logs) assert.doesNotMatch(l, /maria\.souza@gmail\.com|<p>oi<\/p>/, "log sem e-mail completo nem conteúdo");
});

test("máscara do e-mail nos logs", () => {
  assert.equal(mascararEmail("maria.souza@gmail.com"), "ma***@gm***.com");
  assert.equal(mascararEmail("a@b.com.br"), "a***@b.***.br");
  assert.equal(mascararEmail("lixo"), "***");
  assert.equal(mascararEmail(null), "***");
});

test("modelos: marca, texto alternativo, escape e sem imagens externas", () => {
  const bv = emailBoasVindas({ nome: "<b>Maria</b> Souza", appUrl: "https://app.advogando.io/", linkVerificacao: "https://app.advogando.io/auth/verificar-email?t=x" });
  assert.match(bv.html, /Advogando/);
  assert.doesNotMatch(bv.html, /<b>Maria/);
  assert.match(bv.html, /&lt;b&gt;Maria/);
  assert.match(bv.text, /https:\/\/app\.advogando\.io\/app\/hoje/);
  assert.match(bv.text, /verificar-email\?t=x/);
  assert.doesNotMatch(emailBoasVindas({ appUrl: "https://a.io" }).text, /verificar-email/);
  const vf = emailVerificacao({ link: "https://a.io/auth/verificar-email?t=1&x=\"" });
  assert.match(vf.html, /t=1&amp;x=&quot;/);
  assert.match(vf.subject, /Confirme/);
  const av = emailAvisoSeguranca({ motivo: "senha-redefinida-google", appUrl: "https://a.io", quando: new Date("2026-12-06T15:00:00Z") });
  assert.match(av.text, /06\/12\/2026/);
  assert.match(av.subject, /senha/);
  assert.match(emailAvisoSeguranca({ motivo: "email-alterado", appUrl: "https://a.io", quando: new Date(), novoEmail: "novo@x.com" }).text, /novo@x\.com/);
  for (const m of [bv, vf, av]) assert.doesNotMatch(m.html, /<img/i);
  assert.equal(escaparHtml(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
});
