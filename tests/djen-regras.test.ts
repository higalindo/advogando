import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chaveOabDjen, poloDeCodigo, inferirPoloRepresentado, consolidarPolo, itemTemOab,
  normalizarNome, nomesIguais, nomeBuscavel, itemCitaAdvogado, itemCitaParte,
  cadernoMudou, dataBRparaISO, diasUteisEntre, tribunalAtrasado, inicioJanela,
} from "../src/lib/djen-regras.ts";

const adv = (nome: string, uf: string, numero: string) => ({ advogado: { nome, uf_oab: uf, numero_oab: numero } });
const minhas = new Set([chaveOabDjen("SP", "030217")]);

// ---------- Polo ----------

test("chave da OAB ignora zeros à esquerda e caixa da UF", () => {
  assert.equal(chaveOabDjen("sp", "030217"), "SP:30217");
  assert.equal(chaveOabDjen("SP", 30217), "SP:30217");
});

test("código de polo do DJEN", () => {
  assert.equal(poloDeCodigo("A"), "ativo");
  assert.equal(poloDeCodigo("p"), "passivo");
  assert.equal(poloDeCodigo("T"), "terceiro");
  assert.equal(poloDeCodigo("D"), null);
  assert.equal(poloDeCodigo(""), null);
  assert.equal(poloDeCodigo(null), null);
});

test("polo representado: OAB do escritório e destinatários num só polo", () => {
  const it = {
    destinatarios: [{ nome: "MARIA DA SILVA", polo: "A" }, { nome: "JOÃO DA SILVA", polo: "A" }],
    destinatarioadvogados: [adv("FULANA DE TAL", "SP", "30217")],
  };
  assert.equal(inferirPoloRepresentado(it, minhas), "ativo");
});

test("polo representado: sem OAB do escritório → null", () => {
  const it = { destinatarios: [{ nome: "X Y", polo: "P" }], destinatarioadvogados: [adv("OUTRO", "RJ", "30217")] };
  assert.equal(inferirPoloRepresentado(it, minhas), null);
});

test("polo representado: polos misturados → null; 'D' não conta", () => {
  const misto = { destinatarios: [{ nome: "A", polo: "A" }, { nome: "B", polo: "P" }], destinatarioadvogados: [adv("F", "SP", "30217")] };
  assert.equal(inferirPoloRepresentado(misto, minhas), null);
  const comOutros = { destinatarios: [{ nome: "A", polo: "P" }, { nome: "MP", polo: "D" }], destinatarioadvogados: [adv("F", "SP", "30217")] };
  assert.equal(inferirPoloRepresentado(comOutros, minhas), "passivo");
});

test("consolidar polo entre comunicações do mesmo processo", () => {
  assert.equal(consolidarPolo(["ativo", null, "ativo"]), "ativo");
  assert.equal(consolidarPolo(["ativo", "passivo"]), null);
  assert.equal(consolidarPolo([null, undefined]), null);
});

test("itemTemOab", () => {
  assert.equal(itemTemOab({ destinatarioadvogados: [adv("F", "SP", "0030217")] }, minhas), true);
  assert.equal(itemTemOab({ destinatarioadvogados: [] }, minhas), false);
  assert.equal(itemTemOab({ destinatarioadvogados: [adv("F", "SP", "30217")] }, new Set()), false);
});

// ---------- Nomes ----------

test("normalizar nome: acentos, caixa, pontuação e espaços", () => {
  assert.equal(normalizarNome("  José  d'Ávila-Souza "), "JOSE D AVILA SOUZA");
  assert.ok(nomesIguais("Ana Lúcia Peçanha", "ANA LUCIA PECANHA"));
  assert.ok(!nomesIguais("Ana Lúcia", "Ana Lúcia Peçanha"));
  assert.ok(!nomesIguais("", ""));
});

