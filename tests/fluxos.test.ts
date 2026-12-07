import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classificarAto, escolherModelo, somarDiasUteis, dataDoPasso, montarTarefas, reajustarDatas, responsavelDoPasso,
  validarModelo, lerModelo, modelosDaTela, rotuloDias, rotuloCurto, descreverGatilho, linhaDoModelo, tipoDaTarefa,
  MODELOS_SUGERIDOS, type ModeloFluxo,
} from "../src/lib/fluxos.ts";
import { ALL_PERMS, FUNCOES_PADRAO, resolvePerms } from "../src/lib/permissions.ts";

const SEM_FERIADOS = new Set<string>();
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

test("classificarAto: palavras do título e da leitura da IA", () => {
  assert.equal(classificarAto("Contestação"), "contestacao");
  assert.equal(classificarAto("Apresentar contestação no prazo legal"), "contestacao");
  assert.equal(classificarAto("Réplica à contestação"), "replica");
  assert.equal(classificarAto("Impugnação à contestação"), "replica");
  assert.equal(classificarAto("Contrarrazões de apelação"), "contrarrazoes");
  assert.equal(classificarAto("Contra-razões ao recurso"), "contrarrazoes");
  assert.equal(classificarAto("Embargos de declaração"), "embargos_declaracao");
  assert.equal(classificarAto("Apelação"), "recurso");
  assert.equal(classificarAto("Agravo de instrumento"), "recurso");
  assert.equal(classificarAto("Manifestação sobre o laudo pericial"), "manifestacao");
  assert.equal(classificarAto("Especificar provas"), "manifestacao");
  assert.equal(classificarAto("Emenda à inicial"), "emenda");
  assert.equal(classificarAto("Alegações finais"), "alegacoes_finais");
  assert.equal(classificarAto("Pagamento voluntário"), "cumprimento");
});

test("classificarAto: o primeiro texto que diz algo decide; sem pista, null", () => {
  assert.equal(classificarAto("Prazo", "Intimação para apresentar réplica"), "replica");
  assert.equal(classificarAto(null, "", "Contestar a ação"), "contestacao");
  assert.equal(classificarAto("Prazo", "Publicação"), null);
  assert.equal(classificarAto(), null);
});

const modelo = (p: Partial<ModeloFluxo>): ModeloFluxo => ({
  id: "m", nome: "M", ativo: true, gatilhoAto: "qualquer", gatilhoCategoria: null, ancora: "fim", sugestaoKey: null,
  passos: [{ titulo: "Fazer", dias: -1, responsavel: "prazo", pessoa: null, coluna: "a_fazer", checklist: [], prioridade: "normal" }], ...p,
});

test("escolherModelo: só ligados; o mais específico ganha; empate fica com o primeiro", () => {
  const qualquer = modelo({ id: "q" });
  const contest = modelo({ id: "c", gatilhoAto: "contestacao" });
  const contestSent = modelo({ id: "cs", gatilhoAto: "contestacao", gatilhoCategoria: "citacao" });
  const desligado = modelo({ id: "d", gatilhoAto: "contestacao", gatilhoCategoria: "citacao", ativo: false });
  const lista = [qualquer, desligado, contest, contestSent];
  assert.equal(escolherModelo(lista, { ato: "contestacao", categoria: "citacao" })?.id, "cs");
  assert.equal(escolherModelo(lista, { ato: "contestacao", categoria: "decisao" })?.id, "c");
  assert.equal(escolherModelo(lista, { ato: "recurso", categoria: null })?.id, "q");
  assert.equal(escolherModelo([contest], { ato: null, categoria: null }), null);
  assert.equal(escolherModelo([modelo({ id: "1", gatilhoAto: "recurso" }), modelo({ id: "2", gatilhoAto: "recurso" })], { ato: "recurso", categoria: null })?.id, "1");
  assert.equal(escolherModelo([modelo({ passos: [] })], { ato: null, categoria: null }), null);
});

