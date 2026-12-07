import { test } from "node:test";
import assert from "node:assert/strict";
import { modoPrazos, modoEfetivo, precisaEscolherModo, motivoNaoAuto, elegivelAuto, motivoDescarteValido, type EntradaElegivel } from "../src/lib/prazos-modo.ts";

test("modoPrazos: sem bloco é null (ainda não escolheu) e o efetivo é confirmar", () => {
  assert.equal(modoPrazos(null), null);
  assert.equal(modoPrazos({}), null);
  assert.equal(modoPrazos({ prazos_publicacao: { modo: "xyz" } }), null);
  assert.equal(modoEfetivo({}), "confirmar");
  assert.equal(precisaEscolherModo({ avisos: { resumo_hora: 10 } }), true);
});

test("modoPrazos: legado, adiado e automático", () => {
  assert.equal(modoPrazos({ prazos_publicacao: { modo: "confirmar", legado: true } }), "confirmar");
  assert.equal(modoPrazos({ prazos_publicacao: { modo: "confirmar", adiado: true } }), "confirmar");
  assert.equal(modoEfetivo({ prazos_publicacao: { modo: "automatico" } }), "automatico");
  assert.equal(precisaEscolherModo({ prazos_publicacao: { modo: "confirmar", adiado: true } }), false);
});

const limpo: EntradaElegivel = {
  exigeProvidencia: true, prazoDias: 15, confianca: "alta", dataFim: "2026-12-28", hoje: "2026-12-07",
  ativa: true, duplicata: false, avisoDobro: null,
  avisos: ["Feriados municipais e suspensões de expediente de uma vara específica não estão na conta — eles só podem prorrogar a data. Confira no tribunal."],
  processoEncerrado: false,
};

test("elegivelAuto: caso limpo é agendado sozinho (aviso informativo de feriado municipal não bloqueia)", () => {
  assert.equal(motivoNaoAuto(limpo), null);
  assert.equal(elegivelAuto(limpo), true);
});

test("elegivelAuto: cada dúvida devolve o motivo e o prazo fica para confirmar", () => {
  assert.equal(motivoNaoAuto({ ...limpo, exigeProvidencia: false }), "sem_providencia");
  assert.equal(motivoNaoAuto({ ...limpo, prazoDias: null }), "sem_dias");
  assert.equal(motivoNaoAuto({ ...limpo, prazoDias: 0 }), "sem_dias");
  assert.equal(motivoNaoAuto({ ...limpo, confianca: "baixa" }), "confianca");
  assert.equal(motivoNaoAuto({ ...limpo, confianca: undefined }), "confianca");
  assert.equal(motivoNaoAuto({ ...limpo, dataFim: null }), "sem_data");
  assert.equal(motivoNaoAuto({ ...limpo, dataFim: "2026-12-06" }), "vencido");
  assert.equal(motivoNaoAuto({ ...limpo, dataFim: "2026-12-07" }), null, "vence hoje ainda é agendado");
  assert.equal(motivoNaoAuto({ ...limpo, ativa: false }), "cancelada");
  assert.equal(motivoNaoAuto({ ...limpo, duplicata: true }), "duplicata");
  assert.equal(motivoNaoAuto({ ...limpo, avisoDobro: "Nos Juizados Especiais a Fazenda Pública não tem prazo em dobro." }), "dobro");
  assert.equal(motivoNaoAuto({ ...limpo, avisos: ["Feriados nacionais de 2029 calculados por regra (...)"] }), "aviso");
  assert.equal(motivoNaoAuto({ ...limpo, processoEncerrado: true }), "processo_encerrado");
});

test("motivoDescarteValido", () => {
  assert.equal(motivoDescarteValido("nao_cliente"), true);
  assert.equal(motivoDescarteValido("qualquer"), false);
  assert.equal(motivoDescarteValido(null), false);
});
