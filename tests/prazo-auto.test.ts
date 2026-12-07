/**
 * Ações do modo automático dos prazos (src/app/app/_actions/prazo-auto.ts e o núcleo em src/app/app/actions.ts):
 * escolha do modo, Manter / Descartar (um e lote, condicional) e a marcação da publicação, que nunca toca automático.
 * Banco em memória (tests/_supabase-falso.ts); auth, permissões, fluxo e onboarding falsos (tests/_modulos.ts).
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos, falso, definirFalsos } from "./_modulos.ts";
import { supabaseFalso, type Linha } from "./_supabase-falso.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";

// prazo-auto.ts importa "../actions" (sem extensão, como no Next): aponta para o actions.ts de verdade.
const ACTIONS = pathToFileURL(path.join(process.cwd(), "src", "app", "app", "actions.ts")).href;

apelidos({
  "../actions": `export * from ${JSON.stringify(ACTIONS)};`,
  // Ligar os fluxos sugeridos na escolha do 1º acesso: fora do escopo destes testes.
  "./fluxos": falso(["ligarFluxo"]),
  "next/cache": falso(["revalidatePath"]),
  "@/lib/auth": falso(["requireOffice", "logActivity", "officeHasAccess", "requireUser"]),
  "@/lib/supabase/server": falso(["createAdminClient"]),
  "@/lib/permissions": falso(["can"]),
  "@/lib/preview": falso([], `export const PREVIEW_BLOCKED_MSG = "Visualização: nada é salvo.";`),
  "@/lib/site": falso(["appUrl"]),
  "@/lib/cadastro": falso(["caminhoDeRetorno"]),
  "@/lib/prazos": falso(["calcularPrazo", "fromISO", "toISO", "isRecesso", "ehJuizado", "regraDobro"]),
  "@/lib/sync": falso(["holidaysFor", "hojeBR", "syncDjen", "syncProcessoPorNumero"]),
  "@/lib/oab": falso(["validarOab"]),
  "@/lib/teste-oab": falso(["decidirInclusaoOab", "reservarTesteOab", "liberarTesteOab"], `export const OAB_CORRIDA_MSG = "";`),
  "@/lib/cnj": falso(["isValidCNJ", "maskCNJ", "tribunalFromCNJ"]),
  "@/lib/doc": falso(["validarDocumento", "onlyDigits", "normalizeBusca", "formatDoc"]),
  "@/lib/plans": falso([], `export const UFS = ["SP"];`),
  "@/lib/security": falso(["sha256"]),
  "@/lib/onboarding": falso(["setOnboardingStep"]),
  "@/lib/oab-permanencia-servidor": falso(["recusaPausarOab"]),
  "@/lib/push": falso(["sendPush"]),
  "@/lib/fluxos-servidor": falso(["aplicarFluxoAoConfirmar"]),
  "@/app/app/(shell)/publicacoes/_lib/dobro": falso(["isDobroMotivo", "normalizarDobro"], `export const MOTOR_VERSAO = 1;`),
  "@/app/app/(shell)/publicacoes/_lib/categorias": falso(["isCategoria"]),
  "@/app/app/(shell)/processos/dados": falso([], `export const AREA_KEYS = ["civel"];`),
  "./board": falso(["createTaskV2"]),
});

const acoes = await import(ACTIONS);
const auto = await import("../src/app/app/_actions/prazo-auto.ts");
const { MODELOS_SUGERIDOS } = await import("../src/lib/fluxos.ts");
const pubs = await import("../src/app/app/_actions/publicacoes.ts");

const OFFICE = "00000000-0000-4000-8000-000000000001";
const EU = "00000000-0000-4000-8000-0000000000aa";
const OUTRO = "00000000-0000-4000-8000-0000000000bb";
const PUB = "00000000-0000-4000-8000-000000000999";
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let banco: ReturnType<typeof supabaseFalso>;
let logs: { action: string; entityId?: string; meta?: Record<string, unknown> }[];
let fluxos: string[];
let perms: Set<string>;
let papel: string;
let preview: unknown;

const prazo = (n: number, p: Partial<Linha> = {}): Linha => ({
  id: id(n), office_id: OFFICE, publication_id: PUB, process_id: null, title: `Prazo ${n}`, data_fim: "2026-12-20",
  status: "confirmado", auto_agendado: true, revisado_em: null, revisado_por: null, confirmed_by: null, assigned_to: null, explanation: {}, ...p,
});

function montar(deadlines: Linha[], extra: Record<string, Linha[]> = {}, opts: Parameters<typeof supabaseFalso>[1] = {}) {
  banco = supabaseFalso({
    deadlines,
    events: deadlines.map((d, i) => ({ id: `ev${i}`, office_id: OFFICE, deadline_id: d.id, provisional: d.status === "sugerido" })),
    publications: [{ id: PUB, office_id: OFFICE, status: "nova", categoria: "prazo" }],
    offices: [{ id: OFFICE, settings: { avisos: { resumo_hora: 8 } } }],
    tasks: [],
    ...extra,
  }, opts);
}

beforeEach(() => {
  logs = []; fluxos = []; perms = new Set(); papel = "owner"; preview = null;
  montar([]);
  definirFalsos({
    requireOffice: async () => ({ supabase: banco.sb, office: { id: OFFICE, status: "active", trial_ends_at: null }, user: { id: EU }, role: papel, preview }),
    officeHasAccess: ((o: { status: string }) => o.status === "active") as never,
    logActivity: (async (_o: string, _u: string, action: string, _e?: string, entityId?: string, meta?: Record<string, unknown>) => { logs.push({ action, entityId, meta }); }) as never,
    createAdminClient: () => banco.sb as never,
    can: (async (_ctx: unknown, p: string) => perms.has(p)) as never,
    aplicarFluxoAoConfirmar: (async (_sb: unknown, i: { deadlineId: string }) => { fluxos.push(i.deadlineId); }) as never,
  });
});

const linha = (t: string, i: string) => banco.db[t].find((r) => r.id === i)!;

/* ---------- escolherModoPrazos ---------- */