test("somarDiasUteis: pula fim de semana e feriado; zero recua para dia útil", () => {
  // 2026-12-18 é sexta
  assert.equal(somarDiasUteis("2026-12-18", -1, SEM_FERIADOS), "2026-12-17");
  assert.equal(somarDiasUteis("2026-12-18", -5, SEM_FERIADOS), "2026-12-11");
  // segunda 2026-12-14: um dia útil antes é sexta 11
  assert.equal(somarDiasUteis("2026-12-14", -1, SEM_FERIADOS), "2026-12-11");
  assert.equal(somarDiasUteis("2026-12-18", 1, SEM_FERIADOS), "2026-12-21");
  // feriado no meio (quinta 17 de mentira)
  assert.equal(somarDiasUteis("2026-12-18", -1, new Set(["2026-12-17"])), "2026-12-16");
  // âncora num sábado com zero: sexta
  assert.equal(somarDiasUteis("2026-12-19", 0, SEM_FERIADOS), "2026-12-18");
  assert.equal(somarDiasUteis("2026-12-18", 0, SEM_FERIADOS), "2026-12-18");
  // recesso conta para o trabalho do escritório (só fim de semana e feriado saem)
  assert.equal(somarDiasUteis("2027-01-08", -3, SEM_FERIADOS), "2027-01-05");
});

test("dataDoPasso: data que já passou vira hoje", () => {
  assert.deepEqual(dataDoPasso("2026-12-18", -5, SEM_FERIADOS, "2026-12-14"), { data: "2026-12-14", antecipada: true });
  assert.deepEqual(dataDoPasso("2026-12-18", -2, SEM_FERIADOS, "2026-12-14"), { data: "2026-12-16", antecipada: false });
  // confirmado no plantão de Natal (sexta, feriado): a tarefa atrasada vai para o 1º dia útil (segunda, 28/12)
  const natal = new Set(["2026-12-25"]);
  assert.deepEqual(dataDoPasso("2026-12-30", -5, natal, "2026-12-25"), { data: "2026-12-28", antecipada: true });
  // confirmado num sábado: segunda
  assert.deepEqual(dataDoPasso("2026-12-18", -5, SEM_FERIADOS, "2026-12-12"), { data: "2026-12-14", antecipada: true });
  // nunca depois do vencimento: vencimento no domingo, confirmado no sábado → fica no próprio dia
  assert.deepEqual(dataDoPasso("2026-12-13", -5, SEM_FERIADOS, "2026-12-12"), { data: "2026-12-12", antecipada: true });
});

test("responsavelDoPasso: prazo, quem confirmou, pessoa fixa e quem saiu da equipe", () => {
  const equipe = new Set([A, B, C]);
  const prazo = { responsavel: A, confirmadoPor: B };
  assert.equal(responsavelDoPasso({ responsavel: "prazo", pessoa: null }, prazo, equipe), A);
  assert.equal(responsavelDoPasso({ responsavel: "confirmou", pessoa: null }, prazo, equipe), B);
  assert.equal(responsavelDoPasso({ responsavel: "pessoa", pessoa: C }, prazo, equipe), C);
  // pessoa fixa que saiu: cai para quem cuida do prazo
  assert.equal(responsavelDoPasso({ responsavel: "pessoa", pessoa: "44444444-4444-4444-8444-444444444444" }, prazo, equipe), A);
  // prazo sem responsável: quem confirmou
  assert.equal(responsavelDoPasso({ responsavel: "prazo", pessoa: null }, { responsavel: null, confirmadoPor: B }, equipe), B);
  // ninguém da equipe: sem responsável
  assert.equal(responsavelDoPasso({ responsavel: "prazo", pessoa: null }, { responsavel: "x", confirmadoPor: null }, equipe), null);
});

test("montarTarefas: D-5, D-2 e D-1 em dias úteis, com checklist, coluna e vínculo ao prazo", () => {
  const contestacao = MODELOS_SUGERIDOS.find((m) => m.sugestaoKey === "contestacao")!;
  const t = montarTarefas({
    modelo: contestacao,
    prazo: { id: "dl-1", titulo: "Contestação", dataFim: "2026-12-18", metaInterna: "2026-12-16", responsavel: A, confirmadoPor: B, processId: "proc-1" },
    membros: [A, B], feriados: SEM_FERIADOS, hoje: "2026-12-01", agora: 1000,
  });
  assert.equal(t.length, contestacao.passos.length);
  assert.deepEqual(t.map((x) => x.due_date), ["2026-12-08", "2026-12-11", "2026-12-16", "2026-12-17"]);
  assert.deepEqual(t.map((x) => x.assigned_to), [A, A, B, A]);
  assert.deepEqual(t.map((x) => x.col), ["a_fazer", "a_fazer", "revisao", "a_fazer"]);
  assert.deepEqual(t.map((x) => x.position), [1000, 1001, 1002, 1003]);
  assert.equal(t[3].priority, "alta");
  assert.ok(t.every((x) => x.process_id === "proc-1"));
  assert.ok(t[1].description.includes("/app/board?tab=prazos&card=d.dl-1"));
  assert.ok(t[1].description.includes("D-5"));
  assert.equal(t[1].checklist.length, contestacao.passos[1].checklist.length);
  assert.ok(t[1].checklist.every((c) => !c.done && c.id.startsWith("fluxo-2-")));
  assert.equal(t[1].tipo, "peca");
});

