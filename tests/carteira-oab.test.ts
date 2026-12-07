import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const {
  janelasCarteira, dividirTrecho, passoDoTrecho, agregarComunicacoes, mesclarCandidato, poloDoCandidato,
  resumoPartes, novaListaPermitida, progressoCarteira, CARTEIRA_DIAS, CARTEIRA_HASHES_MAX,
} = await import("../src/lib/carteira-regras.ts");
const { dvCNJ } = await import("../src/lib/cnj.ts");

/** Número CNJ válido a partir do sequencial (calcula o DV). */
const cnj = (seq: string, ano = "2024", jtr = "826", origem = "0100") => {
  const sem = `${seq.padStart(7, "0")}${ano}${jtr}${origem}`;
  const dv = dvCNJ(sem);
  return `${sem.slice(0, 7)}${dv}${sem.slice(7)}`;
};

test("janelas: 90 dias em trechos de 15, do mais novo ao mais antigo, sem buraco", () => {
  const j = janelasCarteira("2026-12-09");
  assert.equal(j.length, 6);
  assert.deepEqual(j[0], { a: "2026-11-25", b: "2026-12-09", p: 1 });
  assert.equal(j.at(-1)!.a, "2026-09-11"); // 9/12 − 89 dias
  for (let i = 1; i < j.length; i++) {
    const fimAnterior = Date.parse(`${j[i].b}T00:00:00Z`) + 86_400_000;
    assert.equal(new Date(fimAnterior).toISOString().slice(0, 10), j[i - 1].a);
  }
  const dias = j.reduce((s, t) => s + (Date.parse(`${t.b}T00:00:00Z`) - Date.parse(`${t.a}T00:00:00Z`)) / 86_400_000 + 1, 0);
  assert.equal(dias, CARTEIRA_DIAS);
  assert.throws(() => janelasCarteira("09/12/2026"));
});

test("dividir trecho ao meio, mais novo primeiro; 1 dia não divide", () => {
  assert.deepEqual(dividirTrecho({ a: "2026-12-01", b: "2026-12-10", p: 1 }), [
    { a: "2026-12-06", b: "2026-12-10", p: 1 }, { a: "2026-12-01", b: "2026-12-05", p: 1 },
  ]);
  assert.equal(dividirTrecho({ a: "2026-12-01", b: "2026-12-01", p: 1 }), null);
});

test("passo do trecho: divide volume grande, pagina, para no fim e no teto de 10.000", () => {
  const t = { a: "2026-12-01", b: "2026-12-10", p: 1 };
  assert.equal(passoDoTrecho(t, { count: 5000, lidos: 100 }).acao, "dividir");
  assert.deepEqual(passoDoTrecho(t, { count: 250, lidos: 100 }), { acao: "gravar", proximo: { ...t, p: 2 } });
  assert.deepEqual(passoDoTrecho({ ...t, p: 3 }, { count: 250, lidos: 50 }), { acao: "gravar", proximo: null });
  assert.deepEqual(passoDoTrecho(t, { count: 100, lidos: 100 }), { acao: "gravar", proximo: null });
  // dia único com volume enorme: não divide, pagina até o teto do DJEN
  const dia = { a: "2026-12-01", b: "2026-12-01", p: 100 };
  assert.deepEqual(passoDoTrecho(dia, { count: 20000, lidos: 100 }), { acao: "gravar", proximo: null });
  assert.equal(passoDoTrecho({ ...dia, p: 1 }, { count: 20000, lidos: 100 }).acao, "gravar");
});

const N1 = cnj("1234");
const N2 = cnj("5678", "2023", "401", "0001");
const item = (o: Record<string, unknown>) => ({
  hash: "h1", data_disponibilizacao: "2026-12-01", siglaTribunal: "TJSP", nomeClasse: "Procedimento Comum Cível",
  nomeOrgao: "1ª Vara Cível", numero_processo: N1,
  destinatarios: [{ nome: "Maria Souza", polo: "A" }, { nome: "Banco X S.A.", polo: "P" }],
  destinatarioadvogados: [{ advogado: { nome: "Adv", numero_oab: "012345", uf_oab: "SP" } }],
  ...o,
});

