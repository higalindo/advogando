import { test } from "node:test";
import assert from "node:assert/strict";
import { saudacaoBR, horaBR, dataExtensoBR, cruzaRecesso } from "../src/app/app/(shell)/hoje/tempo.ts";
import { passosJuridicos } from "../src/app/app/(shell)/hoje/passos.ts";
import { buscaValida, dicaBuscaCurta, tituloPorPartes, situacaoNaCaixa } from "../src/components/app/busca-regras.ts";

test("saudação e hora sempre no fuso de Brasília (não no do servidor)", () => {
  // 11h30 UTC = 8h30 em Brasília
  assert.equal(horaBR(new Date("2026-12-06T11:30:00Z")), 8);
  assert.equal(saudacaoBR(new Date("2026-12-06T11:30:00Z")), "Bom dia");
  // 14h59 UTC = 11h59 BRT; 15h00 UTC = 12h BRT
  assert.equal(saudacaoBR(new Date("2026-12-06T14:59:00Z")), "Bom dia");
  assert.equal(saudacaoBR(new Date("2026-12-06T15:00:00Z")), "Boa tarde");
  // 21h UTC = 18h BRT
  assert.equal(saudacaoBR(new Date("2026-12-06T21:00:00Z")), "Boa noite");
  // 02h UTC do dia 7 = 23h do dia 6 em Brasília; meia-noite BRT = 03h UTC
  assert.equal(saudacaoBR(new Date("2026-12-07T02:00:00Z")), "Boa noite");
  assert.equal(horaBR(new Date("2026-12-07T03:00:00Z")), 0);
  assert.equal(saudacaoBR(new Date("2026-12-07T03:00:00Z")), "Bom dia");
  // Data: 02h UTC do dia 7 ainda é domingo, 6 de dezembro em Brasília
  assert.equal(dataExtensoBR(new Date("2026-12-07T02:00:00Z")), "domingo, 6 de dezembro");
});

test("cruzaRecesso: só quando o vencimento cai depois de um recesso no meio da contagem", () => {
  assert.equal(cruzaRecesso("2026-12-10", "2027-02-03"), true);
  assert.equal(cruzaRecesso("2026-12-22", "2027-01-28"), true); // começou dentro do recesso
  assert.equal(cruzaRecesso("2026-11-01", "2026-11-20"), false);
  assert.equal(cruzaRecesso("2027-01-25", "2027-02-10"), false);
  assert.equal(cruzaRecesso("2026-12-01", "2026-12-15"), false);
  assert.equal(cruzaRecesso(null, "2027-02-03"), false);
  assert.equal(cruzaRecesso("2027-02-03", "2026-12-10"), false);
});

test("Primeiros passos: os 6 passos, com o botão de cada um", () => {
  const base = { steps: {}, temOab: true, temCelular: false, temProcesso: false, temPrazoConfirmado: false };
  const p = passosJuridicos(base);
  assert.deepEqual(p.map((x) => x.key), ["oab", "celular", "ver_prazo", "processos", "primeiro_prazo", "equipe"]);
  assert.equal(p[0].estado, "feito");
  assert.equal(p[1].acao, "instalar");
  assert.equal(p[1].cta, "Ver como instalar");
  assert.equal(p.find((x) => x.key === "primeiro_prazo")?.cta, "Ver prazos a confirmar");
  assert.equal(p.find((x) => x.key === "primeiro_prazo")?.estado, "aguardando");
  assert.equal(p.find((x) => x.key === "equipe")?.cta, "Convidar pessoa");
  assert.equal(p.find((x) => x.key === "equipe")?.estado, "a_fazer");
  assert.equal(passosJuridicos({ ...base, temEquipe: true }).find((x) => x.key === "equipe")?.estado, "feito");
  assert.equal(passosJuridicos({ ...base, temProcesso: true }).find((x) => x.key === "processos")?.estado, "feito");
  assert.equal(passosJuridicos({ ...base, temSugerido: true }).find((x) => x.key === "primeiro_prazo")?.estado, "a_fazer");
});

test("Busca: mínimo de 2 letras ou 4 números", () => {
  assert.equal(buscaValida("a"), false);
  assert.equal(buscaValida("ar"), true);
  assert.equal(buscaValida("123"), false);
  assert.equal(buscaValida("1234"), true);
  assert.equal(buscaValida("0001.2"), true);
  assert.equal(dicaBuscaCurta("a"), "Digite ao menos 2 letras ou 4 números.");
  assert.equal(dicaBuscaCurta(""), null);
  assert.equal(dicaBuscaCurta("silva"), null);
});

test("Título do processo pelas partes", () => {
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }, { nome: "Banco X", polo: "passivo" }]), "Ana x Banco X");
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }, { nome: "Banco X", polo: "passivo" }, { nome: "Banco Y", polo: "passivo" }]), "Ana x Banco X e outros");
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }]), "Ana");
  assert.equal(tituloPorPartes([]), null);
  assert.equal(situacaoNaCaixa("nova"), "Na caixa");
  assert.equal(situacaoNaCaixa("lida"), "Lida");
});
