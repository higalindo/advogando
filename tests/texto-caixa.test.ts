import { test } from "node:test";
import assert from "node:assert/strict";
import { corrigirCaixaAlta } from "../src/lib/texto-caixa.ts";

test("caixa alta do DJEN com acento minúsculo vira toda maiúscula", () => {
  assert.equal(corrigirCaixaAlta("AçãO TRABALHISTA - RITO SUMARíSSIMO"), "AÇÃO TRABALHISTA - RITO SUMARÍSSIMO");
  assert.equal(corrigirCaixaAlta("APELAçãO CíVEL"), "APELAÇÃO CÍVEL");
  assert.equal(corrigirCaixaAlta("EXECUçãO FISCAL"), "EXECUÇÃO FISCAL");
});

test("texto normal fica como está", () => {
  assert.equal(corrigirCaixaAlta("Ação Trabalhista - Rito Sumaríssimo"), "Ação Trabalhista - Rito Sumaríssimo");
  assert.equal(corrigirCaixaAlta("PROCEDIMENTO COMUM CÍVEL"), "PROCEDIMENTO COMUM CÍVEL");
  assert.equal(corrigirCaixaAlta("1ª Vara do Trabalho"), "1ª Vara do Trabalho");
  assert.equal(corrigirCaixaAlta(null), null);
  assert.equal(corrigirCaixaAlta(""), "");
});
