import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const { datajudAlias } = await import("../src/lib/datajud.ts");

// Lista oficial (datajud-wiki.cnj.jus.br/api-publica/endpoints, consultada em 07/12/2026): 91 índices.
const OFICIAIS = "trf1 tst tse stj stm trf2 trf3 trf4 trf5 trf6 tjac tjal tjam tjap tjba tjce tjdft tjes tjgo tjma tjmg tjms tjmt tjpa tjpb tjpe tjpi tjpr tjrj tjrn tjro tjrr tjrs tjsc tjse tjsp tjto trt1 trt2 trt3 trt4 trt5 trt6 trt7 trt8 trt9 trt10 trt11 trt12 trt13 trt14 trt15 trt16 trt17 trt18 trt19 trt20 trt21 trt22 trt23 trt24 tre-ac tre-al tre-am tre-ap tre-ba tre-ce tre-dft tre-es tre-go tre-ma tre-mg tre-ms tre-mt tre-pa tre-pb tre-pe tre-pi tre-pr tre-rj tre-rn tre-ro tre-rr tre-rs tre-sc tre-se tre-sp tre-to tjmmg tjmrs tjmsp".split(" ");

test("todos os 91 índices oficiais do DataJud são reconhecidos", () => {
  assert.equal(OFICIAIS.length, 91);
  for (const a of OFICIAIS) assert.equal(datajudAlias(a.toUpperCase()), a, a);
});

test("Distrito Federal usa dft", () => {
  assert.equal(datajudAlias("TJDF"), "tjdft");
  assert.equal(datajudAlias("TRE-DF"), "tre-dft");
  assert.equal(datajudAlias("STF"), null);
});
