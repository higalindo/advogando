/**
 * Audiência detectada vira compromisso sugerido (item 3.1): leitura pela IA conferida no texto,
 * extração pelo texto, cancelamento, chave sem duplicidade e montagem do compromisso.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const {
  sanearAudienciaIA, extrairAudienciaDoTexto, sugestaoDaPublicacao, chaveSugestao, inicioDoCompromisso, tituloDoCompromisso,
  ehPublicacaoDeAudiencia, horasNoTexto, linkNoTexto, modalidadeNoTexto, normMesmoTamanho, trechoDaData,
  ehRedesignacao, dataDoMovimento, semDataDoMovimento, semDataDoMovimentoNaFrase,
} = await import("../src/lib/audiencia-sugerida.ts");

const TEXTO = "Designo audiência de conciliação para o dia 10/03/2027, às 14h30, a ser realizada por videoconferência " +
  "pelo link https://meet.google.com/abc-defg-hij. Intimem-se as partes.";

test("IA: data no texto fica; hora e link só se estiverem no texto", () => {
  const a = sanearAudienciaIA({ data: "2027-03-10", hora: "14:30", tipo: "Audiência de conciliação", link: "https://meet.google.com/abc-defg-hij" }, TEXTO);
  assert.equal(a?.data, "2027-03-10");
  assert.equal(a?.hora, "14:30");
  assert.equal(a?.link, "https://meet.google.com/abc-defg-hij");
  assert.equal(a?.modalidade, "virtual");
  // Hora e link inventados saem; data fora do texto descarta tudo
  const b = sanearAudienciaIA({ data: "2027-03-10", hora: "09:00", link: "https://zoom.us/j/1" }, TEXTO);
  assert.equal(b?.hora, null);
  assert.equal(b?.link, null);
  assert.equal(sanearAudienciaIA({ data: "2027-04-01", hora: "14:30" }, TEXTO), null);
  assert.equal(sanearAudienciaIA("2027-03-10", TEXTO), null);
  assert.equal(sanearAudienciaIA(null, TEXTO), null);
});

test("Texto: data com hora, tipo, link e modalidade", () => {
  const a = extrairAudienciaDoTexto(TEXTO, "2026-12-01");
  assert.equal(a?.data, "2027-03-10");
  assert.equal(a?.hora, "14:30");
  assert.match(a?.tipo ?? "", /^Audiência de conciliação/);
  assert.equal(a?.link, "https://meet.google.com/abc-defg-hij");
  assert.equal(a?.modalidade, "virtual");
});

test("Texto: redesignação pega a última data com hora", () => {
  const t = "Redesigno a audiência de instrução e julgamento, antes marcada para 05/02/2027, às 10h00, para o dia 20 de abril de 2027, às 15h, na Sala de Audiências 2.";
  const a = extrairAudienciaDoTexto(t, "2026-12-01");
  assert.equal(a?.data, "2027-04-20");
  assert.equal(a?.hora, "15:00");
  assert.equal(a?.modalidade ?? null, null);
  assert.match(a?.local ?? "", /Sala de Audiências 2/i);
});

test("Texto: cancelamento sem nova data não sugere", () => {
  const a = extrairAudienciaDoTexto("Fica cancelada a audiência designada para 10/03/2027 às 14h.", "2026-12-01");
  assert.equal(a?.cancelada, true);
  assert.equal(a?.data, "");
});

test("Texto sem audiência nem sessão: nada", () => {
  assert.equal(extrairAudienciaDoTexto("Intime-se para pagar em 15 dias, até 10/03/2027.", "2026-12-01"), null);
});

test("Sessão de julgamento (pauta)", () => {
  const a = extrairAudienciaDoTexto("Processo incluído na pauta de julgamento da sessão virtual que se inicia em 15/03/2027 às 00h00.", "2026-12-01");
  assert.equal(a?.data, "2027-03-15");
  assert.equal(a?.tipo, "Sessão de julgamento");
});

test("sugestaoDaPublicacao: prefere a IA; cai no texto só em publicação de audiência/pauta; ignora passado e cancelada", () => {
  const base = { id: "pub-1", texto: TEXTO, data_disponibilizacao: "2026-12-01", destinatarios: [{ nome: "MARIA DA SILVA" }] };
  const porIA = sugestaoDaPublicacao({ ...base, ai_json: { audiencia: { data: "2027-03-10", hora: "14:30", tipo: "Audiência de conciliação" } } }, "2026-12-06");
  assert.equal(porIA?.origem, "ia");
  assert.equal(porIA?.chave, "pub-1:2027-03-10T14:30");
  assert.deepEqual(porIA?.partes, ["Maria da Silva"]);
  assert.match(porIA?.trecho ?? "", /10\/03\/2027/);

  const porTexto = sugestaoDaPublicacao({ ...base, categoria: "audiencia" }, "2026-12-06");
  assert.equal(porTexto?.origem, "texto");
  assert.equal(porTexto?.data, "2027-03-10");

  // Outra categoria e sem leitura da IA: não arrisca
  assert.equal(sugestaoDaPublicacao({ ...base, categoria: "despacho" }, "2026-12-06"), null);
  // Data já passou
  assert.equal(sugestaoDaPublicacao({ ...base, categoria: "audiencia" }, "2027-03-11"), null);
  // Audiência cancelada
  assert.equal(sugestaoDaPublicacao({ ...base, categoria: "audiencia_cancelada" }, "2026-12-06"), null);
  assert.equal(sugestaoDaPublicacao({ ...base, ai_json: { audiencia: { data: "2027-03-10", cancelada: true } } }, "2026-12-06"), null);
});

test("Chave nunca duplica: mesma publicação + data (+ hora)", () => {
  assert.equal(chaveSugestao("p", "2027-03-10", "14:30"), "p:2027-03-10T14:30");
  assert.equal(chaveSugestao("p", "2027-03-10", null), "p:2027-03-10Tdia");
  assert.notEqual(chaveSugestao("p", "2027-03-10", null), chaveSugestao("q", "2027-03-10", null));
});

test("Compromisso: início em Brasília (meio-dia sem hora) e título com o número", () => {
  assert.equal(inicioDoCompromisso("2027-03-10", "14:30"), "2027-03-10T14:30:00-03:00");
  assert.equal(inicioDoCompromisso("2027-03-10", null), "2027-03-10T12:00:00-03:00");
  assert.equal(tituloDoCompromisso("Audiência de conciliação", "0001234-71.2024.8.26.0100"), "Audiência de conciliação · 0001234-71.2024.8.26.0100");
  assert.equal(tituloDoCompromisso("", null), "Audiência");
});

test("ehPublicacaoDeAudiencia: categoria, pauta ou audiência lida", () => {
  assert.equal(ehPublicacaoDeAudiencia({ id: "1", categoria: "audiencia" }), true);
  assert.equal(ehPublicacaoDeAudiencia({ id: "1", categoria: "pauta" }), true);
  assert.equal(ehPublicacaoDeAudiencia({ id: "1", ai_json: { audiencia: { data: "2027-03-10" } } }), true);
  assert.equal(ehPublicacaoDeAudiencia({ id: "1", categoria: "despacho" }), false);
});

test("Utilitários: horas, link de sala, modalidade e normalização do mesmo tamanho", () => {
  assert.deepEqual(horasNoTexto("às 9h, às 14h30 e às 16:45"), ["09:00", "14:30", "16:45"]);
  assert.equal(linkNoTexto("Acesse https://exemplo.com.br/x ou https://zoom.us/j/123 para a sala."), "https://zoom.us/j/123");
  assert.equal(linkNoTexto("Veja https://www.tjsp.jus.br/consulta"), null);
  assert.equal(modalidadeNoTexto("audiência telepresencial"), "virtual");
  assert.equal(modalidadeNoTexto("comparecer presencialmente ao fórum"), "presencial");
  const s = "Audiência às 14h — Conciliação";
  assert.equal(normMesmoTamanho(s).length, s.length);
  assert.equal(trechoDaData("sem data", "2027-03-10"), null);
});

test("ehRedesignacao: remarcação de audiência substitui a sugestão antiga", () => {
  assert.equal(ehRedesignacao("Redesigno a audiência de conciliação para 20/04/2026, às 14h."), true);
  assert.equal(ehRedesignacao("Fica ADIADA a sessão de julgamento."), true);
  assert.equal(ehRedesignacao("Designo audiência de conciliação para 10/03/2026, às 9h."), false);
  assert.equal(ehRedesignacao("Prazo redesignado para manifestação."), false);
  assert.equal(ehRedesignacao(null), false);
});

// ---------- Projudi: a data entre parênteses no fim é a do movimento, não a da audiência ----------
const PROJ_AIJ = "Intimação referente ao movimento (seq. 132) AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA (27/11/2026). " +
  "Acesse o sistema Projudi do Tribunal de Justiça do Paraná para mais detalhes.";
const PROJ_PAUTA = "Intimação referente ao movimento (seq. 52) INCLUÍDO EM PAUTA PARA SESSÃO VIRTUAL DE 01/02/2027 00:00 " +
  "ATÉ 05/02/2027 23:59 (05/11/2026). Acesse o sistema Projudi do Tribunal de Justiça do Paraná para mais detalhes.";
const PROJ_PRES = "Intimação referente ao movimento (seq. 24) INCLUÍDO EM PAUTA PARA SESSÃO PRESENCIAL/VIDEOCONFERÊNCIA DE " +
  "28/01/2027 13:30 (11/11/2026). Acesse o sistema Projudi do Tribunal de Justiça do Paraná para mais detalhes.";

test("Projudi: acha a data do movimento e a posição dela", () => {
  const m = dataDoMovimento(PROJ_AIJ);
  assert.equal(m?.iso, "2026-11-27");
  assert.equal(PROJ_AIJ.slice(m!.ini, m!.fim), "(27/11/2026)");
  assert.equal(dataDoMovimento(PROJ_PAUTA)?.iso, "2026-11-05");
  assert.equal(dataDoMovimento(TEXTO), null);
  const s = semDataDoMovimento(PROJ_AIJ);
  assert.equal(s.length, PROJ_AIJ.length);
  assert.ok(!s.includes("27/11/2026"));
});

test("Projudi: IA que leu a data do movimento como audiência cai fora", () => {
  assert.equal(sanearAudienciaIA({ data: "2026-11-27", tipo: "Audiência de instrução e julgamento" }, PROJ_AIJ), null);
});

test("Projudi: data da sessão na descrição continua valendo", () => {
  const a = sanearAudienciaIA({ data: "2027-01-28", hora: "13:30", tipo: "Sessão de julgamento" }, PROJ_PRES);
  assert.equal(a?.data, "2027-01-28");
  assert.equal(a?.hora, "13:30");
  // e a data do movimento não serve
  assert.equal(sanearAudienciaIA({ data: "2026-11-11", tipo: "Sessão de julgamento" }, PROJ_PRES), null);
});

test("Projudi: extração pelo texto ignora a data do movimento", () => {
  assert.equal(extrairAudienciaDoTexto(PROJ_AIJ), null);
  const p = extrairAudienciaDoTexto(PROJ_PRES);
  assert.equal(p?.data, "2027-01-28");
  assert.equal(p?.hora, "13:30");
  const s = sugestaoDaPublicacao({ id: "p1", categoria: "audiencia", texto: PROJ_AIJ, data_disponibilizacao: "2026-12-04",
    ai_json: { audiencia: { data: "2026-11-27", tipo: "Audiência de instrução e julgamento" } } }, "2026-11-20");
  assert.equal(s, null);
});

test("Projudi: tira a data do movimento do título e do resumo", () => {
  assert.equal(semDataDoMovimentoNaFrase("Audiência de instrução e julgamento designada para 27/11/2026", "27/11/2026"),
    "Audiência de instrução e julgamento designada");
  assert.equal(semDataDoMovimentoNaFrase("Audiência marcada para o dia 27/11/2026, sem horário.", "27/11/2026"), "Audiência, sem horário.");
  assert.equal(semDataDoMovimentoNaFrase("Audiência de instrução (27/11/2026)", "27/11/2026"), "Audiência de instrução");
  assert.equal(semDataDoMovimentoNaFrase("Prazo até 10/12/2026", "27/11/2026"), "Prazo até 10/12/2026");
  assert.equal(semDataDoMovimentoNaFrase(null, "27/11/2026"), "");
});

// ---------- eproc: "Evento N - data - descrição" é a data do evento ----------
const EPROC = "ATO ORDINATÓRIO Intimação realizada no sistema eproc. O ato refere-se ao seguinte evento: " +
  "Evento 4 - 30/11/2026 - Audiência de conciliação designada";

test("eproc: data do evento não é data da audiência", () => {
  const m = dataDoMovimento(EPROC);
  assert.equal(m?.iso, "2026-11-30");
  assert.equal(m?.sistema, "eproc");
  assert.equal(EPROC.slice(m!.ini, m!.fim), "30/11/2026");
  assert.equal(sanearAudienciaIA({ data: "2026-11-30", tipo: "Audiência de conciliação" }, EPROC), null);
  assert.equal(extrairAudienciaDoTexto(EPROC), null);
  assert.equal(dataDoMovimento(PROJ_AIJ)?.sistema, "Projudi");
});

test("qualquer tribunal: audiência marcada antes da publicação não vale", () => {
  const T2 = "Designo audiência de instrução para o dia 25/11/2026, às 14h. Intimem-se.";
  assert.equal(sanearAudienciaIA({ data: "2026-11-25", hora: "14:00", tipo: "Audiência de instrução" }, T2, "2026-12-01"), null);
  // no mesmo dia ou depois, vale
  assert.equal(sanearAudienciaIA({ data: "2026-11-25", tipo: "Audiência de instrução" }, T2, "2026-11-25")?.data, "2026-11-25");
  assert.equal(sanearAudienciaIA({ data: "2026-11-25", tipo: "Audiência de instrução" }, T2)?.data, "2026-11-25");
  // cancelamento de audiência passada continua sendo lido (para não sugerir nada)
  assert.equal(sanearAudienciaIA({ data: "2026-11-25", tipo: "Audiência", cancelada: true }, T2, "2026-12-01")?.cancelada, true);
});

test("limpeza de frase não corta fim de palavra", () => {
  assert.equal(semDataDoMovimentoNaFrase("Mensagem 27/11/2026 e porém 27/11/2026", "27/11/2026"), "Mensagem e porém");
  assert.equal(semDataDoMovimentoNaFrase("Contagem 27/11/2026; audiência designada em 27/11/2026, para 15/01/2027", "27/11/2026"),
    "Contagem; audiência designada, para 15/01/2027");
});

test("sugestão: leitura da IA com data anterior à publicação não vira sugestão", () => {
  const T3 = "Designo audiência de instrução para o dia 25/11/2026, às 14h. Intimem-se.";
  const s = sugestaoDaPublicacao({ id: "p2", categoria: "audiencia", texto: T3, data_disponibilizacao: "2026-12-01",
    ai_json: { audiencia: { data: "2026-11-25", hora: "14:00", tipo: "Audiência de instrução" } } }, "2026-11-20");
  assert.equal(s, null);
});

test("limpeza de frase tira também o 'de' antes da data", () => {
  assert.equal(semDataDoMovimentoNaFrase("Anotar a audiência de conciliação de 06/11/2026 e preparar o cliente.", "06/11/2026"),
    "Anotar a audiência de conciliação e preparar o cliente.");
});
