import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { inflateRawSync } from "node:zlib";

// preview.ts e zip-stream.ts importam "server-only": troca por módulo vazio.
const STUB = "data:text/javascript,export {};";
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only") return { url: STUB, shortCircuit: true };
    return next(spec, ctx);
  },
});
process.env.SUPABASE_SERVICE_ROLE_KEY = "segredo-de-teste-123";
const { signPreview, verifyPreview, previewClient, PREVIEW_BLOCKED_MSG } = await import("../src/lib/preview.ts");
const { ZipWriter } = await import("../src/lib/zip-stream.ts");
const { PostgrestClient } = await import("@supabase/postgrest-js");

const O = "11111111-1111-4111-8111-111111111111";
const U = "22222222-2222-4222-8222-222222222222";
const OUTRO = "33333333-3333-4333-8333-333333333333";

test("cookie da visualização: assinatura, validade e adulteração", () => {
  const exp = Date.now() + 60_000;
  const tok = signPreview({ o: O, u: U, k: "estagiario", exp })!;
  assert.ok(tok);
  assert.deepEqual(verifyPreview(tok), { o: O, u: U, k: "estagiario", exp });
  // vencido
  assert.equal(verifyPreview(signPreview({ o: O, u: U, k: "estagiario", exp: Date.now() - 1 })), null);
  // validade longa demais (mais de 30 min) não vale
  assert.equal(verifyPreview(signPreview({ o: O, u: U, k: "estagiario", exp: Date.now() + 3 * 3_600_000 })), null);
  // corpo trocado (outra função) com a assinatura antiga
  const [, sig] = tok.split(".");
  const corpo = Buffer.from(JSON.stringify({ o: O, u: U, k: "socio", exp })).toString("base64url");
  assert.equal(verifyPreview(`${corpo}.${sig}`), null);
  assert.equal(verifyPreview("lixo"), null);
});

/** Cliente PostgREST de verdade com fetch falso: devolve as linhas pedidas por tabela. */
function fakeClient(tabelas: Record<string, unknown[]>) {
  const chamadas: { method: string; url: string }[] = [];
  const fetchFalso = async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    chamadas.push({ method: init?.method ?? "GET", url: u.pathname });
    const t = u.pathname.split("/").pop()!;
    const accept = new Headers(init?.headers).get("Accept") ?? "";
    const rows = tabelas[t] ?? [];
    const body = accept.includes("vnd.pgrst.object") ? JSON.stringify(rows[0] ?? null) : JSON.stringify(rows);
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  return { client: new PostgrestClient("http://x.test", { fetch: fetchFalso as typeof fetch }), chamadas };
}

test("cliente da visualização: papel e função da própria pessoa trocados, exceções somem, escrita bloqueada", async () => {
  const { client, chamadas } = fakeClient({
    office_members: [{ role: "admin", function_key: null }],
    member_permissions: [{ perm: "fin.ver", allowed: true }],
  });
  const sb = previewClient(client, { userId: U, role: "member", functionKey: "estagiario" });

  const m = await sb.from("office_members").select("role, function_key").eq("office_id", O).eq("user_id", U).maybeSingle();
  assert.deepEqual(m.data, { role: "member", function_key: "estagiario" });

  // vínculo de outra pessoa (lista com user_id) não muda
  const { client: c2 } = fakeClient({ office_members: [{ user_id: OUTRO, role: "admin" }, { user_id: U, role: "owner" }] });
  const sb2 = previewClient(c2, { userId: U, role: "member", functionKey: "estagiario" });
  const lista = await sb2.from("office_members").select("user_id, role").eq("office_id", O);
  assert.deepEqual(lista.data, [{ user_id: OUTRO, role: "admin" }, { user_id: U, role: "member" }]);

  const exc = await sb.from("member_permissions").select("perm, allowed").eq("office_id", O).eq("user_id", U);
  assert.deepEqual(exc.data, []);

  const antes = chamadas.length;
  const w = await sb.from("deadlines").update({ status: "confirmado" }).eq("id", "x").select("id").single();
  assert.equal((w.error as { message: string }).message, PREVIEW_BLOCKED_MSG);
  const i = await sb.from("clients").insert({ name: "x" });
  assert.equal((i.error as { code: string }).code, "PREVIEW");
  assert.equal(chamadas.length, antes, "nenhuma escrita chega ao banco");
});

