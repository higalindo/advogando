/**
 * Intimação colada (item 2.1): data informada (ciência ou Diário) no mesmo motor do DJEN, rótulos da
 * explicação, número do processo, hash de duplicidade e validações.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const {
  calcularPrazoExterno, disponibilizacaoParaMotor, rotularPassosExternos, trocarResumoExterno, validarDataInformada,
  validarNumeroInformado, escolherNumero, normalizarParaHash, limparTextoColado, ehPublicacaoExterna, lerExterna,
  rotuloOrigemExterna, isFonteExterna, isModoData, PREFIXO_HASH, janelaDuplicidade, avisoPossivelDuplicata,
} = await import("../src/lib/intimacao-externa.ts");
const { calcularPrazo } = await import("../src/lib/prazos.ts");

const CNJ_A = "0001234-71.2024.8.26.0100";
const CNJ_B = "0009876-34.2025.4.01.0001";

test("Ciência no portal numa segunda: intimação feita no mesmo dia, contagem a partir de terça", () => {
  const r = calcularPrazoExterno({ modo: "ciencia", dataInformada: "2026-03-02", dias: 15, contagem: "uteis", holidays: [] });
  assert.equal(r.disponibilizacaoMotor, "2026-03-01");
  assert.equal(r.dataPublicacao, "2026-03-02");
  assert.equal(r.dataInicio, "2026-03-03");
  // 15 dias úteis a partir de 03/03 (sem feriados): 23/03
  assert.equal(r.dataFim, "2026-03-23");
  assert.ok(r.steps.some((s) => s.kind === "marco" && s.label === "Ciência da intimação" && s.date === "2026-03-02"));
  assert.ok(!r.steps.some((s) => s.label === "Disponibilização no DJEN"), "o dia anterior (artifício do motor) não aparece");
  assert.ok(r.steps.some((s) => s.label === "Intimação considerada feita"));
  assert.match(r.resumo, /^Ciência em 02\/03\/2026/);
  assert.ok(r.avisos.some((a) => /data que você informou/.test(a)));
});

test("Ciência num sábado: vale o 1º dia útil seguinte (Lei 11.419, art. 5º, §2º)", () => {
  const r = calcularPrazoExterno({ modo: "ciencia", dataInformada: "2026-03-07", dias: 5, contagem: "uteis", holidays: [] });
  assert.equal(r.dataPublicacao, "2026-03-09");
  assert.equal(r.dataInicio, "2026-03-10");
  const feita = r.steps.find((s) => s.label === "Intimação considerada feita");
  assert.match(feita?.detail ?? "", /dia sem expediente/);
  assert.match(r.resumo, /considerada feita em 09\/03\/2026/);
});

test("Publicada no Diário: mesma regra do DJEN (publicação no dia útil seguinte)", () => {
  const ext = calcularPrazoExterno({ modo: "diario", dataInformada: "2026-03-02", dias: 15, contagem: "uteis", holidays: [] });
  const djen = calcularPrazo({ dataDisponibilizacao: "2026-03-02", dias: 15, contagem: "uteis", holidays: [] });
  assert.equal(disponibilizacaoParaMotor("diario", "2026-03-02"), "2026-03-02");
  assert.equal(ext.dataFim, djen.dataFim);
  assert.equal(ext.dataPublicacao, "2026-03-03");
  assert.ok(ext.steps.some((s) => s.label === "Disponibilização no Diário do tribunal"));
});

test("Mesmo motor com feriado: a ciência na véspera do feriado empurra o início", () => {
  const holidays = [{ day: "2026-03-03", name: "Feriado local", scope: "TJSP" }] as never;
  const r = calcularPrazoExterno({ modo: "ciencia", dataInformada: "2026-03-02", dias: 5, contagem: "uteis", holidays });
  assert.equal(r.dataInicio, "2026-03-04");
});

test("rotularPassosExternos é idempotente (o detalhe reaplica depois de \"Ajustar o prazo\")", () => {
  const calc = calcularPrazo({ dataDisponibilizacao: "2026-03-01", dias: 5, contagem: "uteis", holidays: [] });
  const uma = rotularPassosExternos(calc.steps, "ciencia", "2026-03-02");
  const duas = rotularPassosExternos(uma, "ciencia", "2026-03-02");
  assert.deepEqual(duas, uma);
  assert.equal(uma.filter((s) => s.label === "Ciência da intimação").length, 1);
});

test("trocarResumoExterno troca o começo do resumo do DJEN e não mexe no resto", () => {
  const calc = calcularPrazo({ dataDisponibilizacao: "2026-03-01", dias: 5, contagem: "uteis", holidays: [] });
  const t = trocarResumoExterno(calc.resumo, "ciencia", "2026-03-02")!;
  assert.match(t, /^Ciência em 02\/03\/2026 \(segunda\)\./);
  assert.match(t, /Vence em/);
  assert.equal(trocarResumoExterno(t, "ciencia", "2026-03-02"), t);
  assert.equal(trocarResumoExterno(undefined, "diario", "2026-03-02"), undefined);
});

test("validarDataInformada: obrigatória, não futura, não muito antiga", () => {
  const hoje = "2026-12-06";
  assert.match(validarDataInformada("", hoje)!, /Informe a data/);
  assert.match(validarDataInformada("2026-02-30", hoje)!, /inválida/);
  assert.match(validarDataInformada("2026-12-07", hoje)!, /futura/);
  assert.match(validarDataInformada("2024-01-10", hoje)!, /antiga/);
  assert.equal(validarDataInformada("2026-12-06", hoje), null);
  assert.equal(validarDataInformada("2026-11-20", hoje), null);
});

test("Número do processo: o digitado vale; senão o da IA presente no texto; senão o 1º do texto", () => {
  const texto = `Processo ${CNJ_A}. Apenso ao processo ${CNJ_B}. Intime-se.`;
  assert.equal(escolherNumero(texto, CNJ_B, null).mascara, CNJ_B);
  assert.equal(escolherNumero(texto, CNJ_B, null).origem, "informado");
  assert.equal(escolherNumero(texto, "", CNJ_B).origem, "ia");
  assert.equal(escolherNumero(texto, "", null).mascara, CNJ_A);
  assert.deepEqual(escolherNumero(texto, "", null).outros.length, 1);
  assert.equal(escolherNumero(texto, "", null).tribunal, "TJSP");
  // IA "leu" um número que não está no texto: ignorado
  assert.equal(escolherNumero("Sem número aqui.", "", CNJ_A).numero, null);
  // Dígito verificador errado no informado: cai para o texto
  assert.equal(escolherNumero(texto, "0001234-00.2024.8.26.0100", null).origem, "texto");
});

test("validarNumeroInformado: vazio aceito; tamanho e DV conferidos", () => {
  assert.equal(validarNumeroInformado(""), null);
  assert.equal(validarNumeroInformado(CNJ_A), null);
  assert.match(validarNumeroInformado("123")!, /20 dígitos/);
  assert.match(validarNumeroInformado("0001234-00.2024.8.26.0100")!, /inválido/);
});

test("Hash de duplicidade: mesmo texto com espaços, quebras e maiúsculas diferentes dá a mesma forma", () => {
  const a = "INTIMAÇÃO\r\n\r\n\r\nProcesso  0001234-71.2024.8.26.0100   \t\nFica intimada.";
  const b = "intimação\nprocesso 0001234-71.2024.8.26.0100 fica intimada.";
  assert.equal(normalizarParaHash(a), normalizarParaHash(b));
  assert.notEqual(normalizarParaHash(a), normalizarParaHash(`${b} Prazo de 5 dias.`));
});

test("limparTextoColado: tira caracteres de controle e linhas vazias em série", () => {
  const t = limparTextoColado("Linha 1\u0007\r\n\r\n\r\n\r\nLinha   2  \n");
  assert.equal(t, "Linha 1\n\nLinha 2");
});

test("Origem externa: pela coluna ou pelo prefixo do hash; selo com o sistema", () => {
  assert.equal(ehPublicacaoExterna({ origem: "externa", hash: "abc" }), true);
  assert.equal(ehPublicacaoExterna({ hash: `${PREFIXO_HASH}123` }), true);
  assert.equal(ehPublicacaoExterna({ origem: "djen", hash: "abc123" }), false);
  assert.equal(ehPublicacaoExterna(null), false);
  assert.equal(rotuloOrigemExterna("pje"), "Colada pelo usuário · PJe");
  assert.equal(rotuloOrigemExterna(null), "Colada pelo usuário · PJe/eproc/e-SAJ…");
  assert.equal(isFonteExterna("eproc"), true);
  assert.equal(isFonteExterna("djen"), false);
  assert.equal(isModoData("ciencia"), true);
  assert.equal(isModoData("x"), false);
});

test("lerExterna: só aceita o formato gravado pela rota", () => {
  const e = lerExterna({ externa: { fonte: "esaj", modo: "diario", data_informada: "2026-03-02", entrada: "pdf", enviado_por: "u1", enviado_em: "x" } });
  assert.equal(e?.fonte, "esaj");
  assert.equal(e?.entrada, "pdf");
  assert.equal(lerExterna({ externa: { modo: "outro", data_informada: "2026-03-02" } }), null);
  assert.equal(lerExterna({ externa: { modo: "ciencia", data_informada: "02/03/2026" } }), null);
  assert.equal(lerExterna(null), null);
  assert.equal(lerExterna({ externa: { fonte: "xpto", modo: "ciencia", data_informada: "2026-03-02" } })?.fonte, "outro");
});

test("Possível duplicidade com o DJEN: janela de 7 dias e aviso com a data", () => {
  assert.deepEqual(janelaDuplicidade("2026-03-02"), { de: "2026-02-23", ate: "2026-03-09" });
  assert.ok(avisoPossivelDuplicata("djen", "2026-03-02").includes("DJEN em 02/03/2026"));
  assert.ok(avisoPossivelDuplicata("externa", "2026-03-02").includes("já colada por alguém da equipe, com data informada em 02/03/2026"));
});

// ---------- Modo automático na intimação colada (mesma regra do sync: src/lib/prazos-modo.ts) ----------
const { motivoNaoAuto, modoEfetivo } = await import("../src/lib/prazos-modo.ts");

const entradaColada = (extra: Partial<Parameters<typeof motivoNaoAuto>[0]> = {}) => {
  const calc = calcularPrazoExterno({ modo: "ciencia", dataInformada: "2026-03-02", dias: 15, contagem: "uteis", holidays: [] });
  return {
    exigeProvidencia: true, prazoDias: 15, confianca: "alta" as const, dataFim: calc.dataFim, hoje: "2026-03-02",
    ativa: true, duplicata: false, avisoDobro: null, avisos: calc.avisos, processoEncerrado: false, ...extra,
  };
};

test("Colada em modo automático: o aviso fixo da data informada não impede o agendamento", () => {
  assert.equal(motivoNaoAuto(entradaColada()), null);
});

test("Colada em modo automático: duplicata com o DJEN, dobro duvidoso, confiança baixa ou processo encerrado ficam sugeridos", () => {
  assert.equal(motivoNaoAuto(entradaColada({ duplicata: true })), "duplicata");
  assert.equal(motivoNaoAuto(entradaColada({ avisoDobro: "Dobro afastado" })), "dobro");
  assert.equal(motivoNaoAuto(entradaColada({ confianca: "baixa" })), "confianca");
  assert.equal(motivoNaoAuto(entradaColada({ processoEncerrado: true })), "processo_encerrado");
  assert.equal(motivoNaoAuto(entradaColada({ hoje: "2026-12-06" })), "vencido");
});

test("Modo do escritório lido de offices.settings: sem escolha vale confirmar", () => {
  assert.equal(modoEfetivo({ prazos_publicacao: { modo: "automatico" } }), "automatico");
  assert.equal(modoEfetivo({}), "confirmar");
  assert.equal(modoEfetivo(null), "confirmar");
});