test("montarTarefas: âncora na meta interna e prazo curto (data no passado vira hoje)", () => {
  const m = modelo({ ancora: "meta", passos: [
    { titulo: "Minutar", dias: -3, responsavel: "prazo", pessoa: null, coluna: "fazendo", checklist: [], prioridade: "normal" },
    { titulo: "Protocolar", dias: 0, responsavel: "prazo", pessoa: null, coluna: "a_fazer", checklist: [], prioridade: "normal" },
  ] });
  const t = montarTarefas({
    modelo: m, prazo: { id: "d", titulo: "Manifestação", dataFim: "2026-12-18", metaInterna: "2026-12-16", responsavel: A, confirmadoPor: A, processId: null },
    membros: [A], feriados: SEM_FERIADOS, hoje: "2026-12-14", agora: 0,
  });
  // meta 16/12 (quarta) − 3 dias úteis = 11/12 (sexta), que já passou → hoje
  assert.equal(t[0].due_date, "2026-12-14");
  assert.ok(t[0].description.includes("já passou"));
  assert.equal(t[1].due_date, "2026-12-16");
  assert.ok(t[1].description.includes("No dia da meta interna"));
});

test("reajustarDatas: só as abertas que mudam", () => {
  const r = reajustarDatas({
    tarefas: [
      { id: "a", dias: -5, due: "2026-12-11", concluida: false },
      { id: "b", dias: -2, due: "2026-12-16", concluida: true },
      { id: "c", dias: -1, due: "2026-12-24", concluida: false },
    ],
    ancora: "fim", prazo: { dataFim: "2026-12-28" }, feriados: new Set(["2026-12-25"]), hoje: "2026-12-01",
  });
  // 28/12 (segunda): −5 úteis pulando o Natal = 18/12; −1 = 24/12 (igual, não muda)
  assert.deepEqual(r, [{ id: "a", de: "2026-12-11", para: "2026-12-18" }]);
});

test("validarModelo: mensagens claras e campo do erro", () => {
  const ok = validarModelo({
    nome: "  Contestação ", ativo: true, gatilhoAto: "contestacao", gatilhoCategoria: "", ancora: "fim",
    passos: [{ titulo: "Minutar", dias: "-5", responsavel: "pessoa", pessoa: A.toUpperCase(), coluna: "a_fazer", checklist: "- Preliminares\n\n• Mérito", prioridade: "alta" }],
  }, [A]);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.modelo.nome, "Contestação");
    assert.equal(ok.modelo.gatilhoCategoria, null);
    assert.deepEqual(ok.modelo.passos[0], { titulo: "Minutar", dias: -5, responsavel: "pessoa", pessoa: A, coluna: "a_fazer", checklist: ["Preliminares", "Mérito"], prioridade: "alta" });
  }
  const base = { nome: "X fluxo", gatilhoAto: "recurso", ancora: "fim" };
  const passo = { titulo: "Minutar", dias: -1, responsavel: "prazo", coluna: "a_fazer" };
  assert.deepEqual(validarModelo({ ...base, nome: "a", passos: [passo] }, []), { ok: false, error: "Dê um nome ao fluxo, como \"Contestação\".", field: "nome" });
  assert.equal((validarModelo({ ...base, gatilhoAto: "x", passos: [passo] }, []) as { field: string }).field, "gatilhoAto");
  assert.equal((validarModelo({ ...base, passos: [] }, []) as { field: string }).field, "passos");
  assert.equal((validarModelo({ ...base, passos: [{ ...passo, dias: 1.5 }] }, []) as { field: string }).field, "passo-0-dias");
  assert.equal((validarModelo({ ...base, passos: [{ ...passo, dias: -61 }] }, []) as { field: string }).field, "passo-0-dias");
  assert.equal((validarModelo({ ...base, passos: [passo, { ...passo, coluna: "feito" }] }, []) as { field: string }).field, "passo-1-coluna");
  assert.equal((validarModelo({ ...base, passos: [{ ...passo, responsavel: "pessoa", pessoa: B }] }, [A]) as { field: string }).field, "passo-0-pessoa");
  assert.equal((validarModelo({ ...base, gatilhoCategoria: "pauta", passos: [passo] }, []) as { field: string }).field, "gatilhoCategoria");
  assert.equal((validarModelo({ ...base, passos: Array(13).fill(passo) }, []) as { field: string }).field, "passos");
});

