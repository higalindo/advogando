import { test } from "node:test";
import assert from "node:assert/strict";
import { abaDaSituacao, catDaCategoria, passouRecesso, baseLegalDoPasso, refinarPeloTexto } from "../src/app/app/(shell)/publicacoes/_lib/paridade.ts";
import { CATEGORIA_ORDEM, CATEGORIAS, isCategoria, categoriaLegada, CATEGORIAS_LEGADAS } from "../src/app/app/(shell)/publicacoes/_lib/categorias.ts";

test("aliases de URL: ?situacao= e ?categoria=", () => {
  assert.equal(abaDaSituacao("awareness"), "ciencia");
  assert.equal(abaDaSituacao("confirmed"), "confirmadas");
  assert.equal(abaDaSituacao("archived"), "arquivadas");
  assert.equal(abaDaSituacao("dismissed"), "descartadas");
  assert.equal(abaDaSituacao("xyz"), "");
  assert.equal(abaDaSituacao(""), "");
  assert.equal(catDaCategoria("prazo"), "prazo");
  assert.equal(catDaCategoria("Pagamento e valores"), "pagamento");
  assert.equal(catDaCategoria("audiência-cancelada"), "audiencia_cancelada");
  assert.equal(catDaCategoria("toString"), "");
  // todo alias aponta para uma categoria válida
  for (const v of ["prazo", "decisao", "audiencia", "pauta", "citacao", "pagamento", "nao_publicado", "so_ciencia", "leia_decida", "audiencia_cancelada"]) {
    assert.ok(isCategoria(catDaCategoria(v)), v);
  }
});

test("depois do recesso", () => {
  assert.equal(passouRecesso("2026-12-10", "2027-01-25"), true);
  assert.equal(passouRecesso("2026-11-03", "2026-11-24"), false);
  // vence dentro do recesso (prazo manual): não diz "depois"
  assert.equal(passouRecesso("2026-12-10", "2027-01-10"), false);
  // começa no recesso e vence depois
  assert.equal(passouRecesso("2027-01-05", "2027-02-10"), true);
  assert.equal(passouRecesso(null, "2027-02-10"), false);
  assert.equal(passouRecesso("2027-02-10", "2027-01-10"), false);
});

test("base legal por passo", () => {
  assert.match(baseLegalDoPasso({ label: "Disponibilização no DJEN", kind: "marco" }, "uteis")!, /455\/2022/);
  assert.match(baseLegalDoPasso({ label: "Considera-se publicada", kind: "marco" }, "uteis")!, /224, §2º/);
  assert.match(baseLegalDoPasso({ label: "Dia 1", kind: "contado" }, "uteis")!, /224, §3º/);
  assert.equal(baseLegalDoPasso({ label: "Dia 7", kind: "contado" }, "uteis"), "CPC art. 219");
  assert.equal(baseLegalDoPasso({ label: "Não conta", detail: "recesso forense (CPC art. 220, 20/12 a 20/01)", kind: "pulado" }, "uteis"), "CPC art. 220");
  assert.equal(baseLegalDoPasso({ label: "Não conta", detail: "sábado", kind: "pulado" }, "uteis"), "CPC art. 216");
  assert.match(baseLegalDoPasso({ label: "Vencimento", kind: "vencimento" }, "uteis")!, /213/);
});

test("refino da categoria pelo texto", () => {
  assert.equal(refinarPeloTexto("pauta", "Fica designada audiência de conciliação para 10/03/2027"), "audiencia");
  assert.equal(refinarPeloTexto("pauta", "Incluído em pauta de julgamento da sessão virtual"), "pauta");
  assert.equal(refinarPeloTexto("so_ciencia", "A audiência designada fica cancelada"), "audiencia_cancelada");
  assert.equal(refinarPeloTexto("leia_decida", "Expeça-se alvará de levantamento em favor do autor"), "pagamento");
  assert.equal(refinarPeloTexto("pauta", "Expeça-se alvará"), "pauta");
  // "prazo" e atos não mudam
  assert.equal(refinarPeloTexto("prazo", "audiência designada"), "prazo");
  assert.equal(refinarPeloTexto("sentenca", "alvará"), "sentenca");
  assert.equal(refinarPeloTexto(null, "audiência"), null);
});

test("categorias da caixa", () => {
  for (const c of ["audiencia", "pauta", "pagamento", "nao_publicado", "audiencia_cancelada"]) assert.ok(isCategoria(c), c);
  for (const c of CATEGORIA_ORDEM) {
    assert.ok(CATEGORIAS[c]?.label, c);
    assert.ok(CATEGORIAS_LEGADAS.includes(categoriaLegada(c)), c);
  }
  assert.equal(new Set(CATEGORIA_ORDEM).size, CATEGORIA_ORDEM.length);
  assert.equal(CATEGORIAS.pauta.label, "Pauta de julgamento");
});
