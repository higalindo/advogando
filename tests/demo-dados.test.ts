import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

// dados.ts e seletores.ts importam "@/lib/..." e "@/components/demo/...": o hook resolve o alias.
apelidos();
const { montarDados } = await import("../src/components/demo/dados.ts");
const { contadores, indicadores, resumoFinanceiro, serieMensal, situacaoDoPrazo, prazosAbertos, itensDaAgenda, publicacoesParaDecidir } = await import("../src/components/demo/seletores.ts");
const { somarDias, numeroDoDiaDaSemana, dataNaConta } = await import("../src/components/demo/formato.ts");

type Dados = ReturnType<typeof montarDados>;

/** Datas de teste: dia comum, sábado, domingo, antes/dentro/depois da suspensão, virada de ano, feriado e outro ano. */
const DATAS = [
  "2026-12-07", "2026-12-05", "2026-12-06", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-28", "2027-01-01", "2027-01-04",
  "2027-01-20", "2027-01-21", "2027-01-22", "2027-02-09", "2027-03-26", "2027-04-21", "2027-07-01", "2027-11-15", "2028-02-29",
];
/** Um ano inteiro, dia a dia (para os invariantes de calendário). */
const ANO_INTEIRO = Array.from({ length: 366 }, (_, i) => somarDias("2026-12-01", i));

const fimDeSemana = (iso: string) => { const d = numeroDoDiaDaSemana(iso); return d === 0 || d === 6; };
const naSuspensao = (iso: string) => { const md = iso.slice(5); return md >= "12-20" || md <= "01-20"; };
const ids = (lista: { id: string }[]) => new Set(lista.map((x) => x.id));

/** Todos os textos (valores string, em qualquer nível) dos dados. */
function textos(valor: unknown, saida: string[] = []): string[] {
  if (typeof valor === "string") saida.push(valor);
  else if (Array.isArray(valor)) for (const v of valor) textos(v, saida);
  else if (valor && typeof valor === "object") for (const v of Object.values(valor)) textos(v, saida);
  return saida;
}

test("montarDados é determinístico para a mesma data e muda com a data", () => {
  for (const d of DATAS) assert.deepEqual(montarDados(d), montarDados(d), d);
  assert.equal(JSON.stringify(montarDados("2026-12-07")), JSON.stringify(montarDados("2026-12-07")));
  assert.notDeepEqual(montarDados("2026-12-07").prazos, montarDados("2027-03-10").prazos);
  assert.throws(() => montarDados("07/12/2026"));
});

test("os dados são serializáveis (vão do servidor para o cliente como props)", () => {
  const d = montarDados("2026-12-07");
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
  for (const t of textos(d)) assert.ok(!/\bundefined\b|\bNaN\b|Invalid Date/.test(t), t);
});

test("volume: um escritório pequeno e completo", () => {
  const d = montarDados("2026-12-07");
  assert.equal(d.equipe.length, 4);
  assert.equal(d.equipe.filter((p) => p.voce).length, 1);
  assert.equal(d.clientes.length, 8);
  assert.equal(d.processos.length, 12);
  assert.equal(d.publicacoes.length, 14);
  assert.equal(d.prazos.length, 14);
  assert.equal(d.eventos.length, 8);
  assert.equal(d.tarefas.length, 12);
  assert.equal(d.lancamentos.length, 16);
  assert.equal(d.historico.length, 6);
  assert.ok(d.andamentos.length >= 30);
  assert.ok(d.documentos.length >= 24);
});