test("agrega por processo: datas, partes, polo do escritório e comunicações sem repetição", () => {
  const m = agregarComunicacoes([
    item({}),
    item({ hash: "h2", data_disponibilizacao: "2026-11-20", nomeOrgao: "Vara antiga" }),
    item({ hash: "h2" }), // repetida (mesma página lida de novo)
    item({ hash: "h3", numero_processo: N2, siglaTribunal: "TRT4", destinatarios: [{ nome: "Empresa Y", polo: "P" }] }),
    item({ hash: "h4", numero_processo: "123" }), // número inválido: fora
  ], "SP", "12345");
  assert.equal(m.size, 2);
  const a = m.get(N1)!;
  assert.equal(a.ultima_pub, "2026-12-01");
  assert.equal(a.primeira_pub, "2026-11-20");
  assert.equal(a.orgao, "1ª Vara Cível"); // da publicação mais recente
  assert.deepEqual(a.hashes.sort(), ["h1", "h2"]);
  assert.equal(a.partes.length, 2);
  assert.equal(a.numero_mask.length, 25);
  // polos misturados (A e P) na mesma comunicação: polo do escritório indefinido
  assert.equal(poloDoCandidato(a), null);
  const b = m.get(N2)!;
  assert.equal(b.tribunal, "TRT4");
  assert.equal(poloDoCandidato(b), "passivo");
});

test("OAB que não está entre os advogados não define polo", () => {
  const m = agregarComunicacoes([item({ destinatarios: [{ nome: "Maria", polo: "A" }] })], "RJ", "999");
  assert.equal(poloDoCandidato(m.get(N1)!), null);
});

test("mescla é idempotente e respeita o teto de comunicações guardadas", () => {
  const m = agregarComunicacoes([item({})], "SP", "12345").get(N1)!;
  const duas = mesclarCandidato(m, m);
  assert.deepEqual(duas.hashes, m.hashes);
  assert.deepEqual(duas.partes, m.partes);
  const muitos = { ...m, hashes: Array.from({ length: CARTEIRA_HASHES_MAX + 50 }, (_, i) => `x${i}`) };
  assert.equal(mesclarCandidato(muitos, m).hashes.length, CARTEIRA_HASHES_MAX);
  // dado mais antigo não troca a classe da publicação mais nova
  const velho = { ...m, ultima_pub: "2026-10-01", primeira_pub: "2026-10-01", classe: "Classe antiga", hashes: ["v"] };
  assert.equal(mesclarCandidato(m, velho).classe, "Procedimento Comum Cível");
  assert.equal(mesclarCandidato(m, velho).primeira_pub, "2026-10-01");
});

test("resumo das partes", () => {
  assert.equal(resumoPartes([{ nome: "A", polo: "ativo" }, { nome: "B", polo: "passivo" }, { nome: "C", polo: "passivo" }]), "A × B e mais 1");
  assert.equal(resumoPartes([{ nome: "A", polo: "outro" }, { nome: "B", polo: "outro" }, { nome: "C", polo: "outro" }]), "A, B e mais 1");
  assert.equal(resumoPartes([]), "");
});

test("nova lista: uma por vez e uma a cada 24 h por OAB", () => {
  const agora = Date.parse("2026-12-09T15:00:00Z");
  assert.deepEqual(novaListaPermitida([], agora), { ok: true });
  const montando = novaListaPermitida([{ id: "j1", status: "montando", created_at: "2026-12-01T00:00:00Z" }], agora);
  assert.equal(montando.ok, false);
  const recente = novaListaPermitida([{ id: "j2", status: "pronta", created_at: "2026-12-09T10:00:00Z" }], agora);
  assert.equal(recente.ok, false);
  if (!recente.ok) assert.equal(recente.jobId, "j2");
  assert.deepEqual(novaListaPermitida([{ id: "j3", status: "pronta", created_at: "2026-12-08T10:00:00Z" }], agora), { ok: true });
  assert.deepEqual(novaListaPermitida([{ id: "j4", status: "erro", created_at: "2026-12-09T14:00:00Z" }], agora), { ok: true });
  assert.deepEqual(novaListaPermitida([{ id: "j5", status: "cancelada", created_at: "2026-12-09T14:00:00Z" }], agora), { ok: true });
});

test("progresso: pelos dias que faltam, 90% no DataJud, 100% fora de montando", () => {
  const fila = janelasCarteira("2026-12-09");
  assert.equal(progressoCarteira({ status: "montando", fase: "djen", fila, dias: 90 }), 2);
  assert.equal(progressoCarteira({ status: "montando", fase: "djen", fila: fila.slice(3), dias: 90 }), 44);
  assert.equal(progressoCarteira({ status: "montando", fase: "djen", fila: [], dias: 90 }), 88);
  assert.equal(progressoCarteira({ status: "montando", fase: "datajud", fila: [], dias: 90 }), 90);
  assert.equal(progressoCarteira({ status: "pronta", fase: "fim", fila: [], dias: 90 }), 100);
});