test("escolher: automático grava o bloco e preserva as outras preferências", async () => {
  const r = await auto.escolherModoPrazos({ modo: "automatico", entendo: true });
  assert.deepEqual(r, { ok: true });
  const s = linha("offices", OFFICE).settings as Record<string, Record<string, unknown>>;
  assert.deepEqual(s.avisos, { resumo_hora: 8 });
  assert.equal(s.prazos_publicacao.modo, "automatico");
  assert.equal(s.prazos_publicacao.escolhido_por, EU);
  assert.match(String(s.prazos_publicacao.escolhido_em), /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(s.prazos_publicacao.adiado, undefined);
  assert.equal(logs.at(-1)?.action, "office.prazos_modo");
});

test("escolher: automático sem 'entendo' é recusado; adiado só com confirmar", async () => {
  assert.equal((await auto.escolherModoPrazos({ modo: "automatico" })).ok, false);
  assert.equal((await auto.escolherModoPrazos({ modo: "automatico", adiado: true, entendo: true })).ok, false);
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "confirmar", adiado: true }), { ok: true });
  const s = linha("offices", OFFICE).settings as Record<string, Record<string, unknown>>;
  assert.equal(s.prazos_publicacao.modo, "confirmar");
  assert.equal(s.prazos_publicacao.adiado, true);
});

test("escolher: permissões por função e modo visualização", async () => {
  papel = "member";
  assert.equal((await auto.escolherModoPrazos({ modo: "confirmar" })).ok, false);
  perms = new Set(["preferencias.editar"]);
  assert.equal((await auto.escolherModoPrazos({ modo: "automatico", entendo: true })).ok, false); // falta prazo.confirmar
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "confirmar" }), { ok: true });
  perms.add("prazo.confirmar");
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "automatico", entendo: true }), { ok: true });
  papel = "owner"; preview = { key: "x" };
  const r = await auto.escolherModoPrazos({ modo: "confirmar" });
  assert.equal(r.ok, false);
});

test("escolher: automático no 1º acesso liga os fluxos sugeridos; sem ligarFluxos ou em confirmar, não", async () => {
  const ligados: string[] = [];
  definirFalsos({ ligarFluxo: (async (ref: { sugestaoKey: string }, ativo: boolean) => { if (ativo) ligados.push(ref.sugestaoKey); return { ok: true, id: "x" }; }) as never });
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "confirmar", ligarFluxos: true }), { ok: true });
  assert.equal(ligados.length, 0);
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "automatico", entendo: true }), { ok: true });
  assert.equal(ligados.length, 0);
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "automatico", entendo: true, ligarFluxos: true }), { ok: true });
  assert.deepEqual(ligados, MODELOS_SUGERIDOS.map((m) => m.sugestaoKey));
});

/* ---------- Manter ---------- */

