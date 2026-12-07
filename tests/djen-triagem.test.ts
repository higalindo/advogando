import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { apelidos, falso, definirFalsos } from "./_modulos.ts";
import { supabaseFalso, type Linha } from "./_supabase-falso.ts";
import {
  triarPublicacao, hojeEmBrasilia, compromissoJaPassou, ehCargaInicial, marcasDaCarga, aiJsonDaCargaInicial,
  montarTriagem, lerTriagem, textoAvisoTriagem, textoResumoCarga, duvidasDoVencimento, diaDeReferencia,
  FOLGA_VENCIDO_UTEIS, FOLGA_DUVIDA_UTEIS, CHAVE_AVISO_CARGA, FILTRO_SEM_TRIAGEM, folgaExigida, textoDuvidasToleradas,
  contagemTocaRecesso, type DuvidaTriagem,
} from "../src/lib/djen-triagem.ts";
import { diasCitados } from "../src/lib/ai-guard.ts";
import { calcularPrazo, diasUteisAte } from "../src/lib/prazos.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Triagem da primeira captura (src/lib/djen-triagem.ts): prazo que já chega vencido vai direto para "Lidas".
// 1ª parte: a função pura. 2ª parte: a ligação na gravação (gravarItens) e na fila da IA (processAiQueue), com o banco falso.

// ---------- Função pura ----------

const HOJE = "2026-12-07";
const base = { hoje: HOJE, primeiraCaptura: true, dataInicio: "2026-11-20" };

