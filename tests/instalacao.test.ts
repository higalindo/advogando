import { test } from "node:test";
import assert from "node:assert/strict";
import { ehIOS, situacaoInstalacao } from "../src/lib/instalacao.ts";

test("ehIOS reconhece iPhone, iPad e iPad como Mac com toque", () => {
  assert.equal(ehIOS("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"), true);
  assert.equal(ehIOS("Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)"), true);
  assert.equal(ehIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5), true);
  assert.equal(ehIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 0), false);
  assert.equal(ehIOS("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36"), false);
});

test("situacaoInstalacao: instalado vence tudo; prompt antes da instrução do iPhone", () => {
  assert.equal(situacaoInstalacao({ standalone: true, temPrompt: true, ios: true }), "instalado");
  assert.equal(situacaoInstalacao({ standalone: false, temPrompt: true, ios: false }), "prompt");
  assert.equal(situacaoInstalacao({ standalone: false, temPrompt: true, ios: true }), "prompt");
  assert.equal(situacaoInstalacao({ standalone: false, temPrompt: false, ios: true }), "ios");
  assert.equal(situacaoInstalacao({ standalone: false, temPrompt: false, ios: false }), "nada");
});