test("manter: marca revisado, preenche confirmed_by, evento definitivo, publicação lida e fluxo; repetir é no-op", async () => {
  montar([prazo(1)]);
  const ev = banco.db.events[0]; ev.provisional = true;
  assert.deepEqual(await auto.manterPrazoAuto(id(1)), { ok: true });
  const d = linha("deadlines", id(1));
  assert.ok(d.revisado_em);
  assert.equal(d.revisado_por, EU);
  assert.equal(d.confirmed_by, EU);
  assert.equal(banco.db.events[0].provisional, false);
  assert.equal(linha("publications", PUB).status, "lida");
  assert.deepEqual(fluxos, [id(1)]);
  assert.equal(logs.filter((l) => l.action === "deadline.auto_mantido").length, 1);
  // segunda vez: nada muda, nada é registrado
  assert.deepEqual(await auto.manterPrazoAuto(id(1)), { ok: true });
  assert.deepEqual(fluxos, [id(1)]);
  assert.equal(logs.filter((l) => l.action === "deadline.auto_mantido").length, 1);
});

test("manter: preserva confirmed_by existente; sugerido e sem permissão falham", async () => {
  montar([prazo(1, { confirmed_by: OUTRO }), prazo(2, { status: "sugerido", auto_agendado: false })]);
  assert.deepEqual(await auto.manterPrazoAuto(id(1)), { ok: true });
  assert.equal(linha("deadlines", id(1)).confirmed_by, OUTRO);
  assert.equal((await auto.manterPrazoAuto(id(2))).ok, false);
  papel = "member";
  assert.equal((await auto.manterPrazoAuto(id(1))).ok, false);
});

test("manter: sem as colunas (migração pendente) devolve erro sem lançar", async () => {
  montar([prazo(1)], {}, { falhar: { deadlines: { code: "42703", message: "column deadlines.auto_agendado does not exist" } } });
  const r = await auto.manterPrazoAuto(id(1));
  assert.equal(r.ok, false);
});

test("manter em lote: teto de 30, UUID válido, conta feitos e falhas", async () => {
  montar([prazo(1), prazo(2), prazo(3, { status: "sugerido", auto_agendado: false })]);
  assert.equal((await auto.manterPrazosAutoEmLote(Array.from({ length: 31 }, (_, i) => id(100 + i)))).ok, false);
  assert.equal((await auto.manterPrazosAutoEmLote(["nao-e-uuid"])).ok, false);
  assert.equal((await auto.manterPrazosAutoEmLote([])).ok, false);
  const r = await auto.manterPrazosAutoEmLote([id(1), id(2), id(2), id(3)]);
  assert.deepEqual(r, { ok: true, feitos: 2, falhas: 1 });
});

/* ---------- Descartar ---------- */

test("descartar: exige motivo válido, tira da Agenda, devolve a categoria e registra motivo e auto", async () => {
  montar([prazo(1)]);
  assert.equal((await auto.descartarPrazoAuto(id(1), "xyz" as never)).ok, false);
  assert.deepEqual(await auto.descartarPrazoAuto(id(1), "nao_cliente"), { ok: true });
  assert.equal(linha("deadlines", id(1)).status, "descartado");
  assert.equal(banco.db.events.length, 0);
  assert.equal(linha("publications", PUB).categoria, "leia_decida");
  const l = logs.find((x) => x.action === "deadline.discarded");
  assert.deepEqual(l?.meta, { from: "confirmado", motivo: "nao_cliente", auto: true });
});

test("descartar: condicional — já mantido, já descartado ou não automático falham sem apagar evento nem tarefa", async () => {
  montar([
    prazo(1, { revisado_em: "2026-12-10T10:00:00Z", revisado_por: OUTRO }),
    prazo(2, { status: "descartado" }),
    prazo(3, { auto_agendado: false, confirmed_by: OUTRO }),
  ], { tasks: [{ id: "t1", office_id: OFFICE, deadline_id: id(1), col: "fazer" }] });
  const msg = "Este prazo já foi mantido ou descartado por outra pessoa. Atualize a página.";
  for (const n of [1, 2, 3]) assert.deepEqual(await auto.descartarPrazoAuto(id(n), "sem_prazo"), { ok: false, error: msg });
  assert.equal(linha("deadlines", id(1)).status, "confirmado");
  assert.equal(linha("deadlines", id(3)).status, "confirmado");
  assert.equal(banco.db.events.length, 3);
  assert.equal(banco.db.tasks.length, 1);
  assert.equal(linha("publications", PUB).categoria, "prazo");
  assert.equal(logs.filter((x) => x.action === "deadline.discarded").length, 0);
});

