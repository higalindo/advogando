import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos, falso, definirFalsos } from "./_modulos.ts";
import { supabaseFalso } from "./_supabase-falso.ts";

// Captura do DJEN: leitura dos itens (djen.ts) e gravação sem duplicar (sync.ts › gravarItens), com o banco falso.
// A busca na API não é testada aqui. Módulos com servidor/rede viram falsos.
apelidos({
  "@/lib/supabase/server": falso(["createAdminClient"]),
  "@/lib/ai-publicacao": falso(["analisarPublicacao"]),
  "@/lib/push": falso(["sendPush"]),
  "@/lib/datajud": falso(["buscarProcessoDatajud", "datajudDisponivel", "normalizarAndamentos", "resumoDatajud"]),
});
const { cleanDjenText, repararTextoAntigo, isCancelada, isValidCNJ, maskCNJ, validarOabFormato, assertIsoDate } = await import("../src/lib/djen.ts");
const { gravarItens, oabsDoEscritorioNoItem } = await import("../src/lib/sync.ts");
type DjenItem = Parameters<typeof oabsDoEscritorioNoItem>[0];

const push: unknown[][] = [];
definirFalsos({ sendPush: (async (...a: unknown[]) => { push.push(a); }) as never });

// ---------- Leitura ----------

test("cleanDjenText: tira head/style/script, mantém parágrafos e decodifica entidades", () => {
  const html = `<html><head><title>x</title><style>p{color:red}</style></head><body>
    <p>INTIMA&Ccedil;&Atilde;O</p><p>Fica   intimada a parte&nbsp;autora.</p><script>alert(1)</script>
    <table><tr><td>Prazo:</td><td>15 dias</td></tr></table><!-- comentário --></body></html>`;
  assert.equal(cleanDjenText(html), "INTIMAÇÃO\n\nFica intimada a parte autora.\n\nPrazo: 15 dias");
  assert.equal(cleanDjenText(null), "");
  assert.equal(cleanDjenText("linha 1<br>linha 2"), "linha 1\nlinha 2");
});

test("repararTextoAntigo: decodifica entidades e tira o CSS que sobrou no começo", () => {
  assert.equal(repararTextoAntigo("p { margin: 0 } .x { color: red } Decis&atilde;o proferida."), "Decisão proferida.");
  assert.equal(repararTextoAntigo(undefined), "");
});

test("isCancelada: ativo=false, data de cancelamento ou status com 'cancel'", () => {
  assert.equal(isCancelada({ ativo: true, data_cancelamento: null, status: "P" }), false);
  assert.equal(isCancelada({ ativo: false }), true);
  assert.equal(isCancelada({ data_cancelamento: "01/12/2026" }), true);
  assert.equal(isCancelada({ status: "Cancelada" }), true);
});

test("CNJ: dígito verificador e máscara", () => {
  assert.equal(isValidCNJ("0001234-71.2024.8.26.0100"), true);
  assert.equal(isValidCNJ("00012347120248260100"), true);
  assert.equal(isValidCNJ("0001234-72.2024.8.26.0100"), false);
  assert.equal(isValidCNJ("123"), false);
  assert.equal(maskCNJ("00012347120248260100"), "0001234-71.2024.8.26.0100");
  assert.equal(maskCNJ("abc"), "abc");
});

test("OAB: UF válida, 1 a 6 dígitos sem zeros à esquerda, letra só avisa", () => {
  assert.deepEqual(validarOabFormato("sp", "030.217"), { ok: true, uf: "SP", numero: "30217", aviso: undefined });
  const comLetra = validarOabFormato("RJ", "12345-A");
  assert.equal(comLetra.ok, true);
  assert.ok(comLetra.ok && comLetra.aviso?.includes("12345"));
  assert.equal(validarOabFormato("XX", "123").ok, false);
  assert.equal(validarOabFormato("SP", "0000").ok, false);
  assert.equal(validarOabFormato("SP", "1234567").ok, false);
});

test("datas da consulta: só yyyy-mm-dd (dd/mm/aaaa é lido errado pela API)", () => {
  assert.doesNotThrow(() => assertIsoDate("2026-12-06", "dataInicio"));
  assert.doesNotThrow(() => assertIsoDate(undefined, "dataInicio"));
  assert.throws(() => assertIsoDate("06/12/2026", "dataInicio"), /yyyy-mm-dd/);
});

// ---------- OABs do escritório no item ----------

const adv = (uf: string, numero: string) => ({ advogado: { nome: "Fulana", uf_oab: uf, numero_oab: numero } });

