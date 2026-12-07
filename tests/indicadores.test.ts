import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lerPeriodo, intervalo, addDias, diaBR, horasEntre, mediana, media, duracaoLegivel, percentual,
  classificarPrazo, faixaIdade, triagemDe, calcularIndicadores, lerIndicadoresDoBanco, pivotarPrazos, confirmacaoHumana,
  linhasPorPessoa, linhasPorTribunal, csvIndicadores, celulaCSV, totalEncerrados, rotuloOab,
} from "../src/lib/indicadores.ts";
import { resolvePerms, funcaoPadrao } from "../src/lib/permissions.ts";

test("período: só 7, 30 ou 90; intervalo termina hoje e conta hoje", () => {
  assert.equal(lerPeriodo("7"), 7);
  assert.equal(lerPeriodo("90"), 90);
  assert.equal(lerPeriodo("15"), 30);
  assert.equal(lerPeriodo(undefined), 30);
  assert.equal(lerPeriodo(["7"]), 7);
  assert.deepEqual(intervalo("2026-12-06", 7), { desde: "2026-11-30", ate: "2026-12-06" });
  assert.equal(addDias("2026-12-31", 1), "2027-01-01");
  assert.throws(() => intervalo("06/12/2026", 7));
});

test("dia no fuso de Brasília", () => {
  assert.equal(diaBR("2026-12-06T02:30:00Z"), "2026-12-05"); // 23h30 do dia 5 em Brasília
  assert.equal(diaBR("2026-12-06T03:30:00Z"), "2026-12-06");
  assert.equal(diaBR("2026-12-06"), "2026-12-06");
  assert.equal(diaBR(null), null);
  assert.equal(diaBR("lixo"), null);
});

test("horas, média e mediana (como percentile_cont)", () => {
  assert.equal(horasEntre("2026-12-01T10:00:00Z", "2026-12-01T13:30:00Z"), 3.5);
  assert.equal(horasEntre("2026-12-01T13:00:00Z", "2026-12-01T10:00:00Z"), 0); // nunca negativo
  assert.equal(horasEntre(null, "2026-12-01T10:00:00Z"), null);
  assert.equal(mediana([]), null);
  assert.equal(mediana([5, 1, 3]), 3);
  assert.equal(mediana([1, 2, 3, 10]), 2.5);
  assert.equal(media([1, 2, 3]), 2);
  assert.equal(media([]), null);
});

test("duração em palavras", () => {
  assert.equal(duracaoLegivel(null), "—");
  assert.equal(duracaoLegivel(0.4), "menos de 1 h");
  assert.equal(duracaoLegivel(5.4), "5 h");
  assert.equal(duracaoLegivel(23.6), "1 dia");
  assert.equal(duracaoLegivel(27), "1 dia e 3 h");
  assert.equal(duracaoLegivel(48), "2 dias");
  assert.equal(duracaoLegivel(47.8), "2 dias");
  assert.equal(duracaoLegivel(100), "4 dias");
  assert.equal(percentual(1, 3), 33);
  assert.equal(percentual(1, 0), 0);
});