test("ids únicos e todas as referências cruzadas existem", () => {
  for (const data of DATAS) {
    const d = montarDados(data);
    const listas = { equipe: d.equipe, clientes: d.clientes, processos: d.processos, publicacoes: d.publicacoes, prazos: d.prazos, eventos: d.eventos, tarefas: d.tarefas, lancamentos: d.lancamentos, andamentos: d.andamentos, documentos: d.documentos };
    for (const [nome, lista] of Object.entries(listas)) assert.equal(ids(lista).size, lista.length, `${data}: ids repetidos em ${nome}`);
    const pessoas = ids(d.equipe), clientes = ids(d.clientes), processos = ids(d.processos), publicacoes = ids(d.publicacoes), prazos = ids(d.prazos), eventos = ids(d.eventos);
    const existe = (conjunto: Set<string>, id: string | undefined, onde: string) => { if (id !== undefined) assert.ok(conjunto.has(id), `${data}: ${onde} aponta para ${id}, que não existe`); };

    for (const c of d.clientes) existe(pessoas, c.responsavelId, `cliente ${c.id}`);
    for (const p of d.processos) {
      assert.ok(clientes.has(p.clienteId), `${data}: processo ${p.id} sem cliente`);
      existe(pessoas, p.responsavelId, `processo ${p.id}`);
      const cliente = d.clientes.find((c) => c.id === p.clienteId)!;
      // O cliente é uma das partes, no polo indicado, e a parte contrária é a outra.
      assert.ok((p.polo === "autor" ? p.autor : p.reu).startsWith(cliente.nome), `${data}: polo do cliente em ${p.id}`);
      assert.equal(p.parteContraria, p.polo === "autor" ? p.reu : p.autor);
    }
    for (const pub of d.publicacoes) {
      assert.ok(processos.has(pub.processoId), `${data}: publicação ${pub.id} sem processo`);
      existe(prazos, pub.prazoId, `publicação ${pub.id}`);
      existe(eventos, pub.eventoId, `publicação ${pub.id}`);
      const proc = d.processos.find((p) => p.id === pub.processoId)!;
      assert.equal(pub.tribunal, proc.tribunal);
      if (pub.trecho) assert.ok(pub.texto.includes(pub.trecho), `${data}: trecho fora do texto em ${pub.id}`);
      if (pub.prazoId) assert.equal(d.prazos.find((p) => p.id === pub.prazoId)!.publicacaoId, pub.id);
      if (pub.eventoId) assert.equal(d.eventos.find((e) => e.id === pub.eventoId)!.publicacaoId, pub.id);
    }
    for (const pz of d.prazos) {
      assert.ok(processos.has(pz.processoId), `${data}: prazo ${pz.id} sem processo`);
      existe(publicacoes, pz.publicacaoId, `prazo ${pz.id}`);
      existe(pessoas, pz.responsavelId, `prazo ${pz.id}`);
      assert.equal(pz.origem, pz.publicacaoId ? "publicacao" : "manual");
      if (pz.publicacaoId) {
        const pub = d.publicacoes.find((p) => p.id === pz.publicacaoId)!;
        assert.equal(pub.processoId, pz.processoId);
        assert.equal(pub.disponibilizadaEm, pz.baseEm);
        assert.equal(pub.publicadaEm, pz.publicadaEm);
      }
    }
    for (const e of d.eventos) {
      existe(processos, e.processoId, `evento ${e.id}`);
      existe(clientes, e.clienteId, `evento ${e.id}`);
      existe(publicacoes, e.publicacaoId, `evento ${e.id}`);
      existe(pessoas, e.responsavelId, `evento ${e.id}`);
      assert.match(e.hora, /^\d{2}:\d{2}$/);
    }
    for (const t of d.tarefas) {
      existe(processos, t.processoId, `tarefa ${t.id}`);
      existe(prazos, t.prazoId, `tarefa ${t.id}`);
      existe(pessoas, t.responsavelId, `tarefa ${t.id}`);
      if (t.prazoId) {
        const pz = d.prazos.find((p) => p.id === t.prazoId)!;
        assert.equal(pz.processoId, t.processoId);
        // Cartão de prazo cumprido está em "Concluído"; de prazo aberto, não.
        assert.equal(t.coluna === "concluido", pz.status === "concluido", `${data}: coluna do cartão ${t.id}`);
      }
    }
    for (const l of d.lancamentos) {
      existe(clientes, l.clienteId, `lançamento ${l.id}`);
      existe(processos, l.processoId, `lançamento ${l.id}`);
      if (l.processoId && l.clienteId) assert.equal(d.processos.find((p) => p.id === l.processoId)!.clienteId, l.clienteId);
      assert.ok(Number.isInteger(l.valor) && l.valor > 0);
      assert.equal(l.status === "pago", l.pagoEm !== undefined);
      if (l.pagoEm) assert.ok(l.pagoEm <= d.hoje, `${data}: pagamento no futuro em ${l.id}`);
    }
    for (const a of d.andamentos) { existe(processos, a.processoId, `andamento ${a.id}`); existe(publicacoes, a.publicacaoId, `andamento ${a.id}`); assert.ok(a.data <= d.hoje); }
    for (const doc of d.documentos) { existe(processos, doc.processoId, `documento ${doc.id}`); existe(pessoas, doc.autorId, `documento ${doc.id}`); assert.ok(doc.data <= d.hoje); }
    // Todo cliente tem processo e todo processo ativo tem ao menos um andamento.
    for (const c of d.clientes) assert.ok(d.processos.some((p) => p.clienteId === c.id), `${data}: cliente ${c.id} sem processo`);
    for (const p of d.processos) assert.equal(p.ultimoAndamentoEm, d.andamentos.find((a) => a.processoId === p.id)!.data);
  }
});

