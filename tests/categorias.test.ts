import { test } from "node:test";
import assert from "node:assert/strict";
import { categoriaPeloTipo, refinarCategoria, isCategoriaFina, categoriaPelaLeitura } from "../src/lib/prazos.ts";

test("categoria fina pelo tipo de documento do DJEN", () => {
  assert.equal(categoriaPeloTipo("Intimação", "Sentença"), "sentenca");
  assert.equal(categoriaPeloTipo("Intimação", "Acórdão"), "acordao");
  assert.equal(categoriaPeloTipo("Intimação", "Decisão"), "decisao");
  assert.equal(categoriaPeloTipo("Intimação", "Despacho"), "despacho");
  assert.equal(categoriaPeloTipo("Citação", "Decisão"), "citacao");
  assert.equal(categoriaPeloTipo("Edital", null), "edital");
  assert.equal(categoriaPeloTipo("Intimação", "Certidão"), null);
  assert.equal(categoriaPeloTipo(null, null), null);
});

test("refinar categoria só onde faz sentido", () => {
  assert.equal(refinarCategoria("leia_decida", "sentenca"), "sentenca");
  assert.equal(refinarCategoria("leia_decida", "despacho"), "despacho");
  assert.equal(refinarCategoria("prazo", "acordao"), "acordao");
  // despacho com prazo continua "Intimação com prazo"
  assert.equal(refinarCategoria("prazo", "despacho"), "prazo");
  // nada a fazer continua em "Só ciência"; pauta não muda
  assert.equal(refinarCategoria("so_ciencia", "sentenca"), "so_ciencia");
  assert.equal(refinarCategoria("pauta", "decisao"), "pauta");
  assert.equal(refinarCategoria("leia_decida", "xyz"), "leia_decida");
  assert.equal(refinarCategoria("leia_decida", null), "leia_decida");
});

test("categorias finas válidas e leitura continua nas 5 básicas", () => {
  assert.equal(isCategoriaFina("citacao"), true);
  assert.equal(isCategoriaFina("toString"), false);
  // o sync grava só as 5 básicas: uma sugestão fina da IA não passa direto
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: true, sugerida: "sentenca" }), "leia_decida");
  assert.equal(categoriaPelaLeitura({ temPrazo: true, exigeProvidencia: true, sugerida: "acordao" }), "prazo");
});
