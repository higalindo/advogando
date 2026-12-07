import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lerCondicoes, lerAcoes, lerRegra, validarRegra, regraCasa, textoContemTermo, regrasDaFase, dependeDaLeitura, leituraSemProvidencia,
  planejarAplicacao, descreverCondicoes, descreverAcoes, condicoesVazias, acoesVazias, normalizarTexto,
  type RegraCaixa, type CondicoesRegra, type AcoesRegra, type EstadoPub, type PubParaRegra,
} from "../src/lib/regras-caixa.ts";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MARIA = U(901), JOAO = U(902);

function regra(n: number, c: Partial<CondicoesRegra>, a: Partial<AcoesRegra>, extra: Partial<RegraCaixa> = {}): RegraCaixa {
  return { id: U(n), nome: `Regra ${n}`, posicao: n, ativa: true, condicoes: { ...condicoesVazias(), ...c }, acoes: { ...acoesVazias(), ...a }, ...extra };
}
const estado = (e: Partial<EstadoPub> = {}): EstadoPub => ({ status: "nova", assigned_to: null, assigned_rule_id: null, labels: [], urgent: false, temPrazo: false, leituraSemProvidencia: true, ...e });
const pubTJSP: PubParaRegra = {
  tribunal: "TJSP", orgao: "2ª Vara Cível do Foro de Santos", texto: "Fica a parte intimada da PENHORA realizada.",
  categoria: "decisao", tipo_comunicacao: "Intimação", tipo_documento: "Decisão", ai_ato: null,
  oab_ids: [U(1)], process_id: U(50), client_id: U(70),
};

// ---------- Leitura e limpeza ----------

test("lerCondicoes limpa, deduplica e ignora lixo", () => {
  const c = lerCondicoes({
    tribunais: [" tjsp ", "TJSP", "tj-rj!", 3, ""], termos: ["Penhora", "penhóra", "  bloqueio   judicial "],
    categorias: ["Prazo", "decisão"], oabs: [U(1), "nao-e-uuid", U(1).toUpperCase()], processos: "x",
  });
  assert.deepEqual(c.tribunais, ["TJSP", "TJ-RJ"]);
  assert.deepEqual(c.termos, ["Penhora", "bloqueio judicial"]);
  assert.deepEqual(c.categorias, ["prazo", "decisao"]);
  assert.deepEqual(c.oabs, [U(1)]);
  assert.deepEqual(c.processos, []);
  assert.deepEqual(lerCondicoes(null), condicoesVazias());
});

test("lerAcoes: até 5 etiquetas, responsável só uuid, booleanos estritos", () => {
  const a = lerAcoes({ responsavel: "maria", etiquetas: ["A", "b", "c", "d", "e", "f"], urgente: "sim", sem_providencia: true });
  assert.equal(a.responsavel, null);
  assert.equal(a.etiquetas.length, 5);
  assert.equal(a.urgente, false);
  assert.equal(a.sem_providencia, true);
  assert.equal(lerAcoes({ responsavel: MARIA }).responsavel, MARIA);
});

test("lerRegra a partir da linha do banco", () => {
  const r = lerRegra({ id: U(3), name: "  TJSP  ", position: "2", active: false, conditions: { tribunais: ["tjsp"] }, actions: { urgente: true } });
  assert.ok(r);
  assert.equal(r!.nome, "TJSP");
  assert.equal(r!.posicao, 2);
  assert.equal(r!.ativa, false);
  assert.deepEqual(r!.condicoes.tribunais, ["TJSP"]);
  assert.equal(lerRegra({ id: "x" }), null);
});

// ---------- Validação ----------

test("validarRegra: nome, ação e as travas de 'sem providência'", () => {
  const c = { ...condicoesVazias(), termos: ["pauta"] };
  assert.equal(validarRegra({ nome: "", condicoes: c, acoes: { ...acoesVazias(), urgente: true } })?.campo, "nome");
  assert.equal(validarRegra({ nome: "X", condicoes: c, acoes: acoesVazias() })?.campo, "acoes");
  // sem providência sem condição: valeria para tudo
  assert.equal(validarRegra({ nome: "X", condicoes: condicoesVazias(), acoes: { ...acoesVazias(), sem_providencia: true }, confirmouSemProvidencia: true })?.campo, "condicoes");
  // sem confirmação explícita
  assert.equal(validarRegra({ nome: "X", condicoes: c, acoes: { ...acoesVazias(), sem_providencia: true } })?.campo, "confirmacao");
  // urgente + sem providência não combinam
  assert.equal(validarRegra({ nome: "X", condicoes: c, acoes: { ...acoesVazias(), sem_providencia: true, urgente: true }, confirmouSemProvidencia: true })?.campo, "acoes");
  assert.equal(validarRegra({ nome: "X", condicoes: c, acoes: { ...acoesVazias(), sem_providencia: true }, confirmouSemProvidencia: true }), null);
  // responsável para tudo é permitido (regra "padrão")
  assert.equal(validarRegra({ nome: "Todos para a Maria", condicoes: condicoesVazias(), acoes: { ...acoesVazias(), responsavel: MARIA } }), null);
});