test("descartar: corrida com Manter — quem chega depois recebe erro", async () => {
  montar([prazo(1)]);
  assert.deepEqual(await auto.manterPrazoAuto(id(1)), { ok: true });
  const r = await auto.descartarPrazoAuto(id(1), "outro");
  assert.equal(r.ok, false);
  assert.equal(linha("deadlines", id(1)).status, "confirmado");
  assert.equal(banco.db.events.length, 1);
});

test("descartar em lote: sem prazo.descartar é recusado; com ele, conta feitos e falhas (condicional)", async () => {
  montar([prazo(1), prazo(2), prazo(3, { revisado_em: "2026-12-10T10:00:00Z" })]);
  papel = "member"; perms = new Set(["prazo.confirmar"]);
  assert.equal((await auto.descartarPrazosAutoEmLote([id(1), id(2)], "sem_prazo")).ok, false);
  perms.add("prazo.descartar");
  assert.deepEqual(await auto.descartarPrazosAutoEmLote([id(1), id(2), id(3)], "sem_prazo"), { ok: true, feitos: 2, falhas: 1 });
  assert.equal(linha("deadlines", id(3)).status, "confirmado");
  assert.deepEqual(banco.db.events.map((e) => e.deadline_id), [id(3)]);
});

test("discardDeadline (sem motivo) segue registrando só a origem e descarta qualquer situação", async () => {
  montar([prazo(1, { status: "sugerido", auto_agendado: false }), prazo(2, { revisado_em: "2026-12-10T10:00:00Z" })]);
  assert.deepEqual(await acoes.discardDeadline(id(1)), { ok: true });
  assert.deepEqual(logs.find((x) => x.action === "deadline.discarded")?.meta, { from: "sugerido" });
  assert.deepEqual(await acoes.discardDeadline(id(2)), { ok: true });
  assert.equal(linha("deadlines", id(2)).status, "descartado");
  assert.deepEqual(await acoes.discardDeadline(id(2)), { ok: true }); // já descartado: no-op
});

test("escolher: automático com a migração pendente é recusado e nada é gravado", async () => {
  montar([], {}, { falhar: { deadlines: { code: "42703", message: "column deadlines.auto_agendado does not exist" } } });
  const r = await auto.escolherModoPrazos({ modo: "automatico", entendo: true });
  assert.deepEqual(r, { ok: false, error: "Recurso ainda não disponível: atualização do banco pendente. Tente mais tarde." });
  assert.equal((linha("offices", OFFICE).settings as Record<string, unknown>).prazos_publicacao, undefined);
  // "confirmar" não depende da coluna
  assert.deepEqual(await auto.escolherModoPrazos({ modo: "confirmar" }), { ok: true });
});

/* ---------- Sem providência / marcação na caixa: nunca toca automático ---------- */

test("sem providência: descarta só o sugerido; automático (revisado ou não) fica na Agenda", async () => {
  montar([
    prazo(1, { status: "sugerido", auto_agendado: false }),
    prazo(2),
    prazo(3, { revisado_em: "2026-12-10T10:00:00Z", revisado_por: EU }),
    prazo(4, { auto_agendado: false, confirmed_by: EU }),
  ]);
  perms = new Set();
  assert.deepEqual(await acoes.markPublicationRead(PUB, true), { ok: true });
  assert.equal(linha("deadlines", id(1)).status, "descartado");
  assert.equal(linha("deadlines", id(2)).status, "confirmado");
  assert.equal(linha("deadlines", id(3)).status, "confirmado");
  assert.equal(linha("deadlines", id(4)).status, "confirmado");
  assert.deepEqual(banco.db.events.map((e) => e.deadline_id).sort(), [id(2), id(3), id(4)]);
});

test("confirmDeadline continua confirmando e rodando a pós-confirmação", async () => {
  montar([prazo(1, { status: "sugerido", auto_agendado: false, process_id: id(900) })]);
  assert.deepEqual(await acoes.confirmDeadline(id(1)), { ok: true });
  const d = linha("deadlines", id(1));
  assert.equal(d.status, "confirmado");
  assert.equal(d.confirmed_by, EU);
  assert.equal(d.assigned_to, EU);
  assert.equal(banco.db.events[0].provisional, false);
  assert.equal(banco.db.events[0].assigned_to, EU);
  assert.equal(linha("publications", PUB).status, "lida");
  assert.deepEqual(fluxos, [id(1)]);
  assert.ok(logs.some((l) => l.action === "deadline.confirmed"));
});