test("triagem: prazo vencido ontem na primeira captura vai direto para Lidas", () => {
  const d = triarPublicacao({ ...base, dataFim: "2026-12-06" });
  assert.deepEqual(d, { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-12-06" });
});

test("triagem: prazo que vence hoje NÃO é vencido (ainda dá tempo)", () => {
  assert.deepEqual(triarPublicacao({ ...base, dataFim: HOJE }), { arquivar: false, motivo: "em_aberto" });
});

test("triagem: prazo que vence amanhã segue o fluxo normal", () => {
  assert.deepEqual(triarPublicacao({ ...base, dataFim: "2026-12-08" }), { arquivar: false, motivo: "em_aberto" });
});

test("triagem: prazo que ainda não começou a contar nunca é arquivado", () => {
  // Contagem começa depois de hoje (publicação recente)
  assert.deepEqual(triarPublicacao({ ...base, dataInicio: "2026-12-09", dataFim: "2026-12-29" }), { arquivar: false, motivo: "ainda_nao_comecou" });
  // Início depende de intimação pessoal ou leitura no portal: mesmo com data "vencida" na conta, não arquiva
  assert.deepEqual(triarPublicacao({ ...base, aguardaInicio: true, dataFim: "2026-11-30" }), { arquivar: false, motivo: "ainda_nao_comecou" });
  // Dado incoerente (início futuro com fim passado): na dúvida, aparece
  assert.equal(triarPublicacao({ ...base, dataInicio: "2026-12-20", dataFim: "2026-12-01" }).arquivar, false);
});

test("triagem: publicação sem prazo segue o fluxo de sempre", () => {
  assert.deepEqual(triarPublicacao({ ...base, dataFim: null }), { arquivar: false, motivo: "sem_prazo" });
  assert.deepEqual(triarPublicacao({ ...base, dataFim: undefined }), { arquivar: false, motivo: "sem_prazo" });
  assert.deepEqual(triarPublicacao({ ...base, dataFim: "data inválida" }), { arquivar: false, motivo: "sem_prazo" });
});

test("triagem: captura diária (não é a primeira) nunca arquiva, mesmo com prazo vencido há muito tempo", () => {
  for (const dataFim of ["2026-12-06", "2026-11-01", "2025-01-01", HOJE, "2026-12-30", null]) {
    assert.deepEqual(triarPublicacao({ hoje: HOJE, primeiraCaptura: false, dataFim, dataInicio: "2026-10-01" }), { arquivar: false, motivo: "nao_e_primeira_captura" });
  }
});

test("triagem: sem data de início informada, decide só pela data fatal; sem hoje válido, não arquiva", () => {
  assert.equal(triarPublicacao({ hoje: HOJE, primeiraCaptura: true, dataFim: "2026-12-01" }).arquivar, true);
  assert.equal(triarPublicacao({ hoje: "", primeiraCaptura: true, dataFim: "2026-12-01" }).arquivar, false);
  // Timestamp completo na data fatal vale pelo dia
  assert.equal(triarPublicacao({ hoje: HOJE, primeiraCaptura: true, dataFim: "2026-12-06T23:59:59-03:00" }).arquivar, true);
});

test("triagem: virada do dia no fuso de Brasília (America/Sao_Paulo, UTC-3)", () => {
  // 02:59 UTC do dia 8 ainda é dia 7 em Brasília; 03:00 UTC já é dia 8
  assert.equal(hojeEmBrasilia(new Date("2026-12-08T02:59:59Z")), "2026-12-07");
  assert.equal(hojeEmBrasilia(new Date("2026-12-08T03:00:00Z")), "2026-12-08");
  const fim = "2026-12-07";
  // 23h59 de Brasília do dia fatal: ainda em aberto. Um minuto depois (dia 8): vencido.
  assert.equal(triarPublicacao({ hoje: hojeEmBrasilia(new Date("2026-12-08T02:59:00Z")), primeiraCaptura: true, dataFim: fim }).arquivar, false);
  assert.equal(triarPublicacao({ hoje: hojeEmBrasilia(new Date("2026-12-08T03:00:00Z")), primeiraCaptura: true, dataFim: fim }).arquivar, true);
  // Virada de ano
  assert.equal(hojeEmBrasilia(new Date("2027-01-01T01:30:00Z")), "2026-12-31");
});

test("triagem: recesso de 20/12 a 20/01. Prazo empurrado para depois de 20/01 não é vencido", () => {
  // Disponibilizada em 15/12/2026, 15 dias úteis: conta 17 e 18/12, suspende no recesso e volta em 21/01
  const calc = calcularPrazo({ dataDisponibilizacao: "2026-12-15", dias: 15, contagem: "uteis", holidays: [] });
  assert.ok(calc.dataFim > "2027-01-20", `fatal ${calc.dataFim} deveria cair depois do recesso`);
  // Escritório entra em 12/01/2027 (no meio do recesso): a publicação tem 28 dias, mas o prazo está em aberto
  assert.deepEqual(
    triarPublicacao({ hoje: "2027-01-12", primeiraCaptura: true, dataFim: calc.dataFim, dataInicio: calc.dataInicio }),
    { arquivar: false, motivo: "em_aberto" },
  );
  // Em 21/01 (volta do recesso) continua em aberto; só depois da data fatal vira vencido
  assert.equal(triarPublicacao({ hoje: "2027-01-21", primeiraCaptura: true, dataFim: calc.dataFim, dataInicio: calc.dataInicio }).arquivar, false);
  assert.equal(triarPublicacao({ hoje: calc.dataFim, primeiraCaptura: true, dataFim: calc.dataFim, dataInicio: calc.dataInicio }).arquivar, false);
  // Prazo curto que venceu ANTES do recesso (3 dias úteis de 14/12: vence 18/12) é vencido em 12/01
  const curto = calcularPrazo({ dataDisponibilizacao: "2026-12-14", dias: 3, contagem: "uteis", holidays: [] });
  assert.equal(curto.dataFim, "2026-12-18");
  assert.equal(triarPublicacao({ hoje: "2027-01-12", primeiraCaptura: true, dataFim: curto.dataFim, dataInicio: curto.dataInicio }).arquivar, true);
});

test("audiência com data já passada não vira compromisso sugerido; hoje e futuro, sim", () => {
  assert.equal(compromissoJaPassou("2026-12-06", HOJE), true);
  assert.equal(compromissoJaPassou(HOJE, HOJE), false);
  assert.equal(compromissoJaPassou("2026-12-08", HOJE), false);
  assert.equal(compromissoJaPassou(null, HOJE), false);
});

test("marcas em ai_json: carga inicial, preservação na leitura e triagem gravada", () => {
  assert.equal(ehCargaInicial(aiJsonDaCargaInicial()), true);
  // Antes da leitura a marca é uma lista (o gatilho do banco que deduz a categoria só olha objetos)
  assert.deepEqual(aiJsonDaCargaInicial(), ["carga_inicial"]);
  assert.deepEqual(marcasDaCarga(aiJsonDaCargaInicial()), { carga_inicial: true });
  assert.equal(ehCargaInicial([]), false);
  assert.equal(ehCargaInicial(["outra"]), false);
  assert.equal(ehCargaInicial(null), false);
  assert.equal(ehCargaInicial({ origem: "ia" }), false);
  assert.equal(ehCargaInicial({ carga_inicial: "true" }), false);
  assert.deepEqual(marcasDaCarga({ carga_inicial: true, titulo: "x" }), { carga_inicial: true });
  // A leitura só carrega a marca da carga: nenhuma outra chave antiga viaja com ela
  assert.deepEqual(marcasDaCarga({ carga_inicial: true, carga_inicial_aviso: "2026-12-07T12:00:00Z" }), { carga_inicial: true });
  assert.deepEqual(marcasDaCarga({ titulo: "x" }), {});
  const t = montarTriagem({ dataFim: "2026-11-27", dataInicio: "2026-11-20", prazoDias: 5, contagem: "uteis", emDobro: false, em: "2026-12-07T12:00:00Z" });
  assert.deepEqual(lerTriagem({ origem: "ia", triagem: t }), t);
  assert.deepEqual(lerTriagem(t), t, "aceita também só o valor de ai_json.triagem");
  assert.equal(lerTriagem({ origem: "ia" }), null);
  assert.equal(lerTriagem({ triagem: { motivo: "prazo_vencido", data_fim: "ontem" } }), null);
  assert.equal(lerTriagem(null), null);
});

test("textos: aviso da publicação e resumo da primeira busca, sem alarme", () => {
  assert.equal(textoAvisoTriagem({ data_fim: "2026-11-27" }), "Prazo já vencido quando você entrou (venceu em 27/11/2026). Arquivada como lida automaticamente.");
  assert.equal(textoAvisoTriagem({ data_fim: "2026-11-27" }, false), "Prazo já vencido quando você entrou (venceu em 27/11/2026).");

  const r = textoResumoCarga({ total: 40, emAberto: 6, vencidas: 12 });
  assert.equal(r.titulo, "Primeira busca concluída: encontramos 40 publicações dos últimos 30 dias");
  assert.equal(r.corpo, "6 têm prazo em aberto para você conferir. 12 já estavam com o prazo vencido quando você entrou e foram direto para Lidas, sem alerta. As outras 22 estão na caixa para você ler quando puder.");
  assert.doesNotMatch(`${r.titulo} ${r.corpo}`, /urgente|atenção|perdido|!/i);

  const um = textoResumoCarga({ total: 1, emAberto: 0, vencidas: 1 });
  assert.equal(um.titulo, "Primeira busca concluída: encontramos 1 publicação dos últimos 30 dias");
  assert.equal(um.corpo, "Nenhuma tem prazo em aberto. 1 já estava com o prazo vencido quando você entrou e foi direto para Lidas, sem alerta.");

  assert.equal(textoResumoCarga({ total: 3, emAberto: 1, vencidas: 0 }).corpo, "1 tem prazo em aberto para você conferir. As outras 2 estão na caixa para você ler quando puder.");
  assert.equal(textoResumoCarga({ total: 3, emAberto: 0, vencidas: 0 }).corpo, "Nenhuma tem prazo em aberto. 3 publicações estão na caixa para você ler quando puder.");
  assert.equal(textoResumoCarga({ total: 2, emAberto: 1, vencidas: 0 }).corpo, "1 tem prazo em aberto para você conferir. A outra está na caixa para você ler quando puder.");
});

test("triagem: vencido é medido contra o dia em que a publicação ENTROU, não contra o dia da leitura", () => {
  // Gravada em 07/12 com fatal 07/12 (vencia no dia): lida pela IA em 08/12 ou 10/12, continua em aberto para a triagem
  assert.deepEqual(triarPublicacao({ hoje: "2026-12-08", capturadaEm: "2026-12-07", primeiraCaptura: true, dataFim: "2026-12-07" }), { arquivar: false, motivo: "em_aberto" });
  assert.equal(triarPublicacao({ hoje: "2026-12-10", capturadaEm: "2026-12-07", primeiraCaptura: true, dataFim: "2026-12-08" }).arquivar, false);
  // Já estava vencida quando entrou: arquiva, mesmo lida dias depois
  assert.equal(triarPublicacao({ hoje: "2026-12-10", capturadaEm: "2026-12-07", primeiraCaptura: true, dataFim: "2026-12-01" }).arquivar, true);
  // Dia da captura depois de hoje (relógio estranho): vale hoje
  assert.equal(diaDeReferencia("2026-12-07", "2026-12-09"), "2026-12-07");
  assert.equal(diaDeReferencia("2026-12-10", "2026-12-07T23:00:00Z"), "2026-12-07");
  assert.equal(diaDeReferencia("2026-12-10"), "2026-12-10");
  // Dia da captura informado mas inválido: dúvida, não arquiva
  assert.equal(diaDeReferencia("2026-12-10", null), null);
  assert.deepEqual(triarPublicacao({ hoje: "2026-12-10", capturadaEm: null, primeiraCaptura: true, dataFim: "2026-11-01" }), { arquivar: false, motivo: "duvida" });
  assert.equal(triarPublicacao({ hoje: "2026-12-10", capturadaEm: "ontem", primeiraCaptura: true, dataFim: "2026-11-01" }).arquivar, false);
});

test("triagem: folga em dias úteis. Vencido há pouco segue o fluxo normal (feriado local só empurra a data)", () => {
  const b = { hoje: HOJE, capturadaEm: HOJE, primeiraCaptura: true };
  // Fatal sexta 04/12, entrou segunda 07/12: 1 dia útil. Um feriado municipal na sexta levaria o prazo para hoje.
  const uteis = (fim: string) => diasUteisAte(fim, HOJE, new Set());
  assert.equal(uteis("2026-12-04"), 1);
  assert.deepEqual(triarPublicacao({ ...b, dataFim: "2026-12-04", uteisDesdeVencimento: uteis("2026-12-04") }), { arquivar: false, motivo: "vencido_ha_pouco" });
  assert.equal(uteis("2026-12-02"), FOLGA_VENCIDO_UTEIS);
  assert.equal(triarPublicacao({ ...b, dataFim: "2026-12-02", uteisDesdeVencimento: uteis("2026-12-02") }).arquivar, false);
  assert.equal(triarPublicacao({ ...b, dataFim: "2026-12-01", uteisDesdeVencimento: uteis("2026-12-01") }).arquivar, true);
  // No recesso não passa dia útil: fatal 18/12 vista em 12/01 não é "vencida sem dúvida"
  assert.equal(diasUteisAte("2026-12-18", "2027-01-12", new Set()), 0);
  assert.equal(triarPublicacao({ hoje: "2027-01-12", capturadaEm: "2027-01-12", primeiraCaptura: true, dataFim: "2026-12-18", uteisDesdeVencimento: 0 }).arquivar, false);
  // Folga informada mas inválida: dúvida
  assert.deepEqual(triarPublicacao({ ...b, dataFim: "2026-11-01", uteisDesdeVencimento: null }), { arquivar: false, motivo: "duvida" });
  assert.equal(triarPublicacao({ ...b, dataFim: "2026-11-01", uteisDesdeVencimento: Number.NaN }).arquivar, false);
});

// Base das dúvidas: prazo de 15 dias úteis, vencido em 13/11; os dias úteis desde o vencimento vêm em cada caso.
const comDuvida = (duvidas: DuvidaTriagem[], uteis: number | null | undefined, extra: Partial<Parameters<typeof triarPublicacao>[0]> = {}) =>
  triarPublicacao({ hoje: HOJE, capturadaEm: HOJE, primeiraCaptura: true, dataInicio: "2026-10-23", dataFim: "2026-11-13", prazoDias: 15, dobroAplicado: false, duvidas, uteisDesdeVencimento: uteis, ...extra });
const NAO = { arquivar: false, motivo: "duvida" } as const;

test("triagem: dúvida simples (confiança, aviso do cálculo, réu preso) arquiva só com MAIS de 5 dias úteis de vencido", () => {
  assert.equal(FOLGA_DUVIDA_UTEIS, 5);
  assert.equal(FOLGA_VENCIDO_UTEIS, 3, "sem dúvida a folga continua 3");
  for (const d of ["confianca", "aviso_calculo", "reu_preso"] as const) {
    assert.deepEqual(comDuvida([d], 4), NAO, d);
    assert.deepEqual(comDuvida([d], 5), NAO, `${d}: 5 dias úteis ainda não arquiva`);
    assert.deepEqual(comDuvida([d], 6), { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-11-13", duvidasToleradas: [d], folgaExigida: 5 }, `${d}: 6 arquiva`);
  }
  // As três juntas não somam nada: continuam valendo os 5
  assert.deepEqual(comDuvida(["confianca", "aviso_calculo", "reu_preso"], 5), NAO);
  assert.equal(comDuvida(["confianca", "aviso_calculo", "reu_preso"], 6).arquivar, true);
  // Sem dúvida nenhuma, nada muda: 4 dias úteis bastam e a decisão não carrega campos de dúvida
  assert.deepEqual(comDuvida([], 4), { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-11-13" });
  assert.deepEqual(comDuvida([], 3), { arquivar: false, motivo: "vencido_ha_pouco" });
});

test("triagem: dobro incerto ou afastado só arquiva o que estaria vencido mesmo contando em dobro, mais 5 dias úteis", () => {
  // Prazo de 15: em dobro venceria 15 dias úteis depois. Folga 15 + 5 = 20
  assert.equal(folgaExigida({ duvidas: ["dobro"], prazoDias: 15 }), 20);
  assert.deepEqual(comDuvida(["dobro"], 20), NAO);
  assert.deepEqual(comDuvida(["dobro"], 21), { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-11-13", duvidasToleradas: ["dobro"], folgaExigida: 20 });
  // Prazo de 5: folga 10
  assert.equal(comDuvida(["dobro"], 10, { prazoDias: 5 }).arquivar, false);
  assert.equal(comDuvida(["dobro"], 11, { prazoDias: 5 }).arquivar, true);
  // A conta já foi feita em dobro: a dúvida é o inverso (o prazo real seria menor). Bastam os 5
  assert.equal(folgaExigida({ duvidas: ["dobro"], prazoDias: 15, dobroAplicado: true }), 5);
  assert.equal(comDuvida(["dobro"], 5, { dobroAplicado: true }).arquivar, false);
  assert.equal(comDuvida(["dobro"], 6, { dobroAplicado: true }).arquivar, true);
  // Dias corridos: cada dia corrido de diferença é exigido como dia ÚTIL de folga (mais rigoroso), a conta é a mesma
  assert.equal(comDuvida(["dobro"], 20, { prazoDias: 15 }).arquivar, false);
});

test("triagem: mais de um prazo no texto só arquiva o que estaria vencido pelo MAIOR prazo citado, mais 5 dias úteis", () => {
  // Texto com 5 e 15 dias, conta feita com 5: folga (15 - 5) + 5 = 15
  const b = { prazoDias: 5, maiorPrazoCitado: 15 };
  assert.equal(folgaExigida({ duvidas: ["mais_de_um_prazo"], ...b }), 15);
  assert.deepEqual(comDuvida(["mais_de_um_prazo"], 15, b), NAO);
  assert.deepEqual(comDuvida(["mais_de_um_prazo"], 16, b), { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-11-13", duvidasToleradas: ["mais_de_um_prazo"], folgaExigida: 15 });
  // A conta já usou o maior (ou um prazo maior que os do texto): mínimo 0, valem os 5
  assert.equal(comDuvida(["mais_de_um_prazo"], 5, { prazoDias: 15, maiorPrazoCitado: 15 }).arquivar, false);
  assert.equal(comDuvida(["mais_de_um_prazo"], 6, { prazoDias: 15, maiorPrazoCitado: 15 }).arquivar, true);
  assert.equal(folgaExigida({ duvidas: ["mais_de_um_prazo"], prazoDias: 30, maiorPrazoCitado: 15 }), 5);
  // Sem saber o maior prazo citado, não arquiva, por mais antigo que seja o vencimento
  for (const maiorPrazoCitado of [undefined, null, 0, Number.NaN, -3]) {
    assert.deepEqual(comDuvida(["mais_de_um_prazo"], 500, { prazoDias: 5, maiorPrazoCitado }), NAO, String(maiorPrazoCitado));
  }
});

test("triagem: várias dúvidas juntas valem pela exigência mais rigorosa", () => {
  // Dobro incerto + mais de um prazo (5 e 15), conta com 5 simples. Pior hipótese: 15 em dobro = 30. Folga 30 - 5 + 5 = 30
  // (nunca menos do que a soma das folgas adicionais: 5 do dobro + 10 do maior prazo + 5 = 20)
  const b = { prazoDias: 5, maiorPrazoCitado: 15 };
  assert.equal(folgaExigida({ duvidas: ["dobro", "mais_de_um_prazo"], ...b }), 30);
  assert.equal(comDuvida(["dobro", "mais_de_um_prazo"], 20, b).arquivar, false, "a soma simples das folgas não basta");
  assert.equal(comDuvida(["dobro", "mais_de_um_prazo"], 30, b).arquivar, false);
  assert.deepEqual(comDuvida(["mais_de_um_prazo", "dobro", "confianca"], 31, b),
    { arquivar: true, motivo: "prazo_vencido", dataFim: "2026-11-13", duvidasToleradas: ["mais_de_um_prazo", "dobro", "confianca"], folgaExigida: 30 });
  // Quando o maior prazo citado é o usado, a pior hipótese é exatamente a soma: 15 (dobro) + 0 + 5 = 20
  assert.equal(folgaExigida({ duvidas: ["dobro", "mais_de_um_prazo"], prazoDias: 15, maiorPrazoCitado: 15 }), 20);
  // Conta já em dobro com mais de um prazo no texto: o maior prazo citado também entra em dobro. (15 - 5) x 2 + 5 = 25
  assert.equal(folgaExigida({ duvidas: ["mais_de_um_prazo"], prazoDias: 5, maiorPrazoCitado: 15, dobroAplicado: true }), 25);
  assert.equal(comDuvida(["mais_de_um_prazo"], 25, { ...b, dobroAplicado: true }).arquivar, false);
  assert.equal(comDuvida(["mais_de_um_prazo"], 26, { ...b, dobroAplicado: true }).arquivar, true);
  // Dúvida simples junto com dobro: vale a do dobro
  assert.equal(comDuvida(["reu_preso", "dobro"], 20).arquivar, false);
  assert.equal(comDuvida(["reu_preso", "dobro"], 21).arquivar, true);
  // Dúvida tolerável junto com uma que impede sempre: impede
  assert.deepEqual(comDuvida(["confianca", "data_futura"], 500), NAO);
  assert.deepEqual(comDuvida(["mais_de_um_prazo", "data_futura"], 500, b), NAO);
  assert.deepEqual(comDuvida(["dobro", "citacao"], 500), { arquivar: false, motivo: "ainda_nao_comecou" });
});

test("triagem: réu preso com contagem que encosta em 20/12 a 20/01 não arquiva (se a detecção errou, o prazo estava suspenso)", () => {
  assert.equal(contagemTocaRecesso("2026-10-23", "2026-11-13"), false);
  assert.equal(contagemTocaRecesso("2026-12-10", "2026-12-18"), false, "termina na sexta antes do recesso");
  assert.equal(contagemTocaRecesso("2026-12-10", "2026-12-21"), true, "vencimento prorrogado para dentro do recesso");
  assert.equal(contagemTocaRecesso("2026-12-31", "2027-01-11"), true);
  assert.equal(contagemTocaRecesso("2027-01-20", "2027-01-29"), true);
  assert.equal(contagemTocaRecesso("2027-01-21", "2027-02-01"), false);
  assert.equal(contagemTocaRecesso("2026-12-01", "2027-02-01"), true, "atravessa o recesso inteiro");
  for (const [a, b] of [[null, "2026-11-13"], ["2026-10-23", null], [undefined, undefined], ["2026-11-13", "2026-10-23"], ["x", "y"]]) {
    assert.equal(contagemTocaRecesso(a, b), null);
  }
  // Fora do recesso a conta é a mesma com ou sem réu preso: valem os 5 dias úteis
  assert.equal(folgaExigida({ duvidas: ["reu_preso"], prazoDias: 10, dataInicio: "2026-10-23", dataFim: "2026-11-03" }), 5);
  assert.equal(folgaExigida({ duvidas: ["reu_preso"], prazoDias: 10, dataInicio: "2026-12-31", dataFim: "2027-01-11" }), null);
  assert.equal(folgaExigida({ duvidas: ["reu_preso", "dobro"], prazoDias: 10, dataInicio: "2026-12-31", dataFim: "2027-01-11" }), null);

  // Cenário real, com o motor: disponibilizada em 29/12/2026, 10 dias corridos, "réu preso" detectado por engano.
  // Conta com réu preso: início 31/12, fatal 11/01/2027. Com réu solto, o prazo só corre a partir de 21/01: fatal 01/02.
  const feriados = [{ day: "2027-01-01", name: "Confraternização Universal", scope: "NACIONAL" }];
  for (const [disp, dias] of [["2026-12-29", 10], ["2027-01-04", 10], ["2026-12-29", 8]] as const) {
    const preso = calcularPrazo({ dataDisponibilizacao: disp, dias, contagem: "corridos", emDobro: false, holidays: feriados, reuPreso: true });
    const solto = calcularPrazo({ dataDisponibilizacao: disp, dias, contagem: "corridos", emDobro: false, holidays: feriados, reuPreso: false });
    assert.ok(solto.dataFim >= "2027-01-28", `${disp}: com réu solto o prazo vai além de 28/01 (${solto.dataFim})`);
    for (const captura of ["2027-01-28", "2027-01-29", "2027-02-01", "2027-02-26"]) {
      const uteis = diasUteisAte(preso.dataFim, captura, new Set(feriados.map((f) => f.day)));
      assert.ok(uteis > FOLGA_DUVIDA_UTEIS, "a folga simples de 5 não seguraria");
      assert.deepEqual(triarPublicacao({
        hoje: captura, capturadaEm: captura, primeiraCaptura: true, dataInicio: preso.dataInicio, dataFim: preso.dataFim,
        duvidas: ["reu_preso"], uteisDesdeVencimento: uteis, prazoDias: dias, dobroAplicado: false,
      }), NAO, `${disp} ${dias}d capturada em ${captura}`);
    }
  }
});

test("triagem: prazos sucessivos no texto (um começa quando o outro termina) não arquivam; alternativos seguem a regra do maior prazo", () => {
  const sinais = (texto: string) => duvidasDoVencimento({ ref: "2026-04-01", confianca: "alta", texto, tipoComunicacao: "Intimação", diasNoTexto: diasCitados(texto) });
  for (const texto of [
    "Manifeste-se o autor em réplica no prazo de 15 dias. Em seguida, independentemente de nova intimação, especifiquem as partes as provas em 10 dias.",
    "Diga o autor em 5 dias. Após, manifeste-se o réu no prazo de 15 (quinze) dias.",
    "Às partes para alegações finais no prazo sucessivo de 15 dias, e ao perito para esclarecimentos em 5 dias.",
    "Réplica em 15 dias. Decorrido o prazo, digam as partes em cinco dias se têm provas a produzir.",
    "Prazo de 15 dias para a réplica e, na sequência, 10 dias para especificação de provas.",
    "Manifestem-se em 10 dias e, depois, em 5 dias, sobre o laudo.",
  ]) {
    const d = sinais(texto);
    assert.ok(d.includes("mais_de_um_prazo") && d.includes("prazos_sucessivos"), texto);
  }
  // Sem sinal de sequência ligado a um prazo: só "mais de um prazo" (regra do maior prazo citado)
  for (const texto of [
    "Manifeste-se o autor em 15 dias sobre a contestação e em 5 dias sobre os documentos. Após, conclusos.",
    "Prazo de 5 dias para o autor e de 15 dias para o réu.",
  ]) assert.deepEqual(sinais(texto), ["mais_de_um_prazo"], texto);
  // Um prazo só no texto: "em seguida" não vira dúvida
  assert.deepEqual(sinais("Manifeste-se em 15 dias. Em seguida, voltem conclusos."), []);
  assert.deepEqual(sinais("Decorrido o prazo de 15 dias, certifique-se."), []);

  // Cenário real, com o motor: 15 dias e depois 10, disponibilizada em 02/03/2026, capturada em 01/04/2026.
  // O prazo das provas (15 + 10 dias úteis) vence em 08/04: está vivo. Pela regra do maior prazo seria arquivada.
  const texto = "Manifeste-se o autor em réplica no prazo de 15 dias. Em seguida, independentemente de nova intimação, especifiquem as partes as provas em 10 dias.";
  const feriados = [{ day: "2026-04-03", name: "Sexta-feira da Paixão", scope: "NACIONAL" }, { day: "2026-04-21", name: "Tiradentes", scope: "NACIONAL" }];
  const citados = diasCitados(texto);
  for (const lido of [15, 10]) {
    const calc = calcularPrazo({ dataDisponibilizacao: "2026-03-02", dias: lido, contagem: "uteis", emDobro: false, holidays: feriados });
    const uteis = diasUteisAte(calc.dataFim, "2026-04-01", new Set(feriados.map((f) => f.day)));
    const entrada = {
      hoje: "2026-04-01", capturadaEm: "2026-04-01", primeiraCaptura: true, dataInicio: calc.dataInicio, dataFim: calc.dataFim,
      uteisDesdeVencimento: uteis, prazoDias: lido, dobroAplicado: false, maiorPrazoCitado: Math.max(...citados),
    };
    assert.equal(triarPublicacao({ ...entrada, duvidas: ["mais_de_um_prazo"] }).arquivar, true, "só pelo maior prazo, arquivaria");
    assert.deepEqual(triarPublicacao({ ...entrada, duvidas: sinais(texto) }), NAO, `lido ${lido}`);
  }
});

test("triagem: dúvidas que continuam impedindo SEMPRE, por mais antigo que seja o vencimento", () => {
  // Início do prazo que pode depender de outro ato: "ainda não começou a contar" (regra 2 do dono)
  for (const d of ["citacao", "intimacao_pessoal", "inicio_depende_de_ato"] as const) {
    assert.deepEqual(comDuvida([d], 500), { arquivar: false, motivo: "ainda_nao_comecou" }, d);
    assert.equal(folgaExigida({ duvidas: [d], prazoDias: 15 }), null, d);
  }
  for (const d of ["prazo_suspenso", "audiencia_futura", "data_futura", "prazos_sucessivos"] as const) {
    assert.deepEqual(comDuvida([d], 500), NAO, d);
    assert.equal(folgaExigida({ duvidas: [d], prazoDias: 15 }), null, d);
  }
  // Dúvida que a triagem não conhece: impede
  assert.deepEqual(comDuvida(["outra_coisa" as DuvidaTriagem], 500), NAO);
});

test("triagem: com dúvida e sem dados confiáveis (dias do prazo, dias úteis desde o vencimento), não arquiva", () => {
  for (const d of ["confianca", "aviso_calculo", "reu_preso", "dobro"] as const) {
    // Sem os dias úteis desde o vencimento (não informado, nulo ou inválido)
    for (const u of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY]) assert.deepEqual(comDuvida([d], u), NAO, `${d} uteis=${String(u)}`);
    // Sem o número de dias do prazo
    for (const prazoDias of [undefined, null, 0, -5, Number.NaN]) assert.deepEqual(comDuvida([d], 500, { prazoDias }), NAO, `${d} prazo=${String(prazoDias)}`);
  }
  assert.equal(folgaExigida({ duvidas: ["confianca"] }), null);
  // Réu preso sem as datas da contagem (não dá para saber se encostou no recesso): não arquiva
  assert.equal(folgaExigida({ duvidas: ["reu_preso"], prazoDias: 15 }), null);
  assert.deepEqual(comDuvida(["reu_preso"], 500, { dataInicio: null }), NAO);
  assert.deepEqual(comDuvida(["reu_preso"], 500, { dataInicio: "data" }), NAO);
  assert.equal(folgaExigida({ duvidas: [] }), FOLGA_VENCIDO_UTEIS);
  // O resto da regra não muda com dúvida tolerável: captura diária, prazo em aberto, vence no dia, ainda não começou
  assert.deepEqual(comDuvida(["confianca"], 500, { primeiraCaptura: false }), { arquivar: false, motivo: "nao_e_primeira_captura" });
  assert.deepEqual(comDuvida(["confianca"], 500, { dataFim: HOJE }), { arquivar: false, motivo: "em_aberto" });
  assert.deepEqual(comDuvida(["confianca"], 500, { dataFim: "2026-12-20" }), { arquivar: false, motivo: "em_aberto" });
  assert.deepEqual(comDuvida(["confianca"], 500, { dataInicio: "2026-12-09" }), { arquivar: false, motivo: "ainda_nao_comecou" });
  // Em aberto quando ENTROU (capturada em 12/11, fatal 13/11): não arquiva mesmo lida semanas depois
  assert.deepEqual(comDuvida(["confianca"], 500, { capturadaEm: "2026-11-12" }), { arquivar: false, motivo: "em_aberto" });
  assert.deepEqual(comDuvida(["confianca"], 500, { capturadaEm: null }), NAO);
});

test("triagem gravada: as dúvidas toleradas ficam em ai_json.triagem e o cartão explica; sem dúvida, nada muda", () => {
  const semDuvida = montarTriagem({ dataFim: "2026-11-13", prazoDias: 5, contagem: "uteis", em: "2026-12-07T12:00:00Z", duvidasToleradas: [], folgaExigida: 3, uteisDesdeVencimento: 16 });
  assert.equal("duvidas_toleradas" in semDuvida, false);
  assert.equal("folga_uteis" in semDuvida, false);
  assert.equal(textoDuvidasToleradas(semDuvida), null);
  const t = montarTriagem({ dataFim: "2026-11-13", prazoDias: 5, contagem: "uteis", em: "2026-12-07T12:00:00Z", duvidasToleradas: ["dobro", "mais_de_um_prazo"], folgaExigida: 30, uteisDesdeVencimento: 31 });
  assert.deepEqual(t.duvidas_toleradas, ["dobro", "mais_de_um_prazo"]);
  assert.equal(t.folga_uteis, 30);
  assert.equal(t.uteis_vencido, 31);
  assert.deepEqual(lerTriagem({ origem: "ia", triagem: t }), t);
  assert.equal(textoDuvidasToleradas(t), "Havia dúvida na conta: o prazo em dobro era incerto; e o texto cita mais de um prazo em dias. Mesmo assim, contado em dobro e pelo maior prazo citado, o prazo já estaria vencido há mais de 5 dias úteis quando a publicação entrou. Confira se quiser ter certeza.");
  assert.equal(textoDuvidasToleradas({ duvidas_toleradas: ["confianca"] }), "Havia dúvida na conta: a leitura do prazo não pôde ser conferida com segurança no texto. Mesmo assim o prazo já estaria vencido há mais de 5 dias úteis quando a publicação entrou. Confira se quiser ter certeza.");
  // Lixo gravado em ai_json não vira dúvida nem quebra a leitura
  assert.equal("duvidas_toleradas" in lerTriagem({ triagem: { motivo: "prazo_vencido", data_fim: "2026-11-13", duvidas_toleradas: ["citacao", 3, null] } })!, false);
  assert.ok(!textoDuvidasToleradas(t)!.includes("\u2014"));
});

test("dúvidas do vencimento: leitura limpa não tem nenhuma; cada sinal é reconhecido", () => {
  const limpa = {
    ref: HOJE, confianca: "alta" as const, texto: "Intime-se a parte autora para se manifestar sobre os documentos no prazo de 5 (cinco) dias.",
    tipoComunicacao: "Intimação", categoriaFina: "despacho", ato: "Intimação para manifestação", prazoAto: "manifestacao_documentos",
    dobroLido: false, dobroMotivo: "comum", dobroAplicado: false, avisoDobro: null, reuPreso: false, avisoBloqueante: false,
    audiencia: null, datasCitadas: ["2026-11-03"], datasDoTexto: [], diasNoTexto: [5],
  };
  assert.deepEqual(duvidasDoVencimento(limpa), []);
  const d = (extra: Partial<Parameters<typeof duvidasDoVencimento>[0]>) => duvidasDoVencimento({ ...limpa, ...extra });
  // Confiança: só "alta" passa
  assert.deepEqual(d({ confianca: "baixa" }), ["confianca"]);
  assert.deepEqual(d({ confianca: null }), ["confianca"]);
  // Citação: prazo corre da juntada do AR/mandado ou da audiência, não da publicação
  assert.deepEqual(d({ tipoComunicacao: "Citação" }), ["citacao"]);
  assert.deepEqual(d({ categoriaFina: "citacao" }), ["citacao"]);
  assert.deepEqual(d({ ato: "Citação para contestar" }), ["citacao"]);
  assert.deepEqual(d({ prazoAto: "contestacao" }), ["citacao"]);
  // Intimação pessoal (Fazenda, MP, Defensoria; CPC 180, 183, 186)
  assert.deepEqual(d({ dobroMotivo: "fazenda", dobroLido: true, dobroAplicado: true }), ["intimacao_pessoal"]);
  assert.ok(d({ texto: "Intime-se pessoalmente o devedor para pagar em 15 dias." }).includes("intimacao_pessoal"));
  assert.ok(d({ texto: "Prazo de 15 dias, observada a intimação pessoal (art. 183, §1º, do CPC)." }).includes("intimacao_pessoal"));
  // Início ligado a outro ato
  for (const texto of [
    "Manifestem-se as partes em 15 dias a contar da juntada do laudo pericial.",
    "Prazo de 15 (quinze) dias, contados da ciência no portal eletrônico.",
    "O prazo para contestar fluirá a partir da audiência de conciliação.",
    "Após a juntada, diga a parte contrária em 5 dias.",
    "Prazo de 15 dias após o trânsito em julgado.",
    "Vista dos autos ao réu por 5 dias.",
  ]) assert.ok(d({ texto }).includes("inicio_depende_de_ato"), texto);
  // O trecho do prazo e a providência também são lidos
  assert.ok(d({ trechoPrazo: "em 15 dias a contar da leitura da intimação" }).includes("inicio_depende_de_ato"));
  // Prazo suspenso, sobrestado ou interrompido
  assert.ok(d({ texto: "Ficam suspensos os prazos processuais até a regularização." }).includes("prazo_suspenso"));
  // Dobro afastado ou incerto, réu preso, aviso do cálculo
  assert.deepEqual(d({ dobroLido: true, dobroMotivo: "litisconsortes", dobroAplicado: false }), ["dobro"]);
  assert.deepEqual(d({ avisoDobro: "Nos Juizados Especiais a Fazenda Pública não tem prazo em dobro." }), ["dobro"]);
  assert.deepEqual(d({ reuPreso: true }), ["reu_preso"]);
  assert.deepEqual(d({ avisoBloqueante: true }), ["aviso_calculo"]);
  // Audiência ou outra data ainda por vir (no dia de referência conta); cancelada ou passada, não
  assert.deepEqual(d({ audiencia: { data: "2027-01-20", cancelada: false } }), ["audiencia_futura"]);
  assert.deepEqual(d({ audiencia: { data: HOJE } }), ["audiencia_futura"]);
  assert.deepEqual(d({ audiencia: { data: "2027-01-20", cancelada: true } }), []);
  assert.deepEqual(d({ audiencia: { data: "2026-11-20" } }), []);
  assert.deepEqual(d({ datasCitadas: ["2026-12-15 14:00"] }), ["data_futura"]);
  assert.deepEqual(d({ datasDoTexto: ["2026-12-07"] }), ["data_futura"]);
  // Sem dia de referência não dá para saber se a data passou: dúvida
  assert.deepEqual(d({ ref: null }), ["data_futura"]);
  // Mais de um prazo em dias no texto: a leitura só devolve um
  assert.deepEqual(d({ diasNoTexto: [5, 15] }), ["mais_de_um_prazo"]);
  assert.deepEqual(d({ diasNoTexto: [5, 5] }), []);
});

// ---------- Ligação na captura e na fila da IA ----------

// "@/lib/djen" de verdade, só com fetchDjenPage trocado (o teste de syncDjen devolve as páginas que quiser)
const DJEN = pathToFileURL(path.join(process.cwd(), "src", "lib", "djen.ts")).href;
apelidos({
  "@/lib/djen": `export * from ${JSON.stringify(DJEN)};\n${falso(["fetchDjenPage"])}`,
  "@/lib/email": falso(["enviarEmail"]),
  "@/lib/supabase/server": falso(["createAdminClient"]),
  "@/lib/ai-publicacao": falso(["analisarPublicacao"]),
  "@/lib/push": falso(["sendPush"]),
  "@/lib/datajud": falso(["buscarProcessoDatajud", "datajudDisponivel", "normalizarAndamentos", "resumoDatajud"]),
});
const { gravarItens, processAiQueue, avisarCargaInicial, syncDjen } = await import("../src/lib/sync.ts");
type DjenItem = Parameters<typeof gravarItens>[3][number];

const push: unknown[][] = [];

/**
 * O banco falso não tem .or(), .range(), filtro por caminho JSON ("col->chave", "col->>chave") nem apelido no select
 * ("triagem:ai_json->triagem"). Este invólucro acrescenta só o que a captura, a fila da IA, o aviso da carga e o
 * resumo por e-mail usam.
 */
function comExtras(sb: ReturnType<typeof supabaseFalso>["sb"]) {
  const bruto = (r: Linha, c: string) => {
    const [col, chave] = c.split(/->>?/);
    const o = r[col];
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>)[chave] : undefined;
  };
  // "->>" devolve texto; "->" devolve o valor JSON. Chave ausente (ou coluna que não é objeto) = null.
  const caminho = (r: Linha, c: string) => {
    const v = bruto(r, c);
    return v === undefined || v === null ? null : c.includes("->>") ? String(v) : v;
  };
  return {
    rpc: sb.rpc,
    from: (t: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q = sb.from(t) as any;
      const eq = q.eq.bind(q), is = q.is.bind(q), select = q.select.bind(q), then = q.then.bind(q);
      let apelidosSelect: [string, string][] = [];
      q.select = (cols?: string, o?: unknown) => {
        apelidosSelect = String(cols ?? "").split(",").map((c) => c.trim()).filter((c) => /^\w+:\w+->/.test(c))
          .map((c) => [c.slice(0, c.indexOf(":")), c.slice(c.indexOf(":") + 1)] as [string, string]);
        return select(cols, o);
      };
      q.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => then((res: { data: unknown }) => {
        if (apelidosSelect.length && Array.isArray(res.data)) {
          res.data = (res.data as Linha[]).map((r) => ({ ...r, ...Object.fromEntries(apelidosSelect.map(([a, c]) => [a, caminho(r, c)])) }));
        }
        return ok(res);
      }, falha);
      q.eq = (c: string, v: unknown) => (c.includes("->") ? q.f(`${c}=${String(v)}`, (r: Linha) => caminho(r, c) === String(v)) : eq(c, v));
      q.is = (c: string, v: unknown) => (c.includes("->") ? q.f(`${c} is ${String(v)}`, (r: Linha) => caminho(r, c) === v) : is(c, v));
      q.range = () => q;
      q.or = (expr: string) => {
        // Fila de leitura (avisarCargaInicial): esperando, lendo ou com erro e tentativa sobrando
        if (expr.startsWith("ai_status.in.(pending,processing)")) {
          return q.f(expr, (r: Linha) => r.ai_status === "pending" || r.ai_status === "processing" || (r.ai_status === "error" && Number(r.ai_attempts ?? 0) < 3));
        }
        // synced_until.is.null,synced_until.lt.X (syncDjen: avança o marco só de quem estava atrás)
        const m = /^synced_until\.is\.null,synced_until\.lt\.(\d{4}-\d{2}-\d{2})$/.exec(expr);
        if (m) return q.f(expr, (r: Linha) => r.synced_until == null || String(r.synced_until) < m[1]);
        // Presas em "processing" (retomarPresas): nenhuma nestes testes
        return q.f(expr, () => false);
      };
      return q;
    },
  };
}

const OFF = "off-1";
const item = (id: number, extra: Partial<DjenItem> = {}): DjenItem => ({
  id, hash: `hash${id}`, data_disponibilizacao: "2026-12-01", siglaTribunal: "TJSP", tipoComunicacao: "Intimação",
  texto: "<p>Intimação</p>", numero_processo: "00012347120248260100", nomeOrgao: "1ª Vara Cível",
  destinatarios: [{ nome: "Maria Autora", polo: "A" }], destinatarioadvogados: [], ...extra,
} as DjenItem);

test("gravarItens: só a primeira captura marca a publicação (ai_json.carga_inicial); a captura diária não", async () => {
  const { sb, db } = supabaseFalso({ publications: [], publication_oabs: [], processes: [], process_parties: [], office_members: [], notifications: [], deadlines: [], events: [], tasks: [] });
  await gravarItens(sb as never, OFF, "oab-1", [item(1)], undefined, { cargaInicial: true });
  await gravarItens(sb as never, OFF, "oab-1", [item(2)]);
  await gravarItens(sb as never, OFF, "oab-1", [item(3)], undefined, { cargaInicial: false });
  const por = (h: string) => db.publications.find((p) => p.hash === h)!;
  assert.equal(ehCargaInicial(por("hash1").ai_json), true);
  assert.equal(ehCargaInicial(por("hash2").ai_json), false);
  assert.equal(ehCargaInicial(por("hash3").ai_json), false);
  // A mesma comunicação vista de novo na captura diária não perde nem ganha a marca
  await gravarItens(sb as never, OFF, "oab-1", [item(1), item(2)], undefined, { cargaInicial: false });
  await gravarItens(sb as never, OFF, "oab-1", [item(2)], undefined, { cargaInicial: true });
  assert.equal(ehCargaInicial(por("hash1").ai_json), true);
  assert.equal(ehCargaInicial(por("hash2").ai_json), false);
});

/** Leitura falsa da IA, escolhida pelo texto da publicação ("prazo N" = N dias; sem isso, só ciência). */
const leitura = (texto: string) => {
  const dias = Number(/prazo (\d+)/.exec(texto)?.[1] ?? 0) || null;
  const dobro = /litisconsortes/.test(texto);
  return {
    titulo: "Intimação para manifestação", resumo: "Resumo.", pontos_chave: [], ato: "Intimação", categoria: dias ? "prazo" : "so_ciencia",
    exige_providencia: !!dias, providencia: dias ? "Manifestar nos autos" : "Tomar ciência", prazo_dias: dias, prazo_origem: dias ? "texto" : null,
    contagem: dias ? "uteis" : null, em_dobro: dobro, dobro_motivo: dobro ? "litisconsortes" : "comum", fundamento: null, trecho_prazo: null, citacoes: [],
    urgencia: "media", area: "civel", partes: [], valores: [], datas_citadas: [], prazo_confianca: dias ? "alta" : undefined,
  };
};

// "Hoje" dos testes da fila: segunda, 07/12/2026, 12h de Brasília
const AGORA = new Date("2026-12-07T15:00:00Z");
const pub = (id: string, disp: string, texto: string, inicial: boolean, extra: Linha = {}): Linha => ({
  id, office_id: OFF, texto, tribunal: "TJSP", tipo_comunicacao: "Intimação", tipo_documento: "Despacho", classe: "Procedimento Comum Cível",
  orgao: "1ª Vara Cível", data_disponibilizacao: disp, process_id: null, numero_processo: null, numero_processo_mask: null,
  ai_attempts: 0, ai_status: "pending", ativo: true, status: "nova", read_at: null, read_by: null, destinatarios: [],
  created_at: "2026-12-07T12:00:00Z", ai_json: inicial ? aiJsonDaCargaInicial() : null, ...extra,
});
// Um feriado nacional cadastrado por ano: sem isso o motor gera os feriados por regra e avisa ("confira"), o que
// impede o agendamento automático e, na triagem, exige folga maior para arquivar.
const FERIADOS = [2024, 2025, 2026, 2027, 2028, 2029, 2030].map((y) => ({ day: `${y}-01-01`, name: "Confraternização Universal", scope: "NACIONAL" }));
const tabelasVazias = () => ({ deadlines: [], events: [], activity_log: [], notifications: [], oabs: [], office_roles: [], member_permissions: [] });

test("fila da IA: na primeira captura, só o prazo vencido sem dúvida (ou vencido mesmo na pior hipótese) vai para Lidas; o resto segue o fluxo", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  push.length = 0;

  // Disponibilizada em 09/11 com 3 dias úteis: publicação 10/11, início 11/11, fatal sexta 13/11 (vencida há semanas)
  const VENCIDA = "2026-11-09";
  const { sb, db } = supabaseFalso({
    publications: [
      pub("A", VENCIDA, "prazo 3", true),                 // 1ª captura, vencida sem dúvida → Lidas
      pub("B", "2026-11-30", "prazo 15", true),           // 1ª captura, 15 dias úteis: o recesso leva a fatal para janeiro → fluxo normal
      pub("C", VENCIDA, "prazo 3", false),                // captura diária com prazo já vencido: aparece e fica a confirmar
      pub("D", VENCIDA, "ciencia", true),                 // 1ª captura sem prazo: fluxo de sempre
      pub("E", "2026-12-04", "prazo 5", true),            // 1ª captura, disponibilizada sexta: a contagem só começa amanhã → fluxo normal
      // Dúvida sobre o INÍCIO do prazo (regra 2 do dono): a conta diz "vencido", mas o prazo pode nem ter começado
      pub("F", VENCIDA, "prazo 15", true, { tipo_comunicacao: "Citação" }),
      pub("G", VENCIDA, "Intimação pessoal da Fazenda Pública. prazo 3", true),
      pub("M", VENCIDA, "prazo 3 a contar da juntada do laudo pericial", true),
      // Outra data viva ou outro prazo no mesmo texto
      pub("H", VENCIDA, "prazo 3. Audiência de instrução designada para 20/01/2027, às 14h.", true),
      pub("I", VENCIDA, "prazo 3. Depois, contrarrazões em 15 dias e réplica em 5 dias.", true),
      // Estava em aberto quando ENTROU (capturada em 12/11, fatal 13/11); a IA só leu hoje
      pub("J", VENCIDA, "prazo 3", true, { created_at: "2026-11-12T12:00:00Z" }),
      // Vencida há pouco: disponibilizada sexta 27/11, fatal quinta 03/12 (2 dias úteis até hoje)
      pub("K", "2026-11-27", "prazo 3", true),
      // Dobro lido e afastado pela regra (litisconsortes em autos eletrônicos), prazo de 3 vencido há 16 dias úteis:
      // mesmo em dobro (mais 3) estaria vencido com folga (3 + 5 = 8) → Lidas, com a dúvida anotada
      pub("L", VENCIDA, "prazo 3 litisconsortes com procuradores diferentes", true),
      // Mesmo dobro afastado com prazo de 15: disponibilizada em 26/10, fatal 17/11 (14 dias úteis até hoje).
      // Em dobro (mais 15) ainda poderia estar vivo: folga 15 + 5 = 20 → fluxo normal
      pub("N", "2026-10-26", "prazo 15 litisconsortes com procuradores diferentes", true),
    ],
    // Modo automático: o que estiver em aberto e sem dúvida é agendado sozinho
    offices: [{ id: OFF, onboarding: { etapa: "concluido" }, meta_dias: 2, settings: { prazos_publicacao: { modo: "automatico" } } }],
    office_members: [{ user_id: "u1", office_id: OFF, role: "owner", function_key: null }],
    holidays: FERIADOS, ...tabelasVazias(),
  });
  const cliente = comExtras(sb);
  definirFalsos({
    createAdminClient: (() => cliente) as never,
    sendPush: (async (...a: unknown[]) => { push.push(a); }) as never,
    analisarPublicacao: (async (p: { texto: string }) => leitura(p.texto)) as never,
  });

  const r = await processAiQueue(25, { budgetMs: 60_000 });
  assert.equal(r.processed, 14);
  const P = (id: string) => db.publications.find((p) => p.id === id)!;
  const prazosDe = (id: string) => db.deadlines.filter((d) => d.publication_id === id);
  const eventosDe = (id: string) => db.events.filter((e) => prazosDe(id).some((d) => d.id === e.deadline_id));

  // A: arquivada como lida pelo sistema, com a data fatal e o dia da captura guardados; nada de prazo, agenda ou tarefa
  assert.equal(P("A").status, "lida");
  assert.ok(P("A").read_at);
  assert.equal(P("A").read_by, null);
  assert.equal(P("A").ai_status, "done");
  assert.equal(lerTriagem(P("A").ai_json)?.data_fim, "2026-11-13");
  assert.equal(lerTriagem(P("A").ai_json)?.prazo_dias, 3);
  assert.equal(lerTriagem(P("A").ai_json)?.capturada_em, "2026-12-07");
  assert.equal(ehCargaInicial(P("A").ai_json), true, "a leitura preserva a marca da carga");
  assert.equal(prazosDe("A").length, 0);
  assert.ok(db.events.every((e) => db.deadlines.some((d) => d.id === e.deadline_id)), "nenhum evento solto");
  assert.equal("duvidas_toleradas" in lerTriagem(P("A").ai_json)!, false, "A não tinha dúvida");
  // L: dobro afastado, mas vencido mesmo contando em dobro → Lidas, com a dúvida tolerada gravada para a tela explicar
  assert.equal(P("L").status, "lida");
  assert.equal(P("L").read_by, null);
  assert.equal(prazosDe("L").length, 0);
  assert.deepEqual(lerTriagem(P("L").ai_json)?.duvidas_toleradas, ["dobro"]);
  assert.equal(lerTriagem(P("L").ai_json)?.folga_uteis, 8);
  assert.equal(lerTriagem(P("L").ai_json)?.uteis_vencido, 16);
  // Só A e L foram arquivadas pela triagem
  assert.deepEqual(db.publications.filter((p) => lerTriagem(p.ai_json)).map((p) => p.id), ["A", "L"]);
  assert.deepEqual(db.publications.filter((p) => p.status !== "nova").map((p) => p.id), ["A", "L"]);

  // B: em aberto depois do recesso → agendado sozinho (modo automático)
  assert.equal(prazosDe("B").length, 1);
  assert.equal(prazosDe("B")[0].status, "confirmado");
  assert.equal(prazosDe("B")[0].auto_agendado, true);
  assert.ok(String(prazosDe("B")[0].data_fim) > "2027-01-20");
  assert.equal(eventosDe("B")[0].provisional, false);

  // C: captura diária, prazo vencido → continua aparecendo, como sugerido (o automático não agenda vencido)
  assert.equal(prazosDe("C").length, 1);
  assert.equal(prazosDe("C")[0].status, "sugerido");
  assert.equal(prazosDe("C")[0].data_fim, "2026-11-13");
  assert.equal(eventosDe("C")[0].provisional, true);

  // D: sem prazo → para ler, sem prazo
  assert.equal(prazosDe("D").length, 0);

  // E: a contagem começa depois de hoje (publicação recente) → fluxo normal, agendado no automático
  assert.equal(prazosDe("E").length, 1);
  assert.ok(String(prazosDe("E")[0].data_inicio) > "2026-12-07");
  assert.equal(prazosDe("E")[0].status, "confirmado");

  // F, G, M (início depende de outro ato), H (audiência futura), I (mais de um prazo: 3 usado, 15 citado, folga
  // 12 + 5 = 17 e só passaram 16 dias úteis), J (em aberto quando entrou), K (vencida há pouco) e N (dobro afastado,
  // ainda vivo se contado em dobro): a conta dá vencido, mas há dúvida → aparecem como prazo a confirmar,
  // exatamente como na captura diária
  assert.equal(prazosDe("N")[0]?.data_fim, "2026-11-17");
  for (const id of ["F", "G", "M", "H", "I", "J", "K", "N"]) {
    assert.equal(P(id).status, "nova", `${id} continua em Para ler`);
    assert.equal(lerTriagem(P(id).ai_json), null, `${id} não foi arquivada`);
    assert.equal(prazosDe(id).length, 1, `${id} tem prazo`);
    assert.equal(prazosDe(id)[0].status, "sugerido", `${id} fica a confirmar (vencido nunca é agendado sozinho)`);
    assert.ok(String(prazosDe(id)[0].data_fim) < "2026-12-07", `${id}: a conta dá vencido`);
    assert.equal(eventosDe(id)[0].provisional, true);
  }

  // Sem push nem e-mail; um único aviso no sino com o resumo da primeira busca (todas menos C são da carga)
  assert.equal(push.length, 0);
  assert.equal(db.notifications.length, 1);
  assert.equal(db.notifications[0].title, "Primeira busca concluída: encontramos 13 publicações dos últimos 30 dias");
  assert.equal(db.notifications[0].body, "2 têm prazo em aberto para você conferir. 2 já estavam com o prazo vencido quando você entrou e foram direto para Lidas, sem alerta. As outras 9 estão na caixa para você ler quando puder.");
  assert.equal(db.notifications[0].user_id, "u1");
  // A trava fica no escritório, sem apagar o resto de onboarding; nenhuma publicação é tocada por causa do aviso
  const ob = db.offices[0].onboarding as Record<string, unknown>;
  assert.equal(ob.etapa, "concluido");
  assert.equal(typeof ob[CHAVE_AVISO_CARGA], "string");
  assert.ok(db.publications.every((p) => !JSON.stringify(p.ai_json ?? null).includes("aviso")));
  // Outro leitor que termine junto (ou uma nova rodada) não repete o aviso
  assert.equal(await avisarCargaInicial(cliente as never, OFF), false);
  assert.equal(db.notifications.length, 1);
});

test("fila da IA: quem já mexeu na publicação antes da leitura não tem a situação trocada pela triagem", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  const { sb, db } = supabaseFalso({
    publications: [{ ...pub("X", "2026-11-09", "prazo 3", true), status: "descartada" }],
    offices: [{ id: OFF, onboarding: {}, meta_dias: 2, settings: {} }],
    office_members: [], holidays: FERIADOS, ...tabelasVazias(),
  });
  const cliente = comExtras(sb);
  definirFalsos({ createAdminClient: (() => cliente) as never, analisarPublicacao: (async (p: { texto: string }) => leitura(p.texto)) as never });
  await processAiQueue(25, { budgetMs: 60_000 });
  assert.equal(db.publications[0].status, "descartada");
  assert.equal(db.publications[0].read_at, null);
  assert.equal(db.deadlines.length, 0, "prazo vencido da primeira captura não é sugerido");
  assert.equal(lerTriagem(db.publications[0].ai_json)?.data_fim, "2026-11-13");
});

test("fila da IA: sem dia de captura confiável ou com feriados calculados por regra e vencimento recente, nada é arquivado", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  for (const caso of [
    { nome: "created_at ausente", pubs: [pub("S", "2026-11-09", "prazo 3", true, { created_at: null })], holidays: FERIADOS },
    { nome: "created_at inválido", pubs: [pub("S", "2026-11-09", "prazo 3", true, { created_at: "ontem" })], holidays: FERIADOS },
    // Sem feriado cadastrado no ano, o motor calcula por regra (Consciência Negra, 20/11, cai na conta) e avisa
    // "confira": a data fatal não é inequívoca. Disponibilizada em 19/11 com 5 dias: fatal 30/11, 5 dias úteis até
    // hoje. Sem a dúvida arquivaria (folga 3); com ela, só com MAIS de 5
    { nome: "feriados por regra", pubs: [pub("S", "2026-11-19", "prazo 5", true)], holidays: [] },
  ]) {
    const { sb, db } = supabaseFalso({
      publications: caso.pubs, offices: [{ id: OFF, onboarding: {}, meta_dias: 2, settings: {} }],
      office_members: [], holidays: caso.holidays, ...tabelasVazias(),
    });
    const cliente = comExtras(sb);
    definirFalsos({ createAdminClient: (() => cliente) as never, analisarPublicacao: (async (p: { texto: string }) => leitura(p.texto)) as never });
    await processAiQueue(25, { budgetMs: 60_000 });
    assert.equal(db.publications[0].status, "nova", caso.nome);
    assert.equal(lerTriagem(db.publications[0].ai_json), null, caso.nome);
    assert.equal(db.deadlines.length, 1, caso.nome);
    assert.equal(db.deadlines[0].status, "sugerido", caso.nome);
  }
});

test("fila da IA: com feriados por regra, os dias úteis desde o vencimento usam os mesmos feriados da conta (limite de 5 e 6)", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  // Sem feriado cadastrado. Disponibilizada sexta 30/10 com 8 dias: Finados (02/11, por regra) entra na conta e gera o
  // aviso; publicação 03/11, fatal sexta 13/11. Consciência Negra (20/11, por regra) NÃO é dia útil depois do vencimento:
  // capturada em 23/11 são 5 dias úteis (16, 17, 18, 19 e 23), não 6 → não arquiva. Capturada em 24/11 são 6 → arquiva.
  for (const caso of [{ criada: "2026-11-23T15:00:00Z", arquiva: false }, { criada: "2026-11-24T15:00:00Z", arquiva: true }]) {
    const { sb, db } = supabaseFalso({
      publications: [pub("S", "2026-10-30", "prazo 8", true, { created_at: caso.criada })], offices: [{ id: OFF, onboarding: {}, meta_dias: 2, settings: {} }],
      office_members: [], holidays: [], ...tabelasVazias(),
    });
    const cliente = comExtras(sb);
    definirFalsos({ createAdminClient: (() => cliente) as never, analisarPublicacao: (async (p: { texto: string }) => leitura(p.texto)) as never });
    await processAiQueue(25, { budgetMs: 60_000 });
    const tr = lerTriagem(db.publications[0].ai_json);
    if (caso.arquiva) {
      assert.equal(db.publications[0].status, "lida", caso.criada);
      assert.equal(tr?.data_fim, "2026-11-13");
      assert.deepEqual(tr?.duvidas_toleradas, ["aviso_calculo"]);
      assert.equal(tr?.uteis_vencido, 6);
    } else {
      assert.equal(db.publications[0].status, "nova", caso.criada);
      assert.equal(tr, null, caso.criada);
      assert.equal(db.deadlines[0]?.data_fim, "2026-11-13");
      assert.equal(db.deadlines[0]?.status, "sugerido");
    }
  }
});

test("fila da IA: feriados calculados por regra com vencimento antigo (mais de 5 dias úteis) vai para Lidas, com a dúvida anotada", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  // Disponibilizada em 30/10 com 3 dias (Finados cai na conta): fatal no começo de novembro, semanas antes da captura
  const { sb, db } = supabaseFalso({
    publications: [pub("S", "2026-10-30", "prazo 3", true)], offices: [{ id: OFF, onboarding: {}, meta_dias: 2, settings: {} }],
    office_members: [], holidays: [], ...tabelasVazias(),
  });
  const cliente = comExtras(sb);
  definirFalsos({ createAdminClient: (() => cliente) as never, analisarPublicacao: (async (p: { texto: string }) => leitura(p.texto)) as never });
  await processAiQueue(25, { budgetMs: 60_000 });
  assert.equal(db.publications[0].status, "lida");
  assert.equal(db.deadlines.length, 0);
  const tr = lerTriagem(db.publications[0].ai_json);
  assert.deepEqual(tr?.duvidas_toleradas, ["aviso_calculo"]);
  assert.equal(tr?.folga_uteis, 5);
  assert.ok((tr?.uteis_vencido ?? 0) > 5);
});

// ---------- Aviso "primeira busca concluída" ----------

const lida = (id: string, criada: string, extra: Linha = {}): Linha => ({
  id, office_id: OFF, ativo: true, status: "nova", ai_status: "done", ai_attempts: 1, created_at: criada,
  ai_json: { origem: "ia", carga_inicial: true }, ...extra,
});

test("aviso da primeira busca: espera a carga terminar, sai uma vez e não repete os números da carga anterior", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  const triada = { origem: "ia", carga_inicial: true, triagem: montarTriagem({ dataFim: "2026-11-13", em: "2026-12-07T12:00:00Z" }) };
  const { sb, db } = supabaseFalso({
    publications: [
      lida("p1", "2026-12-07T12:00:00Z"), lida("p2", "2026-12-07T12:00:01Z", { status: "lida", ai_json: triada }),
      // Captura diária (sem a marca) não entra na conta
      { ...lida("p0", "2026-12-07T12:00:02Z"), ai_json: { origem: "ia" } },
    ],
    // Carga no MEIO do primeiro trecho: parou por 429 ou ainda está paginando. synced_until continua vazio até o fim.
    oabs: [{ id: "oab-1", office_id: OFF, active: true, first_backfill_done: false, synced_until: null }],
    offices: [{ id: OFF, onboarding: { ai_disabled: false } }],
    office_members: [{ user_id: "u1", office_id: OFF, role: "owner", function_key: null }],
    deadlines: [], notifications: [], office_roles: [], member_permissions: [],
  });
  const cliente = comExtras(sb) as never;
  definirFalsos({ sendPush: (async () => { throw new Error("o resumo da carga não manda push"); }) as never });

  // A fila esvaziou, mas a OAB ainda não concluiu a carga: nada de aviso com número parcial
  assert.equal(await avisarCargaInicial(cliente, OFF), false);
  assert.equal(db.notifications.length, 0);
  // OAB inativa com carga pendente não segura o aviso; a ativa, sim
  db.oabs.push({ id: "oab-x", office_id: OFF, active: false, first_backfill_done: false, synced_until: null });
  assert.equal(await avisarCargaInicial(cliente, OFF), false);

  // Chegam mais publicações e a carga termina; ainda há uma na fila de leitura: espera
  db.publications.push(lida("p3", "2026-12-07T12:05:00Z", { ai_status: "pending", ai_json: aiJsonDaCargaInicial() }));
  db.oabs[0].first_backfill_done = true;
  assert.equal(await avisarCargaInicial(cliente, OFF), false);
  db.publications.find((p) => p.id === "p3")!.ai_status = "done";
  db.publications.find((p) => p.id === "p3")!.ai_json = { origem: "ia", carga_inicial: true };

  // Tudo lido: um aviso, com o total de verdade
  assert.equal(await avisarCargaInicial(cliente, OFF), true);
  assert.equal(db.notifications.length, 1);
  assert.equal(db.notifications[0].title, "Primeira busca concluída: encontramos 3 publicações dos últimos 30 dias");
  assert.match(String(db.notifications[0].body), /Nenhuma tem prazo em aberto\. 1 já estava com o prazo vencido/);
  const marca = (db.offices[0].onboarding as Record<string, unknown>)[CHAVE_AVISO_CARGA];
  assert.equal(marca, AGORA.toISOString());
  assert.equal((db.offices[0].onboarding as Record<string, unknown>).ai_disabled, false, "o resto de onboarding fica como estava");
  // A publicação mais recente não foi regravada (a trava não mexe em ai_json de publicação)
  assert.deepEqual(db.publications.find((p) => p.id === "p3")!.ai_json, { origem: "ia", carga_inicial: true });
  assert.equal(await avisarCargaInicial(cliente, OFF), false);
  assert.equal(db.notifications.length, 1);

  // No dia seguinte o escritório inclui uma segunda OAB: enquanto ela carrega, nada; depois, só as publicações dela
  mock.timers.setTime(new Date("2026-12-08T15:00:00Z").getTime());
  db.oabs.push({ id: "oab-2", office_id: OFF, active: true, first_backfill_done: false, synced_until: null });
  db.publications.push(lida("q1", "2026-12-08T14:00:00Z"), lida("q2", "2026-12-08T14:00:01Z"));
  assert.equal(await avisarCargaInicial(cliente, OFF), false);
  db.oabs.find((o) => o.id === "oab-2")!.first_backfill_done = true;
  assert.equal(await avisarCargaInicial(cliente, OFF), true);
  assert.equal(db.notifications.length, 2);
  assert.equal(db.notifications[1].title, "Primeira busca concluída: encontramos 2 publicações dos últimos 30 dias");
  assert.doesNotMatch(String(db.notifications[1].body), /vencido/, "as vencidas da primeira carga não são contadas de novo");
  assert.equal(await avisarCargaInicial(cliente, OFF), false);
});

test("aviso da primeira busca: de dois leitores que terminam juntos, só um avisa", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  const { sb, db } = supabaseFalso({
    publications: [lida("p1", "2026-12-07T12:00:00Z")],
    oabs: [{ id: "oab-1", office_id: OFF, active: true, first_backfill_done: true }],
    offices: [{ id: OFF, onboarding: null }],
    office_members: [{ user_id: "u1", office_id: OFF, role: "owner", function_key: null }],
    deadlines: [], notifications: [], office_roles: [], member_permissions: [],
  });
  const cliente = comExtras(sb) as never;
  const r = await Promise.all([avisarCargaInicial(cliente, OFF), avisarCargaInicial(cliente, OFF), avisarCargaInicial(cliente, OFF)]);
  assert.equal(r.filter(Boolean).length, 1);
  assert.equal(db.notifications.length, 1);
});

// ---------- syncDjen: o que é "primeira captura" ----------

test("syncDjen: só a OAB que ainda não concluiu a carga inicial grava publicações marcadas; a captura diária avisa e não marca", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: AGORA });
  t.after(() => mock.timers.reset());
  push.length = 0;
  const escritorio = { status: "active", trial_ends_at: null, plan: "solo", extra_oabs: 0 };
  const { sb, db } = supabaseFalso({
    djen_sync_runs: [], site_settings: [],
    oabs: [
      // OAB nova: primeira captura (30 dias)
      { id: "oab-nova", office_id: "off-novo", uf: "SP", number: "111111", active: true, first_backfill_done: false, last_synced_at: null, synced_until: null, created_at: "2026-12-07T11:00:00Z", offices: escritorio },
      // OAB antiga: captura diária
      { id: "oab-antiga", office_id: "off-antigo", uf: "SP", number: "222222", active: true, first_backfill_done: true, last_synced_at: "2026-12-06T12:00:00Z", synced_until: "2026-12-06", created_at: "2026-01-01T11:00:00Z", offices: escritorio },
    ],
    publications: [], publication_oabs: [], processes: [], process_parties: [], deadlines: [], events: [], tasks: [], notifications: [],
    profiles: [], office_roles: [], member_permissions: [],
    office_members: [
      { user_id: "u-novo", office_id: "off-novo", role: "owner", function_key: null },
      { user_id: "u-antigo", office_id: "off-antigo", role: "owner", function_key: null },
    ],
    offices: [{ id: "off-novo", onboarding: {} }, { id: "off-antigo", onboarding: {} }],
  });
  const cliente = comExtras(sb);
  const consultas: { numeroOab: string; dataInicio: string; dataFim: string }[] = [];
  definirFalsos({
    createAdminClient: (() => cliente) as never,
    sendPush: (async (...a: unknown[]) => { push.push(a); }) as never,
    fetchDjenPage: (async (q: { numeroOab: string; dataInicio: string; dataFim: string }) => {
      consultas.push({ numeroOab: q.numeroOab, dataInicio: q.dataInicio, dataFim: q.dataFim });
      const items = q.numeroOab === "111111"
        ? [item(101, { data_disponibilizacao: "2026-11-10" }), item(102, { data_disponibilizacao: "2026-12-04" })]
        : [item(201, { data_disponibilizacao: "2026-12-07" })];
      return { count: items.length, items, rawLength: items.length };
    }) as never,
  });

  const r = await syncDjen("cron", { budgetMs: 60_000 });
  assert.equal((r as { errors: number }).errors, 0);
  // A primeira captura cobre 30 dias; a diária, poucos dias
  assert.equal(consultas.find((c) => c.numeroOab === "111111")?.dataInicio, "2026-11-07");
  assert.ok((consultas.find((c) => c.numeroOab === "222222")?.dataInicio ?? "") >= "2026-12-01");

  const doEscritorio = (o: string) => db.publications.filter((p) => p.office_id === o);
  assert.equal(doEscritorio("off-novo").length, 2);
  assert.ok(doEscritorio("off-novo").every((p) => ehCargaInicial(p.ai_json)), "primeira captura: todas marcadas");
  assert.equal(doEscritorio("off-antigo").length, 1);
  assert.ok(doEscritorio("off-antigo").every((p) => !ehCargaInicial(p.ai_json)), "captura diária: nunca marcada (prazo vencido continua alertando)");
  assert.ok(db.oabs.every((o) => o.first_backfill_done === true));

  // "Nova publicação" (sino + push) só para a captura diária; a carga inicial não alerta nem resume antes da leitura
  assert.deepEqual(db.notifications.map((n) => n.office_id), ["off-antigo"]);
  assert.match(String(db.notifications[0].title), /^Nova publicação/);
  assert.equal(push.length, 1);
  assert.deepEqual(push[0][0], ["u-antigo"]);

  // Na rodada seguinte a OAB nova já é captura diária: o que chegar não nasce marcado
  mock.timers.setTime(new Date("2026-12-08T15:00:00Z").getTime());
  definirFalsos({
    fetchDjenPage: (async (q: { numeroOab: string }) => {
      const items = q.numeroOab === "111111" ? [item(103, { data_disponibilizacao: "2026-12-08" })] : [];
      return { count: items.length, items, rawLength: items.length };
    }) as never,
  });
  await syncDjen("cron", { budgetMs: 60_000 });
  const nova = db.publications.find((p) => p.hash === "hash103")!;
  assert.equal(nova.office_id, "off-novo");
  assert.equal(ehCargaInicial(nova.ai_json), false);
});