// ---------- Casamento ----------

test("termo no texto: palavra inteira, sem acento nem maiúsculas", () => {
  assert.equal(textoContemTermo("Determino a PENHORA on-line", "penhora"), true);
  assert.equal(textoContemTermo("Determino a penhóra", "penhora"), true);
  assert.equal(textoContemTermo("Determino a penhora", "pena"), false);
  assert.equal(textoContemTermo("bloqueio   judicial de valores", "bloqueio judicial"), true);
  assert.equal(textoContemTermo("art. 523 do CPC", "523"), true);
  assert.equal(textoContemTermo("art. 5230", "523"), false);
  assert.equal(textoContemTermo(null, "x"), false);
  assert.equal(normalizarTexto("  Ação  Cível "), "acao civel");
});

test("regraCasa: E entre condições, OU dentro de cada uma", () => {
  const c = (x: Partial<CondicoesRegra>) => ({ ...condicoesVazias(), ...x });
  assert.equal(regraCasa(c({}), pubTJSP), true);
  assert.equal(regraCasa(c({ tribunais: ["TJRJ", "TJSP"] }), pubTJSP), true);
  assert.equal(regraCasa(c({ tribunais: ["TJRJ"] }), pubTJSP), false);
  assert.equal(regraCasa(c({ tribunais: ["TJSP"], termos: ["penhora"] }), pubTJSP), true);
  assert.equal(regraCasa(c({ tribunais: ["TJSP"], termos: ["arresto"] }), pubTJSP), false);
  assert.equal(regraCasa(c({ orgao_contem: ["vara civel"] }), pubTJSP), true);
  assert.equal(regraCasa(c({ orgao_contem: ["Fazenda"] }), pubTJSP), false);
  assert.equal(regraCasa(c({ categorias: ["decisao", "sentenca"] }), pubTJSP), true);
  assert.equal(regraCasa(c({ categorias: ["sentenca"] }), pubTJSP), false);
  assert.equal(regraCasa(c({ categorias: ["sentenca"] }), { ...pubTJSP, categoria: null }), false);
  assert.equal(regraCasa(c({ ato_contem: ["decisão"] }), pubTJSP), true);
  assert.equal(regraCasa(c({ ato_contem: ["citação"] }), pubTJSP), false);
  assert.equal(regraCasa(c({ ato_contem: ["embargos"] }), { ...pubTJSP, ai_ato: "Intimação para contrarrazões aos embargos" }), true);
  assert.equal(regraCasa(c({ oabs: [U(2), U(1)] }), pubTJSP), true);
  assert.equal(regraCasa(c({ oabs: [U(2)] }), pubTJSP), false);
  assert.equal(regraCasa(c({ processos: [U(50)] }), pubTJSP), true);
  assert.equal(regraCasa(c({ processos: [U(50)] }), { ...pubTJSP, process_id: null }), false);
  assert.equal(regraCasa(c({ clientes: [U(70)] }), pubTJSP), true);
  assert.equal(regraCasa(c({ clientes: [U(71)] }), pubTJSP), false);
});