test("caixa: arquivar/descartar só descarta sugerido; o Desfazer reabre como sugerido com evento provisório", async () => {
  montar([prazo(1, { status: "sugerido", auto_agendado: false }), prazo(2, { assigned_to: OUTRO })]);
  for (const para of ["arquivada", "descartada"] as const) {
    const r = await pubs.marcarPublicacao(PUB, para);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.prazosDescartados, [id(1)]); // o Desfazer reabriu o sugerido antes do 2º passo
    assert.equal(linha("deadlines", id(2)).status, "confirmado");
    assert.ok(banco.db.events.some((e) => e.deadline_id === id(2)));
    if (para === "arquivada") {
      assert.deepEqual(await pubs.desfazerMarcacao(PUB, r.anterior, r.prazosDescartados), { ok: true });
      assert.equal(linha("deadlines", id(1)).status, "sugerido");
      assert.equal(banco.db.events.find((e) => e.deadline_id === id(1))?.provisional, true);
      assert.equal(linha("publications", PUB).status, "nova");
    }
  }
});

test("caixa: Desfazer não reabre automático descartado pelo Descartar do Hoje (mesmo se o id vier na lista)", async () => {
  montar([prazo(1, { status: "sugerido", auto_agendado: false }), prazo(2)]);
  assert.deepEqual(await auto.descartarPrazoAuto(id(2), "sem_prazo"), { ok: true });
  const r = await pubs.marcarPublicacao(PUB, "arquivada");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(await pubs.desfazerMarcacao(PUB, r.anterior, [...r.prazosDescartados, id(2)]), { ok: true });
  assert.equal(linha("deadlines", id(1)).status, "sugerido");
  assert.equal(linha("deadlines", id(2)).status, "descartado");
  assert.equal(banco.db.events.some((e) => e.deadline_id === id(2)), false);
});

/** Simula a migração pendente: qualquer filtro em auto_agendado falha como no PostgREST. */
function semColunaAuto() {
  const erro = { code: "42703", message: "column deadlines.auto_agendado does not exist" };
  const falha: Record<string, unknown> = {};
  for (const k of ["eq", "is", "in", "select", "limit"]) falha[k] = () => falha;
  falha.then = (ok: (v: unknown) => unknown) => ok({ data: null, error: erro });
  const from = banco.sb.from.bind(banco.sb);
  (banco.sb as { from: unknown }).from = (t: string) => {
    const q = from(t) as unknown as { eq: (c: string, v: unknown) => unknown };
    const eq = q.eq.bind(q);
    q.eq = (c: string, v: unknown) => (c === "auto_agendado" ? falha : eq(c, v));
    return q;
  };
}

test("caixa em lote e Desfazer: sem as colunas do modo automático, comportamento antigo sem erro", async () => {
  montar([prazo(1, { status: "sugerido", auto_agendado: false }), prazo(2)]);
  semColunaAuto();
  const r = await pubs.marcarPublicacoesEmLote([PUB], "arquivada");
  assert.deepEqual(r, { ok: true, alteradas: 1, prazosDescartados: 1, descartadasMantidas: 0 });
  assert.equal(linha("deadlines", id(2)).status, "confirmado");
  assert.deepEqual(await pubs.desfazerMarcacao(PUB, "nova", [id(1)]), { ok: true });
  assert.equal(linha("deadlines", id(1)).status, "sugerido");
});

test("caixa em lote: lida/não lida não tira da situação as arquivadas e descartadas, só muda a marca de leitura", async () => {
  const pub = (n: number, status: string, read_at: string | null): Linha => ({ id: id(n), office_id: OFFICE, status, read_at, read_by: null });
  montar([], { publications: [pub(11, "nova", null), pub(12, "descartada", null), pub(13, "arquivada", "2026-12-01T10:00:00Z")] });
  const r = await pubs.marcarPublicacoesEmLote([id(11), id(12), id(13)], "lida");
  assert.deepEqual(r, { ok: true, alteradas: 2, prazosDescartados: 0, descartadasMantidas: 0 });
  assert.equal(linha("publications", id(11)).status, "lida");
  assert.equal(linha("publications", id(12)).status, "descartada");
  assert.notEqual(linha("publications", id(12)).read_at, null);
  assert.equal(linha("publications", id(13)).status, "arquivada");
  const v = await pubs.marcarPublicacoesEmLote([id(11), id(12), id(13)], "nova");
  assert.deepEqual(v, { ok: true, alteradas: 3, prazosDescartados: 0, descartadasMantidas: 0 });
  assert.deepEqual([11, 12, 13].map((n) => linha("publications", id(n)).status), ["nova", "descartada", "arquivada"]);
  assert.deepEqual([11, 12, 13].map((n) => linha("publications", id(n)).read_at), [null, null, null]);
});
