import { test } from "node:test";
import assert from "node:assert/strict";
import {
  iniciais, telefoneValido, lerBloqueios, canalLiberado, tituloPorPartes, extensaoDe, tipoPelaExtensao, conferirDocumento,
  caminhoDocumento, caminhoDocumentoValido, nomeArquivoLimpo, tamanhoLegivel,
} from "../src/app/app/(shell)/clientes/regras.ts";

const OFFICE = "0b6f1b8e-1c1a-4f8e-9d3a-2f6a7c1e5b10";

test("iniciais: primeira e última palavra, sem preposições", () => {
  assert.equal(iniciais("Maria da Silva"), "MS");
  assert.equal(iniciais("joão"), "J");
  assert.equal(iniciais("  "), "?");
  assert.equal(iniciais("Ana de Souza e Lima"), "AL");
});

test("telefone exige DDD", () => {
  assert.equal(telefoneValido(""), true);
  assert.equal(telefoneValido("987654321"), false);
  assert.equal(telefoneValido("11987654321"), true);
  assert.equal(telefoneValido("1132654321"), true);
  assert.equal(telefoneValido("5511987654321"), true);
  assert.equal(telefoneValido("4411987654321"), false);
});

test("bloqueios por canal", () => {
  const b = lerBloqueios({ whatsapp: { em: "2026-12-01T10:00:00Z", motivo: " ", por: "x" }, sms: {}, email: "lixo" });
  assert.deepEqual(Object.keys(b), ["whatsapp"]);
  assert.equal(b.whatsapp?.motivo, null);
  assert.deepEqual(lerBloqueios(null), {});
  assert.equal(canalLiberado("whatsapp", { canais_bloqueados: { whatsapp: { em: "x" } } }), false);
  assert.equal(canalLiberado("email", { canais_bloqueados: { whatsapp: { em: "x" } } }), true);
  assert.equal(canalLiberado("email", { preferred_channel: "nenhum" }), false);
});

test("título do processo pelas partes", () => {
  assert.equal(tituloPorPartes([]), null);
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }, { nome: "Banco X", polo: "passivo" }]), "Ana x Banco X");
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }, { nome: "Beto", polo: "ativo" }, { nome: "Banco X", polo: "passivo" }]), "Ana x Banco X e outros");
  assert.equal(tituloPorPartes([{ nome: "Ana", polo: "ativo" }]), "Ana");
});

test("tipos de documento: extensão e conteúdo", () => {
  assert.equal(extensaoDe("foto.JPEG"), "jpg");
  assert.equal(extensaoDe("semextensao"), "");
  assert.equal(tipoPelaExtensao("a.exe"), null);
  assert.equal(tipoPelaExtensao("contrato.docx")?.ext, "docx");
  const pdf = new TextEncoder().encode("%PDF-1.7 ...");
  assert.equal(conferirDocumento(pdf, "x.pdf")?.mime, "application/pdf");
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  assert.equal(conferirDocumento(zip, "x.docx")?.ext, "docx");
  assert.equal(conferirDocumento(zip, "x.xlsx")?.ext, "xlsx");
  assert.equal(conferirDocumento(zip, "x.zip"), null);
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
  assert.equal(conferirDocumento(ole, "x.doc")?.ext, "doc");
  assert.equal(conferirDocumento(new TextEncoder().encode("olá, mundo"), "nota.txt")?.ext, "txt");
  assert.equal(conferirDocumento(new Uint8Array([0x41, 0, 0x42]), "nota.txt"), null);
  assert.equal(conferirDocumento(new TextEncoder().encode("<html>"), "pagina.html"), null);
});

test("caminho do documento no bucket", () => {
  const p = caminhoDocumento(OFFICE, "pdf", 1765000000000, "abc12345");
  assert.equal(p, `${OFFICE}/1765000000000-abc12345.pdf`);
  assert.equal(caminhoDocumentoValido(OFFICE, p), true);
  assert.equal(caminhoDocumentoValido(OFFICE, `${OFFICE}/../outro/1765000000000-abc12345.pdf`), false);
  assert.equal(caminhoDocumentoValido(OFFICE, `${OFFICE}/1765000000000-abc12345.exe`), false);
  assert.equal(caminhoDocumentoValido("nao-uuid", p), false);
  assert.equal(caminhoDocumentoValido(OFFICE, p.replace(OFFICE, "1b6f1b8e-1c1a-4f8e-9d3a-2f6a7c1e5b10")), false);
});

test("nome e tamanho legíveis", () => {
  assert.equal(nomeArquivoLimpo("../procuração<script>.pdf", "pdf"), "..procuraçãoscript.pdf");
  assert.equal(nomeArquivoLimpo("", "pdf"), "documento.pdf");
  assert.equal(tamanhoLegivel(0), "0 B");
  assert.equal(tamanhoLegivel(2048), "2 KB");
  assert.equal(tamanhoLegivel(5 * 1024 ** 3), "5,0 GB");
});