test("oabsDoEscritorioNoItem: casa UF e número sem zeros, sem repetir a mesma OAB", () => {
  const mapa = new Map([["SP:30217", "oab-1"], ["RJ:555", "oab-2"]]);
  const it = { id: 1, hash: "h", data_disponibilizacao: "2026-12-01", siglaTribunal: "TJSP",
    destinatarioadvogados: [adv("sp", "030217"), adv("SP", "30217"), adv("MG", "999"), adv("RJ", "555")] } as DjenItem;
  assert.deepEqual(oabsDoEscritorioNoItem(it, mapa).sort(), ["oab-1", "oab-2"]);
  assert.deepEqual(oabsDoEscritorioNoItem(it, new Map()), []);
  assert.deepEqual(oabsDoEscritorioNoItem(it), []);
});

// ---------- Gravação sem duplicar ----------

const OFF = "off-1";
const item = (id: number, extra: Partial<DjenItem> = {}): DjenItem => ({
  id, hash: `hash${id}`, data_disponibilizacao: "2026-12-01", siglaTribunal: "TJSP", tipoComunicacao: "Intimação",
  texto: "<p>Intimação &amp; prazo</p>", numero_processo: "00012347120248260100", nomeOrgao: "1ª Vara Cível",
  destinatarios: [{ nome: "Maria Autora", polo: "A" }], destinatarioadvogados: [adv("SP", "030217")], ...extra,
});
function banco() {
  return supabaseFalso({
    publications: [], publication_oabs: [], processes: [], process_parties: [], office_members: [], notifications: [],
    deadlines: [], events: [], tasks: [],
  });
}

test("gravarItens: grava cada comunicação uma vez (mesmo hash no lote ou em outra rodada) e liga às OABs", async () => {
  const { sb, db } = banco();
  const mapa = new Map([["SP:30217", "oab-1"]]);
  const r1 = await gravarItens(sb as never, OFF, "oab-1", [item(1), item(1), item(2)], mapa);
  assert.equal(r1.inseridas.length, 2);
  assert.equal(db.publications.length, 2);
  assert.equal(db.publications[0].texto, "Intimação & prazo");
  assert.equal(db.publications[0].numero_processo_mask, "0001234-71.2024.8.26.0100");
  assert.equal(db.publication_oabs.length, 2); // uma ligação por publicação, mesmo com a OAB repetida
  // mesmo processo para as duas publicações
  assert.equal(db.processes.length, 1);
  assert.ok(db.publications.every((p) => p.process_id === db.processes[0].id));

  // Próxima rodada traz de novo as mesmas comunicações (janela sobreposta): nada novo
  const r2 = await gravarItens(sb as never, OFF, "oab-1", [item(2), item(1)], mapa);
  assert.equal(r2.inseridas.length, 0);
  assert.equal(db.publications.length, 2);
  assert.equal(db.publication_oabs.length, 2);
  assert.equal(db.processes.length, 1);
});

test("gravarItens: outra OAB do escritório que aparece na comunicação já gravada ganha só a ligação", async () => {
  const { sb, db } = banco();
  await gravarItens(sb as never, OFF, "oab-1", [item(1)], new Map([["SP:30217", "oab-1"]]));
  const mapa = new Map([["SP:30217", "oab-1"], ["RJ:555", "oab-2"]]);
  const r = await gravarItens(sb as never, OFF, "oab-2", [item(1, { destinatarioadvogados: [adv("SP", "30217"), adv("RJ", "555")] })], mapa);
  assert.equal(r.inseridas.length, 0);
  assert.equal(db.publications.length, 1);
  assert.deepEqual(db.publication_oabs.map((l) => l.oab_id).sort(), ["oab-1", "oab-2"]);
});

test("gravarItens: comunicação cancelada não é gravada; a já gravada é desativada uma vez", async () => {
  const { sb, db } = banco();
  await gravarItens(sb as never, OFF, "oab-1", [item(1)]);
  const cancelada = item(1, { ativo: false, status: "Cancelada", motivo_cancelamento: "Publicada por engano", data_cancelamento: "02/12/2026" });
  const r = await gravarItens(sb as never, OFF, "oab-1", [cancelada, item(3, { ativo: false })]);
  assert.equal(r.inseridas.length, 0);
  assert.equal(r.canceladas, 1);
  assert.equal(db.publications.length, 1);
  assert.equal(db.publications[0].ativo, false);
  assert.equal(db.publications[0].data_cancelamento, "2026-12-02T00:00:00-03:00");
  const de_novo = await gravarItens(sb as never, OFF, "oab-1", [cancelada]);
  assert.equal(de_novo.canceladas, 0);
});
