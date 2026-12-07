import { test } from "node:test";
import assert from "node:assert/strict";
import { itemSoComoParte, oabsDoNomeComoAdvogado, nomePerfilCompativel, chaveOabDjen } from "../src/lib/djen-regras.ts";

const adv = (nome: string, uf: string, numero: string) => ({ advogado: { nome, uf_oab: uf, numero_oab: numero } });

test("itemSoComoParte: só parte entra; nome como advogado fica de fora", () => {
  const parte = { destinatarios: [{ nome: "Maria Souza Lima", polo: "A" }], destinatarioadvogados: [adv("João Prado", "SP", "1234")] };
  assert.equal(itemSoComoParte(parte, "MARIA SOUZA LIMA"), true);
  // Tribunal que lista o advogado entre os destinatários: não passa
  const advComoDest = { destinatarios: [{ nome: "João Prado", polo: "A" }], destinatarioadvogados: [adv("João Prado", "SP", "1234")] };
  assert.equal(itemSoComoParte(advComoDest, "Joao Prado"), false);
  // Só advogado
  assert.equal(itemSoComoParte({ destinatarios: [{ nome: "Outra Pessoa" }], destinatarioadvogados: [adv("João Prado", "SP", "1234")] }, "João Prado"), false);
});

test("oabsDoNomeComoAdvogado: devolve a OAB e ignora as do escritório", () => {
  const it = { destinatarioadvogados: [adv("João Prado", "sp", "001234"), adv("Ana Reis", "RJ", "9")] };
  assert.deepEqual(oabsDoNomeComoAdvogado(it, "JOAO PRADO"), ["SP 1234"]);
  assert.deepEqual(oabsDoNomeComoAdvogado(it, "JOAO PRADO", new Set([chaveOabDjen("SP", "1234")])), []);
  assert.deepEqual(oabsDoNomeComoAdvogado(it, "Fulano Nenhum"), []);
});

test("nomePerfilCompativel: perfil só vale como forma do titular conferido", () => {
  assert.equal(nomePerfilCompativel("Maria Silva", "MARIA DA SILVA SANTOS"), true);
  assert.equal(nomePerfilCompativel("Maria Santos Silva", "MARIA DA SILVA SANTOS"), true);
  assert.equal(nomePerfilCompativel("Ana Silva", "MARIA DA SILVA SANTOS"), false, "outro primeiro nome");
  assert.equal(nomePerfilCompativel("Maria Oliveira", "MARIA DA SILVA SANTOS"), false, "sobrenome que não é do titular");
  assert.equal(nomePerfilCompativel("Maria", "MARIA DA SILVA SANTOS"), false, "só o primeiro nome");
  assert.equal(nomePerfilCompativel("Maria Silva", null), false, "sem titular conferido");
});