test("nenhum texto tem CPF, CNPJ, e-mail ou telefone; os números de processo seguem o padrão CNJ", () => {
  const CPF = /\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b/;
  const CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\/\d{4}-?\d{2}\b/;
  const ONZE_OU_CATORZE_DIGITOS = /(?<![\d.-])(\d{11}|\d{14})(?![\d.-])/;
  const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
  const TELEFONE = /\(\d{2}\)\s?\d{4,5}-?\d{4}|\b9?\d{4}-\d{4}\b/;
  const CNJ = /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/;
  for (const data of DATAS) {
    const d = montarDados(data);
    const numeros = new Set(d.processos.map((p) => p.cnj));
    assert.equal(numeros.size, d.processos.length, `${data}: CNJ repetido`);
    for (const n of numeros) assert.match(n, CNJ);
    for (const original of textos(d)) {
      // Os números CNJ têm o próprio formato; tira antes de procurar documento.
      const t = original.replace(/\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g, "");
      assert.ok(!CPF.test(t), `${data}: parece CPF: ${original}`);
      assert.ok(!CNPJ.test(t), `${data}: parece CNPJ: ${original}`);
      assert.ok(!ONZE_OU_CATORZE_DIGITOS.test(t), `${data}: sequência de dígitos de documento: ${original}`);
      assert.ok(!EMAIL.test(t), `${data}: parece e-mail: ${original}`);
      assert.ok(!TELEFONE.test(t), `${data}: parece telefone: ${original}`);
      assert.ok(!/\b(CPF|CNPJ|RG)\b/.test(t), `${data}: cita documento: ${original}`);
    }
  }
});