test("fases: entrada sem categoria/ato, leitura só com, todas = todas; desligadas e sem ação ficam de fora", () => {
  const rs = [
    regra(1, { tribunais: ["TJSP"] }, { urgente: true }),
    regra(2, { categorias: ["sentenca"] }, { etiquetas: ["Recurso"] }),
    regra(3, { ato_contem: ["citação"] }, { responsavel: MARIA }),
    regra(4, {}, { urgente: true }, { ativa: false }),
    regra(5, { termos: ["x"] }, {}),
  ];
  assert.deepEqual(regrasDaFase(rs, "entrada").map((r) => r.posicao), [1]);
  assert.deepEqual(regrasDaFase(rs, "leitura").map((r) => r.posicao), [2, 3]);
  assert.deepEqual(regrasDaFase(rs, "todas").map((r) => r.posicao), [1, 2, 3]);
  assert.equal(dependeDaLeitura(rs[1].condicoes), true);
  assert.equal(dependeDaLeitura(rs[0].condicoes), false);
  // "Sem providência" nunca roda na chegada (ninguém leu ainda), mesmo sem condição de categoria/ato
  const sp = regra(6, { termos: ["vista"] }, { sem_providencia: true, etiquetas: ["Vista"] });
  assert.deepEqual(regrasDaFase([...rs, sp], "entrada").map((r) => r.posicao), [1]);
  assert.deepEqual(regrasDaFase([...rs, sp], "leitura").map((r) => r.posicao), [2, 3, 6]);
});

test("sem providência: só depois de leitura concluída sem providência", () => {
  const sp = regra(1, { termos: ["penhora"] }, { sem_providencia: true, etiquetas: ["Penhora"] });
  // (a) IA desligada, (b) erro, (c) prazo de baixa confiança, (d) fila parada por orçamento: não arquiva, só etiqueta
  for (const leitura of [
    { ai_status: "skipped", categoria: "leia_decida", ai_json: null },
    { ai_status: "error", categoria: "leia_decida", ai_json: null },
    { ai_status: "done", categoria: "leia_decida", ai_json: { exige_providencia: true, prazo_confianca: "baixa" } },
    { ai_status: "pending", categoria: null, ai_json: null },
  ]) {
    assert.equal(leituraSemProvidencia(leitura), false);
    const p = planejarAplicacao([sp], pubTJSP, estado({ leituraSemProvidencia: leituraSemProvidencia(leitura) }), { fase: "leitura" });
    assert.equal(p.patch.status, undefined);
    assert.equal(p.semProvidenciaBloqueada, true);
    assert.deepEqual(p.patch.inbox_labels, ["Penhora"]);
  }
  const lida = { ai_status: "done", categoria: "decisao", ai_json: { exige_providencia: false } };
  assert.equal(leituraSemProvidencia(lida), true);
  assert.equal(leituraSemProvidencia({ ...lida, ai_json: { exige_providencia: false, prazo_confianca: "baixa" } }), false);
  assert.equal(leituraSemProvidencia({ ...lida, ai_json: {} }), false);
  assert.equal(planejarAplicacao([sp], pubTJSP, estado({ leituraSemProvidencia: true }), { fase: "leitura" }).patch.status, "arquivada");
});

// ---------- Aplicação ----------

test("primeira regra que casa vence para responsável; etiquetas somam sem repetir", () => {
  const rs = [
    regra(2, { termos: ["penhora"] }, { responsavel: JOAO, etiquetas: ["Bloqueio", "Urgente"] }),
    regra(1, { tribunais: ["TJSP"] }, { responsavel: MARIA, etiquetas: ["TJSP"] }),
    regra(3, {}, { etiquetas: ["urgente", "Geral"] }),
  ];
  const p = planejarAplicacao(rs, pubTJSP, estado(), { fase: "todas" });
  assert.equal(p.patch.assigned_to, MARIA);
  assert.equal(p.patch.assigned_rule_id, U(1));
  assert.deepEqual(p.patch.inbox_labels, ["TJSP", "Bloqueio", "Urgente", "Geral"]);
  // a chave do patch é o nome da coluna em publications
  assert.deepEqual(Object.keys(p.patch).sort(), ["assigned_rule_id", "assigned_to", "inbox_labels"]);
  assert.deepEqual(p.casaram, [U(1), U(2), U(3)]);
  assert.deepEqual(p.acertos.map((a) => [a.nome, a.acoes]), [
    ["Regra 1", { responsavel: MARIA, etiquetas: ["TJSP"] }],
    ["Regra 2", { etiquetas: ["Bloqueio", "Urgente"] }],
    ["Regra 3", { etiquetas: ["Geral"] }],
  ]);
});

