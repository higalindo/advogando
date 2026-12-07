/**
 * Extensão do Chrome (extensao/): regras puras da extensão (nucleo.js) e a conferência, no painel, do que ela
 * entrega ao diálogo "Colar intimação" (lerEnvioDaExtensao). As duas pontas precisam concordar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const nucleo = await import("../extensao/nucleo.js");
const { lerEnvioDaExtensao, EXTENSAO_VALIDADE_MS, limparTextoColado, FONTES_EXTERNAS } = await import("../src/lib/intimacao-externa.ts");
const { isValidCNJ } = await import("../src/lib/cnj.ts");

const NUM = "0001234-71.2024.8.26.0100";
const TEXTO = `PODER JUDICIÁRIO\nProcesso ${NUM}\nIntime-se a parte autora para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.`;

test("detectarFonte olha só o host", () => {
  assert.equal(nucleo.detectarFonte("https://pje.tjmg.jus.br/pje/Painel"), "pje");
  assert.equal(nucleo.detectarFonte("https://pje1g.trf3.jus.br/x"), "pje");
  assert.equal(nucleo.detectarFonte("https://eproc1g.tjrs.jus.br/eproc/"), "eproc");
  assert.equal(nucleo.detectarFonte("https://esaj.tjsp.jus.br/cpopg/"), "esaj");
  assert.equal(nucleo.detectarFonte("https://projudi.tjpr.jus.br/"), "projudi");
  assert.equal(nucleo.detectarFonte("https://domicilio-eletronico.pdpj.jus.br/"), "domicilio");
  assert.equal(nucleo.detectarFonte("https://dje.tjsp.jus.br/cdje/"), "diario");
  assert.equal(nucleo.detectarFonte("https://exemplo.com.br/?sistema=pje"), "outro");
  assert.equal(nucleo.detectarFonte("lixo"), "outro");
});

test("fontes da extensão são as mesmas do painel", () => {
  assert.deepEqual(nucleo.FONTES.map((f: { v: string }) => f.v), FONTES_EXTERNAS.map((f) => f.v));
});

test("CNJ: mesma validação do painel e números achados no texto", () => {
  for (const n of [NUM, "0001234-72.2024.8.26.0100", "5001234-12.2023.4.03.6100"]) assert.equal(nucleo.cnjValido(n), isValidCNJ(n), n);
  assert.deepEqual(nucleo.numerosNoTexto(`a ${NUM} b 0001234-72.2024.8.26.0100 c ${NUM.replace(/\D/g, "")}`), [NUM]);
});

test("limparTexto igual ao do painel", () => {
  const sujo = "A\r\n\r\n\r\n\r\nB   C​\t\n";
  assert.equal(nucleo.limparTexto(sujo), limparTextoColado(sujo));
});

test("montarEnvio: texto curto recusado, número inválido descartado, página vira host", () => {
  assert.equal(nucleo.montarEnvio({ tipo: "texto", texto: "curto", fonte: "pje" }).ok, false);
  const r = nucleo.montarEnvio({ tipo: "texto", texto: TEXTO, fonte: "xyz", numero: "0001234-72.2024.8.26.0100", pagina: "https://pje.tjsp.jus.br/a?cpf=123" }, 1000);
  assert.equal(r.ok, true);
  assert.equal(r.dados.fonte, "outro");
  assert.equal(r.dados.numero, "");
  assert.equal(r.dados.pagina, "pje.tjsp.jus.br");
  assert.equal(r.dados.criadoEm, 1000);
});

test("ida e volta: o que a extensão monta, o painel aceita", () => {
  const agora = 5_000_000;
  const r = nucleo.montarEnvio({ tipo: "texto", texto: TEXTO, fonte: "esaj", numero: NUM, pagina: "https://esaj.tjsp.jus.br/x" }, agora);
  const env = lerEnvioDaExtensao(JSON.parse(JSON.stringify(r.dados)), agora + 1000);
  assert.ok(env && env.tipo === "texto");
  assert.equal(env.fonte, "esaj");
  assert.equal(env.numero, NUM);
  assert.equal(env.pagina, "esaj.tjsp.jus.br");
  assert.match(env.texto, /15 \(quinze\) dias/);
});

test("painel recusa envio vencido, de outra versão ou malformado", () => {
  const agora = 9_000_000;
  const { dados } = nucleo.montarEnvio({ tipo: "texto", texto: TEXTO, fonte: "pje" }, agora);
  assert.equal(lerEnvioDaExtensao(dados, agora + EXTENSAO_VALIDADE_MS + 1), null);
  assert.equal(lerEnvioDaExtensao({ ...dados, versao: 2 }, agora), null);
  assert.equal(lerEnvioDaExtensao({ ...dados, tipo: "html" }, agora), null);
  assert.equal(lerEnvioDaExtensao(null, agora), null);
  assert.equal(lerEnvioDaExtensao("x", agora), null);
  assert.equal(lerEnvioDaExtensao({ ...dados, pagina: "javascript:alert(1)" }, agora)?.pagina, "");
});

test("PDF: base64 válido com cabeçalho %PDF-, nome limpo", () => {
  const agora = 1_000_000;
  const pdf = Buffer.from("%PDF-1.4\n%fake\n").toString("base64");
  const { dados } = nucleo.montarEnvio({ tipo: "pdf", pdf: { nome: "../../Intimação <x>.PDF", base64: pdf }, fonte: "pje" }, agora);
  const env = lerEnvioDaExtensao(dados, agora);
  assert.ok(env && env.tipo === "pdf");
  assert.equal(env.pdf.nome, "Intimação x.pdf");
  assert.equal(String.fromCharCode(...env.pdf.bytes.subarray(0, 5)), "%PDF-");
  const naoPdf = Buffer.from("<html>oi</html>").toString("base64");
  assert.equal(lerEnvioDaExtensao({ ...dados, pdf: { nome: "a.pdf", base64: naoPdf } }, agora), null);
  assert.equal(lerEnvioDaExtensao({ ...dados, pdf: { nome: "a.pdf", base64: "!!!" } }, agora), null);
});

test("manifesto: permissões mínimas e ponte só no painel", async () => {
  const fs = await import("node:fs");
  const m = JSON.parse(fs.readFileSync(new URL("../extensao/manifest.json", import.meta.url), "utf8"));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual([...m.permissions].sort(), ["activeTab", "alarms", "contextMenus", "scripting", "storage"]);
  assert.deepEqual(m.optional_host_permissions, ["https://*.jus.br/*"]);
  assert.equal(m.host_permissions, undefined);
  assert.deepEqual(m.content_scripts.flatMap((c: { matches: string[] }) => c.matches), [`${nucleo.PAINEL}/*`]);
});

test("urlDoProcesso: busca ou cadastro, só com o número mascarado", () => {
  const n = "0001234-71.2024.8.26.0100";
  assert.equal(nucleo.urlDoProcesso(n.replace(/\D/g, "")), `${nucleo.PAINEL}/processos?q=${encodeURIComponent(n)}`);
  assert.equal(nucleo.urlDoProcesso(n, true), `${nucleo.PAINEL}/processos?novo=1&numero=${encodeURIComponent(n)}&de=extensao`);
});