test("datas fatais: nunca em fim de semana, feriado ou entre 20/12 e 20/01, e a conta bate", () => {
  for (const data of [...DATAS, ...ANO_INTEIRO]) {
    const d = montarDados(data);
    for (const pz of d.prazos) {
      const onde = `${data} ${pz.id}`;
      const federal = d.processos.find((p) => p.id === pz.processoId)!.tribunal.startsWith("TRF");
      const feriados = new Set(d.feriados.filter((f) => f.escopo === "NACIONAL" || federal).map((f) => f.dia));
      const semExpediente = (iso: string) => fimDeSemana(iso) || feriados.has(iso);
      const conta = (iso: string) => !semExpediente(iso) && !naSuspensao(iso);

      for (const [nome, dia] of [["data fatal", pz.dataFatal], ["dia 1", pz.inicioEm], ["meta interna", pz.metaInterna]] as const) {
        assert.ok(!fimDeSemana(dia), `${onde}: ${nome} em fim de semana (${dia})`);
        assert.ok(!naSuspensao(dia), `${onde}: ${nome} na suspensão de 20/12 a 20/01 (${dia})`);
        assert.ok(!feriados.has(dia), `${onde}: ${nome} em feriado (${dia})`);
      }
      // Conta refeita aqui, sem o motor: publicação = 1º dia com expediente depois da base; dia 1 = 1º dia que
      // conta depois da publicação; a data fatal é o N-ésimo dia que conta.
      assert.ok(pz.baseEm <= d.hoje, `${onde}: disponibilização no futuro (${pz.baseEm})`);
      let publicacao = somarDias(pz.baseEm, 1);
      while (semExpediente(publicacao)) publicacao = somarDias(publicacao, 1);
      assert.equal(pz.publicadaEm, publicacao, `${onde}: publicação`);
      let dia = publicacao, contados = 0, primeiro = "";
      while (contados < pz.dias) { dia = somarDias(dia, 1); if (conta(dia)) { contados++; if (!primeiro) primeiro = dia; } }
      assert.equal(pz.inicioEm, primeiro, `${onde}: dia 1`);
      assert.equal(pz.dataFatal, dia, `${onde}: data fatal`);
      assert.ok(pz.metaInterna <= pz.dataFatal && pz.metaInterna >= pz.inicioEm, `${onde}: meta interna fora do prazo`);

      // A conta mostrada na tela termina na mesma data fatal.
      const destaque = pz.conta.filter((l) => l.destaque);
      assert.equal(destaque.length, 1, `${onde}: linha de destaque`);
      assert.equal(destaque[0].valor, dataNaConta(pz.dataFatal), `${onde}: a conta não bate com a data fatal`);
      assert.equal(destaque[0].rotulo, `Dia ${pz.dias} · data fatal`);
      assert.equal(pz.conta[0].valor, dataNaConta(pz.baseEm));
      assert.ok(pz.resumoDaConta.includes(pz.dataFatal.split("-").reverse().join("/")), `${onde}: resumo da conta`);
      // Linha da suspensão aparece se, e só se, a contagem atravessa 20/12 a 20/01.
      let atravessa = false;
      for (let x = pz.inicioEm; x <= pz.dataFatal; x = somarDias(x, 1)) if (naSuspensao(x)) { atravessa = true; break; }
      if (!atravessa) for (let x = somarDias(pz.publicadaEm, 1); x < pz.inicioEm; x = somarDias(x, 1)) if (naSuspensao(x)) { atravessa = true; break; }
      assert.equal(pz.conta.some((l) => l.rotulo.includes("suspensão")), atravessa, `${onde}: linha da suspensão`);

      if (pz.status === "concluido") assert.ok(pz.concluidoEm && pz.concluidoEm <= pz.dataFatal && pz.concluidoEm <= d.hoje, `${onde}: conclusão`);
      else assert.ok(pz.dataFatal >= d.hoje, `${onde}: prazo aberto já vencido`);
    }
    // Publicações: disponibilizadas em dia de expediente, nunca no futuro.
    const nacionais = new Set(d.feriados.filter((f) => f.escopo === "NACIONAL").map((f) => f.dia));
    for (const pub of d.publicacoes) {
      assert.ok(pub.disponibilizadaEm <= d.hoje, `${data} ${pub.id}: disponibilizada no futuro`);
      assert.ok(!fimDeSemana(pub.disponibilizadaEm) && !nacionais.has(pub.disponibilizadaEm), `${data} ${pub.id}: disponibilizada sem expediente`);
      assert.ok(pub.publicadaEm > pub.disponibilizadaEm);
      // No recesso forense (20/12 a 06/01) o DJEN não publica atos.
      const md = pub.disponibilizadaEm.slice(5);
      assert.ok(!(md >= "12-20" || md <= "01-06"), `${data} ${pub.id}: disponibilizada no recesso (${pub.disponibilizadaEm})`);
    }
    // O cartão de um prazo nunca nasce antes da disponibilização que abriu o prazo.
    for (const t of d.tarefas) {
      if (!t.prazoId) continue;
      const pz = d.prazos.find((p) => p.id === t.prazoId)!;
      assert.ok(t.criadaEm >= pz.baseEm && t.criadaEm <= d.hoje, `${data} ${t.id}: criada em ${t.criadaEm}, prazo aberto em ${pz.baseEm}`);
    }
    // Atos do tribunal (distribuição e andamentos) caem em dia de expediente.
    for (const p of d.processos) assert.ok(!fimDeSemana(p.distribuidoEm) && !nacionais.has(p.distribuidoEm), `${data} ${p.id}: distribuído sem expediente`);
    for (const a of d.andamentos) {
      if (a.origem === "tribunal") assert.ok(!fimDeSemana(a.data) && !nacionais.has(a.data), `${data} ${a.id}: "${a.titulo}" sem expediente (${a.data})`);
    }
    // Custas do processo 1: baixa do prazo, pagamento e comprovante no mesmo dia.
    const custas = d.prazos.find((p) => p.publicacaoId === "pub-13")!;
    const despesa = d.lancamentos.find((l) => l.tipo === "despesa" && l.categoria === "Custas processuais")!;
    const comprovante = d.documentos.find((x) => x.nome.startsWith("Comprovante das custas"))!;
    assert.equal(despesa.pagoEm, custas.concluidoEm, `${data}: custas pagas em outro dia`);
    assert.equal(comprovante.data, custas.concluidoEm, `${data}: comprovante em outro dia`);
    // Processo 11: sentença, apelação e só então a intimação para contrarrazões.
    const doOnze = d.andamentos.filter((a) => a.processoId === "proc-11");
    const quando = (trecho: string) => doOnze.find((a) => a.titulo.includes(trecho))!.data;
    assert.ok(quando("Sentença de procedência") < quando("Apelação interposta") && quando("Apelação interposta") < quando("Publicação no DJEN"), `${data}: ordem do processo 11`);
    // Audiências, perícias e sessões: em dia útil forense, de hoje em diante e fora da suspensão.
    for (const e of d.eventos) {
      assert.ok(e.data >= d.hoje, `${data} ${e.id}: evento no passado`);
      assert.ok(!fimDeSemana(e.data) && !nacionais.has(e.data), `${data} ${e.id}: evento sem expediente`);
      if (e.tipo === "audiencia" || e.tipo === "pericia" || e.tipo === "sessao") assert.ok(!naSuspensao(e.data), `${data} ${e.id}: audiência na suspensão`);
    }
  }
});

