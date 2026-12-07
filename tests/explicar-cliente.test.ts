import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mascararDocumentos, semNomesDeTerceiros, prometeResultado, alertasDoTexto, semMarkdown, semPromessas, cortarTexto,
  limparSugestao, primeiroNome, montarExplicacao, modeloExplicacao, telefoneWhatsApp, textoAprovavel, motivoSemCanal,
  EXPLICACAO_MAX, FECHO_PADRAO, type ContatoExplicacao,
} from "../src/lib/explicar-cliente.ts";

test("mascara CPF, CNPJ, e-mail, telefone e OAB", () => {
  const s = mascararDocumentos("CPF 123.456.789-09, CNPJ 12.345.678/0001-95, fulano@x.com.br, (11) 98765-4321, OAB/SP 123.456");
  assert.equal(s, "CPF [CPF], CNPJ [CNPJ], [e-mail], [telefone], [OAB]");
  // número do processo (CNJ) e valores continuam
  const cnj = "Processo 0001234-56.2024.8.26.0100, valor de R$ 1.234,56";
  assert.equal(mascararDocumentos(cnj), cnj);
});

test("troca nomes de terceiros por \"a outra parte\", sem acento e sem tocar no cliente", () => {
  const t = semNomesDeTerceiros("O juiz mandou JOSÉ DA SILVA pagar. Jose da Silva recorreu. Maria Souza aguarda.", ["José da Silva", "Maria Souza", "Ana"], "Maria Souza");
  assert.equal(t, "O juiz mandou a outra parte pagar. a outra parte recorreu. Maria Souza aguarda.");
  // nomes curtos (uma palavra) não são trocados: evitam apagar palavras comuns
  assert.equal(semNomesDeTerceiros("Banco pagou.", ["Banco"]), "Banco pagou.");
  // texto decomposto (NFD) também funciona
  assert.equal(semNomesDeTerceiros("Pague a José Lima.".normalize("NFD"), ["José Lima"]), "Pague a a outra parte.");
});

test("promessa de resultado", () => {
  assert.ok(prometeResultado("Com certeza vamos ganhar essa causa."));
  assert.ok(prometeResultado("O resultado está garantido."));
  assert.ok(prometeResultado("Temos 100% de chance."));
  assert.ok(prometeResultado("Sem dúvida o juiz vai aceitar."));
  assert.equal(prometeResultado("Vamos acompanhar e te avisamos sobre a próxima etapa."), false);
  assert.equal(prometeResultado("O juiz pediu um documento."), false);
});

test("alertas para quem aprova", () => {
  const tipos = (s: string) => alertasDoTexto(s).map((a) => a.tipo);
  assert.deepEqual(tipos("Olá, Maria. O juiz pediu um documento. Vamos enviar e te avisamos."), []);
  assert.ok(tipos("Com certeza vamos ganhar.").includes("promessa"));
  assert.ok(tipos("Saiu a intimação nos autos, aguardamos o trânsito em julgado.").includes("juridiques"));
  assert.ok(tipos("Seu CPF 123.456.789-09 foi citado no processo de vocês.").includes("dado"));
  assert.ok(tipos("Oi.").includes("curto"));
  assert.ok(tipos("a ".repeat(EXPLICACAO_MAX)).includes("longo"));
  const jur = alertasDoTexto("Os autos e a contrarrazões.").find((a) => a.tipo === "juridiques")!;
  assert.match(jur.texto, /"autos" \(tente "processo"\)/);
});

test("limpeza da sugestão: markdown, promessas, documentos e terceiros", () => {
  assert.equal(semMarkdown("## Título\n**Importante**: veja [aqui](https://x.com) e https://y.com\n- item"), "Título\nImportante: veja aqui e \nitem".replace(" \n", "\n"));
  assert.equal(semPromessas("O juiz aceitou o pedido. Com certeza vamos ganhar. Vamos acompanhar."), "O juiz aceitou o pedido. Vamos acompanhar.");
  const corpo = limparSugestao({
    o_que_aconteceu: "**O juiz** decidiu que João Pereira (CPF 123.456.789-09) deve pagar. Com certeza vamos ganhar.",
    proximo_passo: "Vamos acompanhar o pagamento e te avisamos.",
  }, { terceiros: ["João Pereira"], cliente: "Maria Souza" });
  assert.equal(corpo, "O juiz decidiu que a outra parte (CPF [CPF]) deve pagar.\n\nVamos acompanhar o pagamento e te avisamos.");
  assert.equal(limparSugestao(null), null);
  assert.equal(limparSugestao({ o_que_aconteceu: "Com certeza vamos ganhar." }), null); // nada sobra
  assert.equal(limparSugestao({ o_que_aconteceu: 42 as unknown as string }), null);
});