test("cliente da visualização: RPC que grava e escrita no storage são bloqueadas; leituras passam", async () => {
  const { client, chamadas } = fakeClient({ can_finance: [true] });
  const sb = previewClient(client, { userId: U, role: "member", functionKey: "estagiario" });

  const antes = chamadas.length;
  const w = await sb.rpc("profile_prefs_merge", { p_patch: { density: "compacta" } });
  assert.equal((w.error as { code: string }).code, "PREVIEW");
  const w2 = await sb.rpc("consume_referral_credit", { p_office: O }).single();
  assert.equal((w2.error as { message: string }).message, PREVIEW_BLOCKED_MSG);
  assert.equal(chamadas.length, antes, "RPC de escrita não chega ao banco");

  await sb.rpc("can_finance", { p_office: O });
  assert.equal(chamadas.length, antes + 1, "RPC de leitura passa");
  assert.match(chamadas.at(-1)!.url, /rpc\/can_finance$/);

  // storage falso: registra o que chegou
  const usados: string[] = [];
  const bucketApi = Object.fromEntries(["upload", "remove", "move", "download", "list", "createSignedUrl", "createSignedUploadUrl"]
    .map((k) => [k, async () => { usados.push(k); return { data: {}, error: null }; }]));
  const comStorage = Object.assign(Object.create(null), { storage: { from: () => bucketApi, createBucket: async () => { usados.push("createBucket"); } } });
  const sbs = previewClient(comStorage as { storage: { from: (b: string) => Record<string, (...a: unknown[]) => Promise<{ error: unknown }>>; createBucket: () => Promise<unknown> } }, { userId: U, role: "member", functionKey: "estagiario" });
  const up = await sbs.storage.from("docs").upload("a.pdf", new Uint8Array(1));
  assert.equal((up.error as { code: string }).code, "PREVIEW");
  await sbs.storage.from("docs").remove(["a.pdf"]);
  await sbs.storage.from("docs").createSignedUploadUrl("b.pdf");
  await sbs.storage.createBucket();
  await sbs.storage.from("docs").download("a.pdf");
  await sbs.storage.from("docs").list("pasta");
  assert.deepEqual(usados, ["download", "list"]);
});

test("ZIP: entradas legíveis (deflate e store) e diretório central com a contagem certa", () => {
  const z = new ZipWriter();
  const a = Buffer.from("olá, mundo ".repeat(50), "utf8");
  const b = Buffer.from([1, 2, 3, 4, 5]);
  const partes = [z.entry("a.txt", a), z.entry("docs/b.pdf", b, { store: true }), z.finish()];
  const zip = Buffer.concat(partes);
  // fim do diretório central
  const eocd = zip.subarray(zip.length - 22);
  assert.equal(eocd.readUInt32LE(0), 0x06054b50);
  assert.equal(eocd.readUInt16LE(10), 2);
  // primeira entrada: deflate
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(8), 8);
  const comp = zip.readUInt32LE(18), nlen = zip.readUInt16LE(26);
  assert.deepEqual(inflateRawSync(zip.subarray(30 + nlen, 30 + nlen + comp)), a);
  // segunda entrada: store
  const off2 = 30 + nlen + comp;
  assert.equal(zip.readUInt16LE(off2 + 8), 0);
  const n2 = zip.readUInt16LE(off2 + 26);
  assert.deepEqual(zip.subarray(off2 + 30 + n2, off2 + 30 + n2 + b.length), b);
  assert.equal(z.files, 2);
});
