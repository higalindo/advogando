import { test } from "node:test";
import assert from "node:assert/strict";
import { ATOS_PRAZO, ATOS_RECURSO, correNoRecessoPenal, isAtoPrazo, prazoLegal, ritoDoProcesso, type AtoPrazo, type Rito } from "../src/lib/prazos-legais.ts";
import { calcularPrazo, ehJuizado, regraDobro } from "../src/lib/prazos.ts";

const p = (rito: Rito, ato: AtoPrazo, texto?: string) => {
  const r = prazoLegal(rito, ato, texto);
  return r ? `${r.dias} ${r.contagem}` : null;
};

test("apelação criminal: 5 dias corridos para interpor, 8 para razões e 8 para contrarrazões (CPP 593 e 600)", () => {
  assert.equal(p("penal", "apelacao"), "5 corridos");
  assert.equal(p("penal", "razoes_apelacao"), "8 corridos");
  assert.equal(p("penal", "contrarrazoes"), "8 corridos");
  assert.match(prazoLegal("penal", "apelacao")!.fundamento, /593/);
  assert.match(prazoLegal("penal", "razoes_apelacao")!.fundamento, /600/);
});

test("contravenção penal: razões e contrarrazões em 3 dias (CPP 600)", () => {
  assert.equal(p("penal", "razoes_apelacao", "Processo por contravenção penal (art. 21 da LCP)"), "3 corridos");
  assert.equal(p("penal", "contrarrazoes", "contravenção"), "3 corridos");
  assert.equal(p("penal", "apelacao", "contravenção"), "5 corridos");
});

test("tabela penal (CPP, LEP, Lei 8.038)", () => {
  assert.equal(p("penal", "recurso_sentido_estrito"), "5 corridos");
  assert.equal(p("penal", "razoes_rese"), "2 corridos");
  assert.equal(p("penal", "embargos_declaracao"), "2 corridos");
  assert.equal(p("penal", "embargos_infringentes"), "10 corridos");
  assert.equal(p("penal", "agravo_execucao_penal"), "5 corridos");
  assert.equal(p("penal", "resposta_acusacao"), "10 corridos");
  assert.equal(p("penal", "alegacoes_finais"), "5 corridos");
  assert.equal(p("penal", "recurso_especial"), "15 corridos");
  assert.equal(p("penal", "recurso_extraordinario"), "15 corridos");
  assert.equal(p("penal", "agravo_interno"), "5 corridos");
  assert.equal(p("penal", "recurso_ordinario_hc"), "5 corridos");
  assert.equal(p("penal", "contestacao"), null);
});

test("JECRIM: apelação 10 dias já com razões; ED 5; o resto segue o CPP", () => {
  assert.equal(p("jecrim", "apelacao"), "10 corridos");
  assert.equal(p("jecrim", "contrarrazoes"), "10 corridos");
  assert.equal(p("jecrim", "embargos_declaracao"), "5 corridos");
  assert.equal(p("jecrim", "recurso_sentido_estrito"), "5 corridos");
});

test("ECA: recursos 10 dias corridos, ED 5", () => {
  assert.equal(p("eca", "apelacao"), "10 corridos");
  assert.equal(p("eca", "agravo_instrumento"), "10 corridos");
  assert.equal(p("eca", "embargos_declaracao"), "5 corridos");
});

test("tabela cível (CPC, dias úteis)", () => {
  for (const ato of ["contestacao", "replica", "apelacao", "contrarrazoes", "agravo_instrumento", "agravo_interno",
    "recurso_especial", "recurso_extraordinario", "agravo_resp_re", "pagamento_cumprimento", "impugnacao_cumprimento",
    "embargos_execucao", "manifestacao_laudo", "manifestacao_documentos"] as AtoPrazo[]) {
    assert.equal(p("civel", ato), "15 uteis", ato);
  }
  assert.equal(p("civel", "embargos_declaracao"), "5 uteis");
  assert.equal(p("civel", "manifestacao_generica"), "5 uteis");
  assert.equal(p("civel", "pagamento_execucao"), "3 uteis");
  assert.equal(p("civel", "alimentos_pagamento"), "3 uteis");
});

test("Juizado cível: recurso inominado 10 dias úteis, ED 5", () => {
  assert.equal(p("juizado_civel", "apelacao"), "10 uteis");
  assert.equal(p("juizado_civel", "contrarrazoes"), "10 uteis");
  assert.equal(p("juizado_civel", "embargos_declaracao"), "5 uteis");
});

test("trabalhista: CLT primeiro (8 dias para recursos, ED 5, embargos à execução 5)", () => {
  for (const ato of ["apelacao", "contrarrazoes", "recurso_especial", "agravo_instrumento", "agravo_peticao", "agravo_interno",
    "impugnacao_calculos", "embargos_tst", "recurso_adesivo"] as AtoPrazo[]) {
    assert.equal(p("trabalhista", ato), "8 uteis", ato);
  }
  assert.equal(p("trabalhista", "embargos_declaracao"), "5 uteis");
  assert.equal(p("trabalhista", "embargos_execucao"), "5 uteis");
  assert.equal(p("trabalhista", "recurso_extraordinario"), "15 uteis");
  assert.match(prazoLegal("trabalhista", "apelacao")!.nome, /Recurso ordinário/);
  // CLT não fixa prazo de contestação (é em audiência): sem linha
  assert.equal(p("trabalhista", "contestacao"), null);
});