test("corte no fim da frase", () => {
  assert.equal(cortarTexto("Primeira frase. Segunda frase muito comprida aqui.", 30), "Primeira frase.");
  assert.equal(cortarTexto("curto", 30), "curto");
  assert.ok(cortarTexto("palavra ".repeat(20), 30).endsWith("…"));
});

test("montagem: saudação com o primeiro nome, corpo e fecho", () => {
  assert.equal(primeiroNome("MARIA DA SILVA"), "Maria");
  assert.equal(primeiroNome("  "), "");
  assert.equal(primeiroNome("123"), "");
  assert.equal(montarExplicacao("Corpo.", "joão souza"), `Olá, João.\n\nCorpo.\n\n${FECHO_PADRAO}`);
  assert.equal(montarExplicacao("Corpo.", null), `Olá.\n\nCorpo.\n\n${FECHO_PADRAO}`);
});

test("modelo manual (sem IA) sem jargão e sem promessa", () => {
  const m = modeloExplicacao({ numero: "0001234-56.2024.8.26.0100", oQue: "Juiz marcou audiência.", data: "2026-12-01", temPrazo: true });
  assert.match(m, /^Houve uma novidade no seu processo \(nº 0001234-56\.2024\.8\.26\.0100\) em 01\/12\/2026: juiz marcou audiência\./);
  assert.match(m, /prazo para o escritório agir/);
  assert.equal(prometeResultado(m), false);
  assert.match(modeloExplicacao({}), /^Houve uma novidade no seu processo\.\n\nPor enquanto, você não precisa fazer nada\./);
});

test("telefone do WhatsApp e texto aprovável", () => {
  assert.equal(telefoneWhatsApp("(11) 98765-4321"), "5511987654321");
  assert.equal(telefoneWhatsApp("5511987654321"), "5511987654321");
  assert.equal(telefoneWhatsApp("98765-4321"), null);
  assert.equal(telefoneWhatsApp(null), null);
  assert.deepEqual(textoAprovavel("  Olá, Maria. O juiz pediu um documento.  "), { ok: true, texto: "Olá, Maria. O juiz pediu um documento." });
  assert.equal(textoAprovavel("Oi").ok, false);
  assert.equal(textoAprovavel("x".repeat(EXPLICACAO_MAX + 1)).ok, false);
});

test("motivo de não haver canal (consentimento e cadastro)", () => {
  const base: ContatoExplicacao = {
    temCliente: true, verCliente: true, clienteId: "c", clienteNome: "Maria", whatsapp: "5511987654321", email: null,
    naoContatar: false, whatsappBloqueado: false, emailBloqueado: false,
  };
  assert.equal(motivoSemCanal(base), null);
  assert.match(motivoSemCanal({ ...base, temCliente: false })!, /Não há cliente ligado/);
  assert.match(motivoSemCanal({ ...base, verCliente: false })!, /não vê os dados/);
  assert.match(motivoSemCanal({ ...base, whatsapp: null, naoContatar: true })!, /pediu para não ser contatado/);
  assert.match(motivoSemCanal({ ...base, whatsapp: null, whatsappBloqueado: true })!, /bloqueou o contato por WhatsApp/);
  assert.match(motivoSemCanal({ ...base, whatsapp: null })!, /não tem celular nem e-mail/);
  assert.match(motivoSemCanal({ ...base, whatsapp: null, email: "m@x.com", whatsappBloqueado: true })!, /bloqueou o contato por WhatsApp/);
});
