import { test } from "node:test";
import assert from "node:assert/strict";
import { montarOpcoes } from "../src/lib/confirmar-opcoes.ts";

test("divide pergunta e explicação e usa o verbo no botão", () => {
  const o = montarOpcoes("Confirmar o prazo com vencimento em 08/12/2026? Ele vai para a Agenda e o Board.");
  assert.equal(o.titulo, "Confirmar o prazo com vencimento em 08/12/2026?");
  assert.equal(o.texto, "Ele vai para a Agenda e o Board.");
  assert.equal(o.ok, "Confirmar");
  assert.equal(o.perigo, false);
});

test("ação destrutiva fica em vermelho", () => {
  const o = montarOpcoes("Excluir o cliente \"X\"? Essa ação não pode ser desfeita.");
  assert.equal(o.ok, "Excluir");
  assert.equal(o.perigo, true);
});

test("cancelar não colide com o botão de voltar", () => {
  const o = montarOpcoes("Cancelar o convite de a@b.c? O link deixa de funcionar.");
  assert.equal(o.ok, "Sim, cancelar");
  assert.equal(o.cancelar, "Voltar");
});

test("sem pergunta: tudo vira título e o botão é Continuar", () => {
  const o = montarOpcoes("O plano monitora até 2 OABs e hoje há 3 ativas.");
  assert.equal(o.texto, undefined);
  assert.equal(o.ok, "Continuar");
});

test("opções explícitas prevalecem", () => {
  const o = montarOpcoes({ titulo: "Apagar tudo?", ok: "Apagar agora", perigo: false });
  assert.equal(o.ok, "Apagar agora");
  assert.equal(o.perigo, false);
});