test("rito pela classe, órgão, tribunal e área", () => {
  assert.equal(ritoDoProcesso({ classe: "APELAÇÃO CRIMINAL" }), "penal");
  assert.equal(ritoDoProcesso({ classe: "Ação Penal - Procedimento Ordinário", orgao: "1ª Vara" }), "penal");
  assert.equal(ritoDoProcesso({ classe: "Procedimento Comum", orgao: "2ª Vara Criminal de Campinas" }), "penal");
  assert.equal(ritoDoProcesso({ classe: "Termo Circunstanciado", orgao: "Juizado Especial Criminal" }), "jecrim");
  assert.equal(ritoDoProcesso({ classe: "Procedimento do Juizado Especial Cível" }), "juizado_civel");
  assert.equal(ritoDoProcesso({ classe: "Ação Trabalhista - Rito Ordinário", tribunal: "TRT2" }), "trabalhista");
  assert.equal(ritoDoProcesso({ classe: "ATOrd", orgao: "3ª Vara do Trabalho de Santos" }), "trabalhista");
  assert.equal(ritoDoProcesso({ classe: "Apuração de Ato Infracional", orgao: "Vara da Infância e Juventude" }), "eca");
  assert.equal(ritoDoProcesso({ classe: "Procedimento Comum Cível", orgao: "5ª Vara Cível" }), "civel");
  assert.equal(ritoDoProcesso({ area: "criminal" }), "penal");
  assert.equal(ritoDoProcesso({}), "civel");
});

test("réu preso / Maria da Penha: corre na suspensão de 20/12 a 20/01 (CPP 798-A)", () => {
  assert.equal(correNoRecessoPenal("O réu encontra-se preso preventivamente."), true);
  assert.equal(correNoRecessoPenal("Violência doméstica - Lei 11.340/2006"), true);
  assert.equal(correNoRecessoPenal("Defiro as medidas protetivas de urgência."), true);
  assert.equal(correNoRecessoPenal("O réu responde ao processo em liberdade."), false);
});

test("chaves válidas e atos de recurso", () => {
  assert.ok(ATOS_PRAZO.every(isAtoPrazo));
  assert.equal(isAtoPrazo("qualquer"), false);
  assert.ok(ATOS_RECURSO.has("apelacao"));
  assert.ok(!ATOS_RECURSO.has("contestacao"));
});

test("motor: apelação criminal de 5 dias corridos com prorrogação no fim de semana", () => {
  // Disponibilizada sex 05/06/2026 → publicada seg 08/06 → conta de ter 09/06 a sáb 13/06 → prorroga seg 15/06
  const r = calcularPrazo({ dataDisponibilizacao: "2026-06-05", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(r.dataInicio, "2026-06-09");
  assert.equal(r.dataFim, "2026-06-15");
});

test("motor: suspensão de 20/12 a 20/01 no penal, salvo réu preso", () => {
  const solto = calcularPrazo({ dataDisponibilizacao: "2026-12-18", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(solto.dataFim, "2027-01-25");
  const preso = calcularPrazo({ dataDisponibilizacao: "2026-12-18", dias: 5, contagem: "corridos", holidays: [], reuPreso: true });
  assert.equal(preso.dataFim, "2026-12-28");
});

test("motor: retomada depois da suspensão em domingo começa no dia útil seguinte (Súmula 310)", () => {
  // 21/01/2029 é domingo: conta de seg 22/01 a sex 26/01
  const r = calcularPrazo({ dataDisponibilizacao: "2028-12-18", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(r.dataInicio, "2029-01-22");
  assert.equal(r.dataFim, "2029-01-26");
});

test("dobro por rito: penal só Defensoria; ECA sem dobro para MP/Fazenda; trabalhista sem litisconsortes", () => {
  assert.equal(regraDobro("mp", { rito: "penal" }).emDobro, false);
  assert.equal(regraDobro("fazenda", { rito: "penal" }).emDobro, false);
  assert.equal(regraDobro("defensoria", { rito: "penal" }).emDobro, true);
  assert.equal(regraDobro("mp", { rito: "eca" }).emDobro, false);
  assert.equal(regraDobro("defensoria", { rito: "eca" }).emDobro, true);
  assert.equal(regraDobro("litisconsortes", { rito: "trabalhista", autosEletronicos: false }).emDobro, false);
  assert.equal(regraDobro("fazenda", { rito: "trabalhista", recurso: true }).emDobro, true);
  assert.equal(regraDobro("fazenda", { rito: "trabalhista", recurso: false }).emDobro, false);
  assert.equal(regraDobro("mp", { rito: "civel" }).emDobro, true);
});

test("ehJuizado reconhece JECRIM e JEFAZ", () => {
  assert.equal(ehJuizado("JECRIM", null), true);
  assert.equal(ehJuizado(null, "JEFAZ - Santos"), true);
});