test("faixas de cumprimento: folga, limite, atrasado, vencido, sem confirmar, em aberto", () => {
  const hoje = "2026-12-10";
  const fim = "2026-12-08";
  // baixa 3 dias antes, sem meta: folga
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: "2026-12-05T15:00:00Z" }, hoje), "folga");
  // na véspera: limite; no dia: limite
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: "2026-12-07T15:00:00Z" }, hoje), "limite");
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: "2026-12-08T15:00:00Z" }, hoje), "limite");
  // baixa às 23h do dia fatal em Brasília (02h UTC do dia seguinte) ainda é no prazo
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: "2026-12-09T02:00:00Z" }, hoje), "limite");
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: "2026-12-09T15:00:00Z" }, hoje), "atrasado");
  // meta interna: cumprido até a meta é folga, depois dela é limite
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, meta_interna: "2026-12-04", done_at: "2026-12-04T12:00:00Z" }, hoje), "folga");
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, meta_interna: "2026-12-04", done_at: "2026-12-05T12:00:00Z" }, hoje), "limite");
  // meta igual à data fatal: cumprir no dia fatal não é folga
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, meta_interna: fim, done_at: "2026-12-08T12:00:00Z" }, hoje), "limite");
  assert.equal(classificarPrazo({ status: "cumprido", data_fim: fim, done_at: null }, hoje), "sem_data");
  assert.equal(classificarPrazo({ status: "confirmado", data_fim: fim }, hoje), "vencido");
  assert.equal(classificarPrazo({ status: "confirmado", data_fim: hoje }, hoje), "em_aberto");
  assert.equal(classificarPrazo({ status: "sugerido", data_fim: fim }, hoje), "nao_confirmado");
  assert.equal(classificarPrazo({ status: "sugerido", data_fim: "2026-12-20" }, hoje), null);
  assert.equal(classificarPrazo({ status: "descartado", data_fim: fim }, hoje), null);
  assert.equal(classificarPrazo({ status: "cancelado", data_fim: fim }, hoje), null);
  assert.equal(classificarPrazo({ status: "confirmado", data_fim: null }, hoje), null);
});