// ---------- Resumo da manhã por e-mail ----------

test("resumo por e-mail: a publicação arquivada pela triagem não entra como publicação nova", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-08T11:00:00Z") });
  const antes = { ...process.env };
  Object.assign(process.env, { EMAIL_RESUMO_ATIVO: "1", RESEND_API_KEY: "re_teste", RESUMO_EMAIL_SEGREDO: "segredo-de-teste" });
  t.after(() => { mock.timers.reset(); process.env = antes; });
  const { enviarResumosEmail } = await import("../src/app/api/cron/lembretes/resumo-email.ts");

  const triada = { origem: "ia", carga_inicial: true, triagem: montarTriagem({ dataFim: "2026-11-13", em: "2026-12-07T23:00:00Z" }) };
  const linha = (id: string, extra: Linha): Linha => ({
    id, office_id: OFF, ativo: true, created_at: "2026-12-07T23:00:00Z", numero_processo_mask: null, tribunal: "TJSP",
    ai_title: `Título ${id}`, ai_summary: "Resumo.", tipo_comunicacao: "Intimação", status: "nova", ...extra,
  });
  const { sb, log } = supabaseFalso({
    publications: [
      linha("aberta", { ai_json: { origem: "ia", carga_inicial: true } }),
      linha("sem-leitura", { ai_json: aiJsonDaCargaInicial() }),
      linha("diaria", { ai_json: null }),
      linha("vencida-1", { status: "lida", ai_json: triada }),
      linha("vencida-2", { status: "lida", ai_json: triada }),
    ],
    resumo_email_envios: [], push_subscriptions: [], deadlines: [], office_roles: [], member_permissions: [],
    profiles: [{ id: "u1", email: "ana@example.com", full_name: "Ana" }],
    offices: [{ id: OFF, name: "Escritório" }],
    office_members: [{ office_id: OFF, user_id: "u1", role: "owner", function_key: null }],
  });
  const enviados: { to: string; subject: string; html: string; text: string }[] = [];
  definirFalsos({ enviarEmail: (async (m: { to: string; subject: string; html: string; text: string }) => { enviados.push(m); return { enviado: true }; }) as never });

  const r = await enviarResumosEmail(comExtras(sb) as never, {
    hoje: "2026-12-08", hora: 8, manual: true, now: Date.now(),
    team: new Map([[OFF, { all: new Set(["u1"]), socios: ["u1"] }]]),
    prefs: () => ({ blocked: false, enabled: true, digest: true, raw: { resumo_email: true } }),
    horaResumo: () => 8, deadlines: [], recipientsOf: () => [], events: [], eventRecipients: () => [],
  });
  assert.equal(r.erro, undefined);
  assert.equal(r.emails, 1, JSON.stringify(r));
  const texto = enviados[0].text;
  assert.ok(texto.includes("PUBLICAÇÕES NOVAS (3)"));
  for (const id of ["aberta", "sem-leitura", "diaria"]) assert.ok(texto.includes(`/app/publicacoes/${id}`), `${id} entra no resumo`);
  assert.ok(!texto.includes("/app/publicacoes/vencida"), "as arquivadas pela triagem ficam de fora");
  assert.ok(!enviados[0].html.includes("vencida-1") && !enviados[0].html.includes("vencida-2"));
  // O filtro vai na consulta (as arquivadas não gastam as 60 vagas do e-mail)
  const consultasPubs = log.filter((l) => l.tabela === "publications" && l.op === "select");
  assert.ok(consultasPubs.length > 0 && consultasPubs.every((l) => l.filtros.includes(`${FILTRO_SEM_TRIAGEM} is null`)));
});