test("nome buscável: exige nome e sobrenome", () => {
  assert.ok(nomeBuscavel("Maria Souza"));
  assert.ok(!nomeBuscavel("Maria"));
  assert.ok(!nomeBuscavel("Ana B"));
  assert.ok(!nomeBuscavel(""));
});

test("advogado e parte citados pelo nome exato", () => {
  const it = {
    destinatarios: [{ nome: "Empresa Alfa Ltda", polo: "P" }, { nome: "Carlos Mendes", polo: "" }],
    destinatarioadvogados: [adv("Fernanda Araújo Lima", "MG", "123")],
  };
  assert.ok(itemCitaAdvogado(it, "FERNANDA ARAUJO LIMA"));
  assert.ok(!itemCitaAdvogado(it, "Fernanda Lima"));
  assert.equal(itemCitaParte(it, "empresa alfa ltda"), "passivo");
  assert.equal(itemCitaParte(it, "Carlos Mendes"), "outro");
  assert.equal(itemCitaParte(it, "Carlos Mendes Filho"), null);
});

// ---------- Caderno ----------

test("caderno: versão mudou entre leituras processadas", () => {
  const a = { versao: "1", status: "Processado", hash: "aaa" };
  assert.equal(cadernoMudou(a, { versao: "2", status: "Processado", hash: "bbb" }), true);
  assert.equal(cadernoMudou(a, { versao: 1, status: "Processado", hash: "aaa" }), false);
});

test("caderno: hash mudou com a mesma versão", () => {
  assert.equal(cadernoMudou({ versao: "3", status: "Processado", hash: "x" }, { versao: "3", status: "Processado", hash: "y" }), true);
});

test("caderno: 1ª leitura, ainda processando ou sem dados não é mudança", () => {
  assert.equal(cadernoMudou(null, { versao: "2", status: "Processado" }), false);
  assert.equal(cadernoMudou({ versao: "1", status: "Em processamento" }, { versao: "2", status: "Processado" }), false);
  assert.equal(cadernoMudou({ versao: "1", status: "Processado" }, { versao: "2", status: "Em processamento" }), false);
  assert.equal(cadernoMudou({ status: "Processado" }, { status: "Processado" }), false);
});

// ---------- Datas ----------

test("data BR para ISO", () => {
  assert.equal(dataBRparaISO("03/12/2026"), "2026-12-03");
  assert.equal(dataBRparaISO("2026-12-03"), null);
});

test("dias úteis entre datas (exclui fim de semana e feriado)", () => {
  // qui 03/12/2026 → seg 07/12: sex 04 e seg 07 = 2
  assert.equal(diasUteisEntre("2026-12-03", "2026-12-07"), 2);
  // ter 08/12 feriado (Dia da Justiça)
  assert.equal(diasUteisEntre("2026-12-04", "2026-12-09", new Set(["2026-12-08"])), 2);
  assert.equal(diasUteisEntre("2026-12-07", "2026-12-07"), 0);
});

test("tribunal atrasado: mais de 3 dias úteis", () => {
  // última sex 27/11; até qui 03/12: 30/11, 01, 02, 03 = 4 → atrasado
  assert.equal(tribunalAtrasado("2026-11-27", "2026-12-03"), true);
  // até qua 02/12: 3 → em dia
  assert.equal(tribunalAtrasado("2026-11-27", "2026-12-02"), false);
  assert.equal(tribunalAtrasado(null, "2026-12-02"), false);
});

test("janela de busca: entre min e max dias", () => {
  assert.equal(inicioJanela(null, "2026-12-10", 7, 14), "2026-11-26");
  assert.equal(inicioJanela("2026-12-08T10:00:00Z", "2026-12-10", 7, 14), "2026-12-03");
  assert.equal(inicioJanela("2026-10-01", "2026-12-10", 3, 30), "2026-11-10");
  assert.equal(inicioJanela("2026-12-05", "2026-12-10", 3, 30), "2026-12-04");
});