test("idade da caixa e primeira triagem", () => {
  assert.equal(faixaIdade(0), "ate1");
  assert.equal(faixaIdade(1), "ate1");
  assert.equal(faixaIdade(3), "de2a3");
  assert.equal(faixaIdade(7), "de4a7");
  assert.equal(faixaIdade(8), "mais7");
  assert.deepEqual(triagemDe({ read_at: "2026-12-02T10:00:00Z", read_by: "a", discarded_at: "2026-12-01T10:00:00Z", discarded_by: "b" }), { em: "2026-12-01T10:00:00Z", por: "b" });
  assert.deepEqual(triagemDe({ read_at: "2026-12-01T10:00:00Z", read_by: "a", discarded_at: null, discarded_by: null }), { em: "2026-12-01T10:00:00Z", por: "a" });
  assert.deepEqual(triagemDe({ read_at: null, read_by: null }), { em: null, por: null });
  // arquivada por regra da caixa (sem autor): não é triagem de ninguém
  assert.deepEqual(triagemDe({ read_at: "2026-12-01T10:00:00Z", read_by: null, discarded_at: null, discarded_by: null }), { em: null, por: null });
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const OAB1 = "33333333-3333-4333-8333-333333333333";
const OAB2 = "44444444-4444-4444-8444-444444444444";

function entrada(pessoa: string | null = null) {
  return {
    desde: "2026-12-04", ate: "2026-12-10", hoje: "2026-12-10", pessoa,
    pubsPeriodo: [
      // chegou 10h, A leu 12h (2 h)
      { id: "p1", tribunal: "TJSP", oab_id: OAB1, created_at: "2026-12-05T13:00:00Z", status: "lida", read_at: "2026-12-05T15:00:00Z", read_by: A },
      // chegou e B descartou 10 h depois
      { id: "p2", tribunal: "TJSP", oab_id: OAB2, created_at: "2026-12-06T13:00:00Z", status: "descartada", discarded_at: "2026-12-06T23:00:00Z", discarded_by: B },
      // ainda para ler
      { id: "p3", tribunal: "TRT2", oab_id: OAB1, created_at: "2026-12-09T13:00:00Z", status: "nova" },
      // cancelada no DJEN: não conta
      { id: "p4", tribunal: "TRT2", oab_id: OAB1, created_at: "2026-12-09T13:00:00Z", status: "nova", ativo: false },
    ],
    pendentes: [
      { created_at: "2026-12-09T13:00:00Z", oab_id: OAB1 },
      { created_at: "2026-11-20T13:00:00Z", oab_id: OAB2 },
      { created_at: "2026-11-20T13:00:00Z", oab_id: OAB2, ativo: false },
    ],
    prazos: [
      { status: "cumprido", data_fim: "2026-12-09", done_at: "2026-12-05T15:00:00Z", publication_id: "p1", assigned_to: A, confirmed_by: A, confirmed_at: "2026-12-05T20:00:00Z", tribunal: "TJSP" },
      { status: "confirmado", data_fim: "2026-12-08", publication_id: "p2", assigned_to: B, confirmed_by: A, confirmed_at: "2026-12-07T13:00:00Z", tribunal: "TJSP" },
      { status: "sugerido", data_fim: "2026-12-07", publication_id: null, assigned_to: null, confirmed_by: null, confirmed_at: null, tribunal: null },
      // fora do período: ignorado
      { status: "confirmado", data_fim: "2026-11-01", publication_id: null, assigned_to: A, confirmed_by: A, confirmed_at: null, tribunal: "TJSP" },
    ],
    confirmados: [
      { confirmed_by: A, confirmed_at: "2026-12-05T20:00:00Z", pub_created_at: "2026-12-05T13:00:00Z", tribunal: "TJSP" }, // 7 h
      { confirmed_by: A, confirmed_at: "2026-12-07T13:00:00Z", pub_created_at: "2026-12-06T13:00:00Z", tribunal: "TJSP" }, // 24 h
    ],
    aConfirmar: [{ assigned_to: null }],
    oabs: [
      { id: OAB1, uf: "SP", number: "123456", holder_name: "Ana", owner_id: A },
      { id: OAB2, uf: "SP", number: "654321", holder_name: "Bia", owner_id: B },
    ],
  };
}

test("cálculo no servidor (sem a migração): equipe", () => {
  const d = calcularIndicadores(entrada());
  assert.equal(d.fonte, "servidor");
  assert.equal(d.chegaram, 3);
  assert.equal(d.pendentesDoPeriodo, 1);
  assert.equal(d.triagem.qtd, 2);
  assert.equal(d.triagem.mediana_h, 6); // (2 + 10) / 2
  assert.equal(d.confirmacao.qtd, 2);
  assert.equal(d.confirmacao.mediana_h, 15.5);
  assert.equal(d.aConfirmar, 1);
  assert.equal(d.prazos.folga, 1);
  assert.equal(d.prazos.vencido, 1);
  assert.equal(d.prazos.nao_confirmado, 1);
  assert.equal(totalEncerrados(d.prazos), 3);
  assert.equal(d.caixa.total, 2);
  assert.equal(d.caixa.ate1, 1);
  assert.equal(d.caixa.mais7, 1);
  assert.equal(d.caixa.mais_antiga, "2026-11-20T13:00:00Z");
  assert.equal(d.porOab[0].rotulo, "SP 123456 · Ana");
  assert.equal(d.porOab[0].chegaram, 2);
  assert.equal(d.serie.length, 7);
  assert.deepEqual(d.serie.find((s) => s.dia === "2026-12-06"), { dia: "2026-12-06", chegaram: 1, triadas: 1 });
  const pessoas = linhasPorPessoa(d);
  assert.equal(pessoas[pessoas.length - 1].user_id, null); // "sem responsável" por último
  const a = pessoas.find((p) => p.user_id === A)!;
  assert.equal(a.triagem.qtd, 1);
  assert.equal(a.confirmacao.qtd, 2);
  assert.equal(a.faixas.folga, 1);
  const tribs = linhasPorTribunal(d);
  assert.equal(tribs[tribs.length - 1].tribunal, ""); // "sem tribunal" por último
  assert.equal(tribs[0].tribunal, "TJSP");
  assert.equal(tribs[0].chegaram, 2);
});

test("cálculo no servidor: visão \"só eu\" filtra triagem, prazos e as OABs da pessoa", () => {
  const d = calcularIndicadores(entrada(B));
  assert.equal(d.triagem.qtd, 1);
  assert.equal(d.triagem.mediana_h, 10);
  assert.equal(d.confirmacao.qtd, 0); // quem confirmou foi A
  assert.equal(d.prazos.vencido, 1); // B é responsável
  assert.equal(d.prazos.folga, 0);
  assert.equal(d.chegaram, 1); // só a OAB2
  assert.equal(d.caixa.total, 1);
  assert.equal(d.aConfirmar, 0);
});

test("leitura do jsonb do banco", () => {
  assert.equal(lerIndicadoresDoBanco(null), null);
  assert.equal(lerIndicadoresDoBanco({}), null);
  const d = lerIndicadoresDoBanco({
    versao: 1, desde: "2026-12-04", ate: "2026-12-10", hoje: "2026-12-10",
    triagem: { qtd: 2, media_h: 6, mediana_h: 6 },
    triagem_grupos: [
      { tipo: "pessoa", user_id: A, tribunal: null, qtd: 1, media_h: 2, mediana_h: 2 },
      { tipo: "tribunal", user_id: null, tribunal: "TJSP", qtd: 2, media_h: 6, mediana_h: 6 },
    ],
    chegadas_tribunal: [{ tribunal: "TJSP", chegaram: 2, pendentes: 0 }, { tribunal: "TRT2", chegaram: 1, pendentes: 1 }],
    confirmacao: { qtd: 1, media_h: 7, mediana_h: 7 },
    confirmacao_grupos: [{ tipo: "pessoa", user_id: A, tribunal: null, qtd: 1, media_h: 7, mediana_h: 7 }],
    a_confirmar: 3,
    prazos_linhas: [
      { user_id: A, tribunal: "TJSP", faixa: "folga", qtd: 2 },
      { user_id: null, tribunal: "", faixa: "vencido", qtd: 1 },
      { user_id: A, tribunal: "TJSP", faixa: "inventada", qtd: 9 },
    ],
    caixa: { total: 4, ate1: 1, de2a3: 1, de4a7: 1, mais7: 1, mais_antiga: "2026-11-01T10:00:00+00:00" },
    por_oab: [{ oab_id: OAB1, uf: "sp", numero: "123456", titular: null, chegaram: 3, pendentes: 1 }, { oab_id: null, chegaram: 1, pendentes: 0 }],
    serie: [{ dia: "2026-12-04", chegaram: 1, triadas: 0 }],
  })!;
  assert.equal(d.fonte, "banco");
  assert.equal(d.chegaram, 3);
  assert.equal(d.pendentesDoPeriodo, 1);
  assert.equal(d.triagemPorPessoa.length, 1);
  assert.equal(d.triagemPorTribunal.find((t) => t.tribunal === "TRT2")?.qtd, 0);
  assert.equal(d.prazos.folga, 2);
  assert.equal(d.prazos.vencido, 1);
  assert.equal(d.aConfirmar, 3);
  assert.equal(d.porOab[0].rotulo, "SP 123456");
  assert.equal(d.porOab[1].rotulo, "OAB removida");
  assert.equal(rotuloOab(null, null, "x"), "OAB removida");
});

test("pivô dos prazos soma por pessoa e por tribunal", () => {
  const pv = pivotarPrazos([
    { user_id: A, tribunal: "TJSP", faixa: "folga", qtd: 2 },
    { user_id: A, tribunal: "TRT2", faixa: "limite", qtd: 1 },
    { user_id: B, tribunal: "TJSP", faixa: "vencido", qtd: 1 },
  ]);
  assert.equal(pv.total.folga, 2);
  assert.equal(pv.porPessoa[0].user_id, A);
  assert.equal(pv.porTribunal[0].tribunal, "TJSP");
  assert.equal(pv.porTribunal[0].faixas.vencido, 1);
});

test("CSV: BOM, separador ;, sem fórmula e com números", () => {
  assert.equal(celulaCSV("=SOMA(A1)"), "'=SOMA(A1)");
  assert.equal(celulaCSV("a;b"), '"a;b"');
  assert.equal(celulaCSV(2.25), "2,3");
  assert.equal(celulaCSV(null), "");
  const csv = csvIndicadores(calcularIndicadores(entrada()), (u) => (u === A ? "Ana" : u === B ? "-Bia" : "Sem responsável"));
  assert.ok(csv.startsWith("﻿Seção;Grupo;Indicador;Valor;Unidade\r\n"));
  assert.ok(csv.includes("Até a triagem;Todos;Tempo mediano;6;horas"));
  assert.ok(csv.includes("Prazos do período;Todos;Vencidos sem baixa;1;prazos"));
  assert.match(csv, /\r\nPeríodo;;De;\d{2}\/\d{2}\/\d{4};data\r\n/); // a data vai na coluna Valor
  assert.match(csv, /Até confirmar o prazo;Todos;Quantidade;\d+;prazos\r\n/);
  assert.match(csv, /Até a triagem;Todos;Quantidade;\d+;publicações\r\n/);
  assert.ok(csv.includes("'-Bia")); // nome que começa com "-" não vira fórmula
});

test("permissão indicadores.ver: sócio tem, demais funções padrão não", () => {
  assert.ok(resolvePerms({ role: "admin", functionPerms: null }).has("indicadores.ver"));
  assert.ok(resolvePerms({ role: "owner", functionPerms: null }).has("indicadores.ver"));
  for (const f of ["advogado", "estagiario", "secretaria", "financeiro"]) {
    assert.equal(funcaoPadrao(f)!.perms.includes("indicadores.ver"), false, f);
  }
  assert.ok(funcaoPadrao("socio")!.perms.includes("indicadores.ver"));
  // concedida por exceção a um membro
  assert.ok(resolvePerms({ role: "member", functionPerms: null, exceptions: [{ perm: "indicadores.ver", allowed: true }] }).has("indicadores.ver"));
});

test("tempo até confirmar: agendado automaticamente não conta como confirmação humana instantânea", () => {
  const C = "55555555-5555-4555-8555-555555555555";
  // sem as colunas (migração pendente): confirmação de sempre
  assert.deepEqual(confirmacaoHumana({ confirmed_by: A, confirmed_at: "2026-12-05T20:00:00Z" }), { por: A, em: "2026-12-05T20:00:00Z" });
  // automático sem revisão: fora
  assert.equal(confirmacaoHumana({ confirmed_by: null, confirmed_at: "2026-12-05T13:01:00Z", auto_agendado: true, revisado_em: null }), null);
  // automático mantido: conta a revisão (quem e quando), não o instante da leitura nem o confirmed_by
  assert.deepEqual(confirmacaoHumana({ confirmed_by: C, confirmed_at: "2026-12-05T13:01:00Z", auto_agendado: true, revisado_em: "2026-12-06T13:00:00Z", revisado_por: B }),
    { por: B, em: "2026-12-06T13:00:00Z" });

  const base = entrada();
  const e = { ...base, confirmados: [
    ...base.confirmados,
    { confirmed_by: null, confirmed_at: "2026-12-05T13:01:00Z", pub_created_at: "2026-12-05T13:00:00Z", tribunal: "TJSP", auto_agendado: true, revisado_em: null },
    { confirmed_by: B, confirmed_at: "2026-12-09T13:01:00Z", pub_created_at: "2026-12-09T13:00:00Z", tribunal: "TRT2", auto_agendado: true, revisado_em: "2026-12-09T15:00:00Z", revisado_por: B },
  ] };
  const d = calcularIndicadores(e);
  assert.equal(d.confirmacao.qtd, 3); // 7 h, 24 h e a revisão de 2 h; o não revisado fica de fora
  assert.equal(d.confirmacao.mediana_h, 7);
  assert.equal(d.confirmacaoPorPessoa.find((p) => p.user_id === null), undefined); // nada de "confirmado por ninguém em 0 h"
  assert.equal(d.confirmacaoPorPessoa.find((p) => p.user_id === B)?.qtd, 1);
  assert.equal(calcularIndicadores({ ...e, pessoa: B }).confirmacao.qtd, 1);
});
