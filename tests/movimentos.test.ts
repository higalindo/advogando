import { test } from "node:test";
import assert from "node:assert/strict";
import { classificarMovimento, contarPorTipo, movimentoPrincipal, type TipoMovimento } from "../src/lib/movimentos.ts";

// Nomes reais de movimentos como vêm do DataJud (TPU do CNJ, com a grafia dos tribunais)
const casos: [string, number | null, TipoMovimento, string?][] = [
  ["Proferido despacho de mero expediente", 11010, "despacho"],
  ["Mero expediente", 11010, "despacho"],
  ["Despacho", 11009, "despacho"],
  ["Conclusos para decisão", 51, "outro"],
  ["Conclusos para despacho", 51, "outro"],
  ["Conclusão", 51, "outro"],
  ["Concedida a Antecipação de tutela", 332, "decisao"],
  ["Não Concedida a Medida Liminar", 792, "decisao"],
  ["Decisão", 3, "decisao"],
  ["Recebido o recurso Com efeito suspensivo", 12166, "decisao"],
  ["Recebidos os autos", 132, "outro"],
  ["Julgado procedente o pedido", 219, "sentenca"],
  ["Procedência", 219, "sentenca"],
  ["Improcedência", 220, "sentenca"],
  ["Procedência em Parte", 221, "sentenca"],
  ["Homologada a Transação", 466, "sentenca"],
  ["Extinto o processo por ausência das condições da ação", 220, "sentenca"],
  ["Extinção da execução ou do cumprimento da sentença", 196, "sentenca"],
  ["Audiência Conciliação designada", 970, "audiencia"],
  ["Audiência de instrução e julgamento realizada", 970, "audiencia"],
  ["Designada audiência de conciliação", null, "audiencia"],
  ["Expedição de intimação", 60, "intimacao"],
  ["Expedida/certificada a intimação eletrônica", 12265, "intimacao"],
  ["Confirmada a intimação eletrônica", 12266, "intimacao"],
  ["Expedição de Certidão", 60, "outro"],
  ["Juntada de Petição de contestação", 85, "juntada"],
  ["Juntada de Documento", 581, "juntada"],
  ["Juntada de ata de audiência", 581, "juntada"],
  ["Publicado Despacho em 12/05/2023", 92, "publicacao"],
  ["Disponibilizado no DJ Eletrônico em 10/05/2023", 1061, "publicacao"],
  ["Decorrido prazo de JOÃO DA SILVA em 15/05/2023", 1051, "outro"],
  ["Remetidos os Autos (em grau de recurso) para Tribunal de Justiça", 123, "outro"],
  ["Distribuído por sorteio", 26, "outro"],
  ["Transitado em Julgado em 20/06/2023", 848, "outro"],
  ["Ato ordinatório praticado", 11383, "outro"],
  ["Arquivado Definitivamente", 246, "outro"],
  ["Evoluída a classe de Procedimento Comum Cível para Cumprimento de sentença", 14739, "outro"],
];

test("classifica nomes reais de movimentos da TPU", () => {
  for (const [nome, codigo, esperado] of casos) {
    assert.equal(classificarMovimento({ nome, codigo }), esperado, nome);
  }
});

test("código conhecido decide quando o nome não ajuda", () => {
  assert.equal(classificarMovimento({ nome: "Movimento 11010", codigo: 11010 }), "despacho");
  assert.equal(classificarMovimento({ nome: "Movimento 970", codigo: "970" }), "audiencia");
  assert.equal(classificarMovimento({ nome: "Movimento 999999", codigo: 999999 }), "outro");
});

test("expedição de documento: o tipo vem do complemento", () => {
  assert.equal(classificarMovimento({ nome: "Expedição de documento", codigo: 60, descricao: "Expedição de documento (Intimação)" }), "intimacao");
  assert.equal(classificarMovimento({ nome: "Expedição de documento", codigo: 60, descricao: "Expedição de documento (Mandado de citação)" }), "intimacao");
  assert.equal(classificarMovimento({ nome: "Expedição de documento", codigo: 60, descricao: "Expedição de documento (Ofício)" }), "outro");
});

test("julgamento em 2º grau é decisão (acórdão), em 1º grau é sentença", () => {
  assert.equal(classificarMovimento({ nome: "Julgamento", codigo: 193, grau: "G1" }), "sentenca");
  assert.equal(classificarMovimento({ nome: "Julgamento", codigo: 193, grau: "G2" }), "decisao");
  assert.equal(classificarMovimento({ nome: "Procedência", codigo: 219, grau: "JE" }), "sentenca");
  assert.equal(classificarMovimento({ nome: "Conhecido o recurso de parte e provido", codigo: 237, grau: "G2" }), "decisao");
});

test("palavras no meio do nome e nos complementos", () => {
  assert.equal(classificarMovimento({ nome: "Cancelada a audiência" }), "audiencia");
  assert.equal(classificarMovimento({ nome: "Realizada sessão", descricao: "Realizada sessão (audiência de mediação)" }), "audiencia");
  assert.equal(classificarMovimento({ nome: "" }), "outro");
  assert.equal(classificarMovimento({}), "outro");
});

test("acentos e maiúsculas não atrapalham", () => {
  assert.equal(classificarMovimento({ nome: "DECISÃO" }), "decisao");
  assert.equal(classificarMovimento({ nome: "  sentença   proferida " }), "sentenca");
  assert.equal(classificarMovimento({ nome: "Audiencia de conciliacao" }), "audiencia");
});

test("contagem por tipo segue a ordem fixa e só traz os presentes", () => {
  assert.deepEqual(contarPorTipo(["juntada", "despacho", "juntada", "outro"]), [
    { tipo: "despacho", n: 1 }, { tipo: "juntada", n: 2 }, { tipo: "outro", n: 1 },
  ]);
  assert.deepEqual(contarPorTipo([]), []);
});

test("principal: atos do juiz, audiência e intimação", () => {
  assert.equal(movimentoPrincipal("sentenca"), true);
  assert.equal(movimentoPrincipal("intimacao"), true);
  assert.equal(movimentoPrincipal("juntada"), false);
  assert.equal(movimentoPrincipal("outro"), false);
});
