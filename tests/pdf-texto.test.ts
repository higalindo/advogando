/**
 * Extração de texto do PDF da intimação (item 2.1): PDF sintético com FlateDecode, fonte simples e
 * fonte com ToUnicode; PDF sem texto (digitalizado), criptografado e arquivo que não é PDF.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { apelidos } from "./_modulos.ts";

apelidos();
const { extrairTextoPdf, MENSAGEM_PDF, lerCMap, pareceTexto } = await import("../src/lib/pdf-texto.ts");

const latin1 = (s: string) => Buffer.from(s, "latin1");

/** Monta um PDF mínimo: cada objeto é [dicionário, stream?]. O 1º é o Catalog. */
function montarPdf(objs: { dict: string; stream?: Buffer }[], extraTrailer = ""): Uint8Array {
  const partes: Buffer[] = [latin1("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  const offs: number[] = [];
  let pos = partes[0].length;
  objs.forEach((o, i) => {
    offs.push(pos);
    const cab = o.stream
      ? latin1(`${i + 1} 0 obj\n<< ${o.dict} /Length ${o.stream.length} >>\nstream\n`)
      : latin1(`${i + 1} 0 obj\n${o.dict}\n`);
    const corpo = o.stream ? Buffer.concat([cab, o.stream, latin1("\nendstream\nendobj\n")]) : Buffer.concat([cab, latin1("endobj\n")]);
    partes.push(corpo);
    pos += corpo.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  partes.push(latin1(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R ${extraTrailer}>>\nstartxref\n${pos}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(partes));
}

const TEXTO_INTIMACAO = "Processo 0001234-56.2024.8.26.0100. Fica a parte intimada para manifestar-se no prazo de 15 dias.";

function pdfSimples(conteudo: string, comprimir = true) {
  const bytes = latin1(conteudo);
  return montarPdf([
    { dict: "<< /Type /Catalog /Pages 2 0 R >>" },
    { dict: "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 5 0 R >> >> >>" },
    { dict: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>" },
    comprimir ? { dict: "/Filter /FlateDecode", stream: deflateSync(bytes) } : { dict: "", stream: bytes },
    { dict: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" },
  ]);
}

test("PDF com texto (FlateDecode, Resources herdados do /Pages): devolve o texto", () => {
  const r = extrairTextoPdf(pdfSimples(`BT /F1 12 Tf 72 760 Td (${TEXTO_INTIMACAO}) Tj ET`));
  assert.equal(r.ok, true);
  if (r.ok) assert.match(r.texto, /0001234-56\.2024\.8\.26\.0100/);
  if (r.ok) assert.match(r.texto, /prazo de 15 dias/);
});

test("Acentos em WinAnsi (octal) e quebra de linha por Td", () => {
  const r = extrairTextoPdf(pdfSimples(
    String.raw`BT /F1 12 Tf 72 760 Td (Intima\347\343o da parte autora para audi\352ncia de concilia\347\343o.) Tj 0 -14 Td (Segunda linha do despacho com mais texto para passar do m\355nimo.) Tj ET`,
  ));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.match(r.texto, /Intimação da parte autora para audiência de conciliação\./);
    assert.match(r.texto, /\n\s*Segunda linha/);
  }
});

test("Fonte com ToUnicode (CID de 2 bytes em hexadecimal)", () => {
  const frase = "Audiência designada para 10/03/2027 às 14h30, por videoconferência.";
  const chars = [...new Set([...frase])];
  const cod = new Map(chars.map((c, i) => [c, i + 1]));
  const hex4 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
  const cmap = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    `${chars.length} beginbfchar`,
    ...chars.map((c) => `<${hex4(cod.get(c)!)}> <${hex4(c.codePointAt(0)!)}>`),
    "endbfchar endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");
  const hex = [...frase].map((c) => hex4(cod.get(c)!)).join("");
  const conteudo = `BT /F2 11 Tf 50 700 Td <${hex}> Tj ET`;
  const pdf = montarPdf([
    { dict: "<< /Type /Catalog /Pages 2 0 R >>" },
    { dict: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    { dict: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F2 5 0 R >> >> /Contents 4 0 R >>" },
    { dict: "/Filter /FlateDecode", stream: deflateSync(latin1(conteudo)) },
    { dict: "<< /Type /Font /Subtype /Type0 /BaseFont /ABC+Arial /Encoding /Identity-H /ToUnicode 6 0 R >>" },
    { dict: "/Filter /FlateDecode", stream: deflateSync(latin1(cmap)) },
  ]);
  const r = extrairTextoPdf(pdf);
  assert.equal(r.ok, true);
  if (r.ok) assert.ok(r.texto.includes(frase), r.texto);
});

test("lerCMap: bfrange e bfchar", () => {
  const m = lerCMap("2 beginbfchar <01> <0041> <02> <00E7> endbfchar 1 beginbfrange <10> <12> <0061> endbfrange");
  assert.equal(m.mapa.get(0x01), "A");
  assert.equal(m.mapa.get(0x02), "ç");
  assert.equal(m.mapa.get(0x11), "b");
});

test("PDF sem texto (só imagem): pede para colar o texto", () => {
  const r = extrairTextoPdf(pdfSimples("q 595 0 0 842 0 0 cm /Im1 Do Q"));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.motivo, "sem_texto");
    assert.match(MENSAGEM_PDF.sem_texto, /cole aqui/i);
  }
});

test("PDF criptografado: recusa com motivo próprio", () => {
  const base = pdfSimples(`BT /F1 12 Tf 72 760 Td (${TEXTO_INTIMACAO}) Tj ET`);
  const s = Buffer.from(base).toString("latin1").replace("/Root 1 0 R ", "/Root 1 0 R /Encrypt << /Filter /Standard /V 2 >> ");
  const r = extrairTextoPdf(new Uint8Array(latin1(s)));
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.motivo, "criptografado");
});

test("Arquivo que não é PDF", () => {
  const r = extrairTextoPdf(new Uint8Array(latin1("isto não é um pdf, é só texto")));
  assert.equal(r.ok, false);
});

test("pareceTexto: lixo binário não passa", () => {
  assert.equal(pareceTexto(TEXTO_INTIMACAO), true);
  assert.equal(pareceTexto("\u0001\u0002\u0003ÿþýüûúùø÷öõôóòñðïîíìëêéèçæåäãâáà".repeat(3)), false);
});

test("PDF montado para travar (milhares de objetos vazios): termina rápido, sem prender a função", () => {
  // ~4 MB de "1 0 obj endobj" e um único stream no fim: antes a busca por "stream" era quadrática (~10 s)
  const bloco = "1 0 obj\nendobj\n".repeat(270_000);
  const pdf = latin1(`%PDF-1.7\n${bloco}2 0 obj\n<< /Length 3 >>\nstream\nabc\nendstream\nendobj\n%%EOF\n`);
  const t0 = Date.now();
  const r = extrairTextoPdf(new Uint8Array(pdf));
  assert.ok(Date.now() - t0 < 2_000, `levou ${Date.now() - t0} ms`);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.motivo, "grande_demais");
  // e um PDF normal continua sendo lido
  assert.equal(extrairTextoPdf(pdfSimples(`BT /F1 12 Tf 72 760 Td (${TEXTO_INTIMACAO}) Tj ET`)).ok, true);
});