test("lerModelo + linhaDoModelo: ida e volta, tolerante a lixo", () => {
  const s = MODELOS_SUGERIDOS[1];
  const linha = linhaDoModelo({ ...s, ativo: true });
  const lido = lerModelo({ id: "x", ...linha });
  assert.equal(lido.nome, s.nome);
  assert.equal(lido.ativo, true);
  assert.deepEqual(lido.passos, s.passos);
  assert.equal(lido.sugestaoKey, s.sugestaoKey);
  const lixo = lerModelo({ nome: "", gatilho_ato: "nada", ancora: "x", passos: [{ titulo: "" }, { titulo: "Ok", dias: 999, coluna: "feito", responsavel: "pessoa", pessoa: "não-uuid" }] });
  assert.equal(lixo.gatilhoAto, "qualquer");
  assert.equal(lixo.ancora, "fim");
  assert.equal(lixo.ativo, false);
  assert.deepEqual(lixo.passos, [{ titulo: "Ok", dias: 30, responsavel: "prazo", pessoa: null, coluna: "a_fazer", checklist: [], prioridade: "normal" }]);
});

test("modelos sugeridos: três, desligados, válidos; somem da lista quando o escritório já usou", () => {
  assert.equal(MODELOS_SUGERIDOS.length, 3);
  for (const s of MODELOS_SUGERIDOS) {
    const v = validarModelo({ ...s, ativo: false }, []);
    assert.ok(v.ok, s.nome);
    assert.ok(s.passos.every((p) => p.dias < 0), "datas antes do vencimento");
  }
  const tela = modelosDaTela([]);
  assert.equal(tela.length, 3);
  assert.ok(tela.every((m) => !m.ativo && m.sugerido && m.id === null));
  const usado = { ...lerModelo({ id: "1", nome: "Minha contestação", sugestao_key: "contestacao", passos: [{ titulo: "Fazer", dias: -1 }] }), excluido: true };
  const depois = modelosDaTela([usado]);
  assert.deepEqual(depois.map((m) => m.sugestaoKey), ["recurso", "replica"]);
});

test("textos: rótulos de dias e gatilho", () => {
  assert.equal(rotuloDias(-5), "5 dias úteis antes do vencimento");
  assert.equal(rotuloDias(-1, "meta"), "1 dia útil antes da meta interna");
  assert.equal(rotuloDias(0), "No dia do vencimento");
  assert.equal(rotuloDias(2), "2 dias úteis depois do vencimento");
  assert.equal(rotuloCurto(-5), "D-5");
  assert.equal(rotuloCurto(0), "D0");
  assert.equal(rotuloCurto(1), "D+1");
  assert.equal(descreverGatilho({ gatilhoAto: "contestacao", gatilhoCategoria: null }), "Prazo de Contestação confirmado");
  assert.equal(descreverGatilho({ gatilhoAto: "qualquer", gatilhoCategoria: "sentenca" }), "Qualquer prazo confirmado, vindo de sentença");
  assert.equal(tipoDaTarefa("Pedir documentos e informações ao cliente"), "cliente");
  assert.equal(tipoDaTarefa("Emitir e pagar a guia do preparo"), "documento");
  assert.equal(tipoDaTarefa("Protocolar o recurso"), "peca");
});

test("permissão fluxos.editar: sócio(a) tem; demais funções padrão não", () => {
  assert.ok(ALL_PERMS.includes("fluxos.editar"));
  for (const f of FUNCOES_PADRAO) assert.equal(f.perms.includes("fluxos.editar"), f.key === "socio", f.key);
  assert.ok(resolvePerms({ role: "admin", functionPerms: null }).has("fluxos.editar"));
  assert.ok(!resolvePerms({ role: "member", functionPerms: null }).has("fluxos.editar"));
  assert.ok(resolvePerms({ role: "member", functionPerms: null, exceptions: [{ perm: "fluxos.editar", allowed: true }] }).has("fluxos.editar"));
});