test("responsável escolhido por pessoa não é trocado; regra anterior na ordem troca a de depois", () => {
  const rs = [regra(1, { categorias: ["decisao"] }, { responsavel: MARIA }), regra(5, {}, { responsavel: JOAO })];
  // definido por pessoa (sem regra): fica
  assert.equal(planejarAplicacao(rs, pubTJSP, estado({ assigned_to: JOAO }), { fase: "todas" }).patch.assigned_to, undefined);
  // dado pela regra 5 na chegada; a regra 1 (antes na ordem) casa depois da leitura e vence
  const p = planejarAplicacao(rs, pubTJSP, estado({ assigned_to: JOAO, assigned_rule_id: U(5) }), { fase: "leitura" });
  assert.equal(p.patch.assigned_to, MARIA);
  // dado pela regra 1; a regra 5 não troca
  assert.equal(planejarAplicacao(rs, pubTJSP, estado({ assigned_to: MARIA, assigned_rule_id: U(1) }), { fase: "todas" }).patch.assigned_to, undefined);
});

test("responsável que saiu da equipe é pulado: vale a próxima regra", () => {
  const rs = [regra(1, {}, { responsavel: MARIA }), regra(2, {}, { responsavel: JOAO })];
  const p = planejarAplicacao(rs, pubTJSP, estado(), { fase: "todas", responsavelValido: (id) => id !== MARIA });
  assert.equal(p.patch.assigned_to, JOAO);
});

test("regra já aplicada não repete (respeita o que a pessoa desfez)", () => {
  const rs = [regra(1, {}, { etiquetas: ["TJSP"] })];
  const p = planejarAplicacao(rs, pubTJSP, estado(), { fase: "todas", jaAplicadas: new Set([U(1)]) });
  assert.deepEqual(p.patch, {});
  assert.deepEqual(p.acertos, []);
});

test("urgente: a primeira regra que marca; já urgente não gera mudança", () => {
  const rs = [regra(1, {}, { urgente: true }), regra(2, {}, { urgente: true })];
  const p = planejarAplicacao(rs, pubTJSP, estado(), { fase: "todas" });
  assert.equal(p.patch.urgent, true);
  assert.deepEqual(p.acertos.map((a) => a.regraId), [U(1)]);
  assert.deepEqual(planejarAplicacao(rs, pubTJSP, estado({ urgent: true }), { fase: "todas" }).patch, {});
});

test("sem providência: só 'para ler', sem prazo e sem urgência", () => {
  const sp = regra(1, { termos: ["penhora"] }, { sem_providencia: true });
  assert.equal(planejarAplicacao([sp], pubTJSP, estado(), { fase: "todas" }).patch.status, "arquivada");
  const comPrazo = planejarAplicacao([sp], pubTJSP, estado({ temPrazo: true }), { fase: "todas" });
  assert.equal(comPrazo.patch.status, undefined);
  assert.equal(comPrazo.semProvidenciaBloqueada, true);
  assert.equal(planejarAplicacao([sp], pubTJSP, estado({ status: "lida" }), { fase: "todas" }).patch.status, undefined);
  // outra regra que casa marca urgente: não arquiva
  const urg = regra(2, {}, { urgente: true });
  const p = planejarAplicacao([sp, urg], pubTJSP, estado(), { fase: "todas" });
  assert.equal(p.patch.status, undefined);
  assert.equal(p.patch.urgent, true);
  assert.equal(p.semProvidenciaBloqueada, true);
});

test("nada casa: plano vazio", () => {
  const p = planejarAplicacao([regra(1, { tribunais: ["TRT2"] }, { urgente: true })], pubTJSP, estado(), { fase: "todas" });
  assert.deepEqual(p, { patch: {}, acertos: [], casaram: [], semProvidenciaBloqueada: false });
});

// ---------- Textos ----------

test("descrições em linguagem simples", () => {
  const c = { ...condicoesVazias(), tribunais: ["TJSP", "TJRJ"], termos: ["penhora"], oabs: [U(1)] };
  assert.equal(descreverCondicoes(c, { oab: () => "SP 123" }), "Tribunal TJSP ou TJRJ, o texto contém “penhora” e OAB SP 123");
  assert.equal(descreverCondicoes(condicoesVazias()), "Toda publicação que chegar");
  assert.equal(descreverAcoes({ ...acoesVazias(), responsavel: MARIA, etiquetas: ["Bloqueio"], urgente: true }, { pessoa: () => "Maria" }),
    "Atribuir a Maria · etiqueta Bloqueio · marcar como urgente");
  assert.equal(descreverAcoes({ sem_providencia: true }), "Mandar para Sem providência");
  assert.equal(descreverAcoes(acoesVazias()), "Nada a fazer");
});
