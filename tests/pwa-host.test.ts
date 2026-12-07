import { test } from "node:test";
import assert from "node:assert/strict";
import { pwaNoHost, bloquearArquivoPwa } from "../src/lib/pwa-host.ts";

const APP = "https://app.advogando.io";

test("PWA só no host do app", () => {
  assert.equal(pwaNoHost("app.advogando.io", APP), true);
  assert.equal(pwaNoHost("advogando.io", APP), false);
  assert.equal(pwaNoHost("www.advogando.io", APP), false);
});

test("sem NEXT_PUBLIC_APP_URL, localhost e previews: nada muda", () => {
  assert.equal(pwaNoHost("advogando.io", undefined), true);
  assert.equal(pwaNoHost("advogando.io", ""), true);
  assert.equal(pwaNoHost("localhost:3000", APP), true);
  assert.equal(pwaNoHost("advogando-abc.vercel.app", APP), true);
});

test("middleware: 404 para manifesto e sw.js só no host do site", () => {
  assert.equal(bloquearArquivoPwa("advogando.io", "/manifest.webmanifest", APP), true);
  assert.equal(bloquearArquivoPwa("advogando.io", "/sw.js", APP), true);
  assert.equal(bloquearArquivoPwa("advogando.io", "/robots.txt", APP), false);
  assert.equal(bloquearArquivoPwa("app.advogando.io", "/sw.js", APP), false);
  assert.equal(bloquearArquivoPwa("app.advogando.io", "/manifest.webmanifest", APP), false);
});