test("os números batem entre as telas (seletores)", () => {
  for (const data of DATAS) {
    const d: Dados = montarDados(data);
    const n = contadores(d);
    const ind = indicadores(d);
    const fin = resumoFinanceiro(d);
    assert.equal(n.publicacoes, d.publicacoes.filter((p) => !p.lida).length);
    assert.equal(n.publicacoes, ind.publicacoesNaoLidas);
    assert.equal(n.hoje, ind.prazosAConfirmar);
    assert.equal(n.financeiro, fin.quantidadeAtrasada);
    assert.equal(ind.prazosAbertos, prazosAbertos(d).length);
    assert.equal(ind.prazosAbertos + ind.prazosConcluidos, d.prazos.length);
    assert.equal(ind.prazosAConfirmar + ind.prazosConfirmados, ind.prazosAbertos);
    assert.equal(ind.cumpridosNoPrazo, 1);
    assert.equal(ind.tarefasAbertas + ind.tarefasConcluidas, d.tarefas.length);
    assert.equal(ind.cargaDaEquipe.reduce((s, c) => s + c.prazos, 0), ind.prazosAbertos);
    assert.equal(ind.cargaDaEquipe.reduce((s, c) => s + c.tarefas, 0), ind.tarefasAbertas);
    assert.equal(ind.processosPorArea.reduce((s, a) => s + a.quantidade, 0), ind.processosAtivos);
    assert.deepEqual(ind.financeiro, fin);
    assert.equal(fin.saldoDoMes, fin.recebidoNoMes - fin.despesasDoMes);
    assert.ok(fin.atrasado > 0 && fin.atrasado < fin.aReceber);
    assert.equal(itensDaAgenda(d).length, d.prazos.length + d.eventos.length);

    // Série: seis meses fechados e consecutivos antes do mês de hoje + o mês atual, que bate com o financeiro.
    const serie = serieMensal(d);
    assert.equal(serie.length, 7);
    assert.equal(serie[6].mes, data.slice(0, 7));
    for (let i = 1; i < serie.length; i++) {
      const [a, m] = serie[i - 1].mes.split("-").map(Number);
      assert.equal(serie[i].mes, m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`);
    }
    assert.equal(serie[6].receita, fin.recebidoNoMes);
    assert.equal(serie[6].despesa, fin.despesasDoMes);
    for (const mes of serie.slice(0, 6)) {
      const pagos = d.lancamentos.filter((l) => l.pagoEm?.slice(0, 7) === mes.mes);
      assert.ok(mes.receita >= pagos.filter((l) => l.tipo === "receita").reduce((s, l) => s + l.valor, 0));
      assert.ok(mes.despesa >= pagos.filter((l) => l.tipo === "despesa").reduce((s, l) => s + l.valor, 0));
      assert.ok(mes.publicacoes >= d.publicacoes.filter((p) => p.disponibilizadaEm.slice(0, 7) === mes.mes).length);
      // "Processos novos" bate com as datas de distribuição da tela Processos.
      assert.equal(mes.processosNovos, d.processos.filter((p) => p.distribuidoEm.slice(0, 7) === mes.mes).length);
    }
    // "Para ler e decidir": não lidas sem prazo em andamento (o mesmo critério no Hoje e em Publicações).
    for (const pub of publicacoesParaDecidir(d)) {
      assert.ok(!pub.lida);
      assert.ok(!d.prazos.some((p) => p.publicacaoId === pub.id && p.status !== "concluido"));
    }
    // Situação dos prazos: os concluídos dizem "concluído"; os abertos nunca aparecem como vencidos.
    for (const pz of d.prazos) {
      const s = situacaoDoPrazo(d, pz);
      if (pz.status === "concluido") assert.match(s.texto, /^concluído em \d{2}\/\d{2}$/);
      else assert.ok(!s.texto.startsWith("venceu"), `${data} ${pz.id}: ${s.texto}`);
    }
  }
});

test("num dia útil comum há o que fazer hoje: prazo vencendo, publicações novas e prazos a confirmar", () => {
  const d = montarDados("2026-12-07"); // segunda-feira
  assert.equal(d.prazos.filter((p) => p.status === "confirmado" && p.dataFatal === d.hoje).length, 1);
  assert.equal(situacaoDoPrazo(d, d.prazos.find((p) => p.dataFatal === d.hoje)!).texto, "vence hoje");
  assert.equal(d.publicacoes.filter((p) => !p.lida).length, 7);
  assert.equal(d.prazos.filter((p) => p.status === "sugerido").length, 5);
  assert.equal(d.prazos.filter((p) => p.status === "concluido").length, 2);
  assert.ok(d.publicacoes.some((p) => p.disponibilizadaEm === d.hoje));
  assert.ok(d.eventos.some((e) => e.data === d.hoje));
  assert.equal(d.eventos.filter((e) => e.status === "sugerido").length, 1);
  assert.deepEqual(publicacoesParaDecidir(d).map((p) => p.id), ["pub-03", "pub-06"]);
  // Prazo lançado à mão: a data informada é a da disponibilização no DJEN.
  assert.equal(d.prazos.find((p) => p.origem === "manual")!.conta[0].rotulo, "Disponibilização no DJEN (informada à mão)");
  // A réplica disponibilizada em 07/12/2026 atravessa a suspensão: 8 dias até 18/12 e o 15º em 29/01/2027.
  const replica = d.prazos.find((p) => p.publicacaoId === "pub-01")!;
  assert.equal(replica.baseEm, "2026-12-07");
  assert.equal(replica.inicioEm, "2026-12-09");
  assert.equal(replica.dataFatal, "2027-01-29");
  assert.ok(replica.conta.some((l) => l.rotulo === "Fora da conta: suspensão (CPC, art. 220)" && l.valor === "20/12 a 20/01"));
  // O processo do TRF conta com os feriados da Justiça Federal (08/12, Dia da Justiça, fica fora).
  const agravo = d.prazos.find((p) => p.publicacaoId === "pub-04")!;
  assert.equal(agravo.baseEm, "2026-12-04");
  assert.equal(agravo.publicadaEm, "2026-12-07");
  assert.equal(agravo.inicioEm, "2026-12-09");
  assert.ok(agravo.conta.some((l) => l.valor.includes("Dia da Justiça")));
});
