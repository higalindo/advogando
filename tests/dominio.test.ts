import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirHost, ehRotaDoApp, ficaNoHostDoApp } from "../src/lib/dominio.ts";

const ENV = { appUrl: "https://app.advogando.io", siteUrl: "https://advogando.io" };

test("sem NEXT_PUBLIC_APP_URL nada muda", () => {
  assert.equal(decidirHost("advogando.io", "/app", "", { siteUrl: "https://advogando.io" }), null);
  assert.equal(decidirHost("www.advogando.io", "/", "", {}), null);
  assert.equal(decidirHost("advogando.io", "/entrar", "", { appUrl: "", siteUrl: "https://advogando.io" }), null);
});

test("localhost e previews da Vercel nunca redirecionam", () => {
  for (const h of ["localhost:3000", "127.0.0.1:3000", "advogando-abc123.vercel.app", "app.localhost"]) {
    assert.equal(decidirHost(h, "/app", "", ENV), null);
    assert.equal(decidirHost(h, "/", "", ENV), null);
  }
});

test("site: rotas do painel e do login vão para o app com caminho e query", () => {
  assert.equal(decidirHost("advogando.io", "/app", "", ENV), "https://app.advogando.io/app");
  assert.equal(decidirHost("advogando.io", "/app/hoje", "?tab=a&b=1", ENV), "https://app.advogando.io/app/hoje?tab=a&b=1");
  assert.equal(decidirHost("advogando.io", "/admin/usuarios", "", ENV), "https://app.advogando.io/admin/usuarios");
  assert.equal(decidirHost("advogando.io", "/entrar", "?next=%2Fapp", ENV), "https://app.advogando.io/entrar?next=%2Fapp");
  assert.equal(decidirHost("ADVOGANDO.IO", "/comecar", "", ENV), "https://app.advogando.io/comecar");
  assert.equal(decidirHost("advogando.io", "/auth/callback", "?code=x", ENV), "https://app.advogando.io/auth/callback?code=x");
  assert.equal(decidirHost("advogando.io", "/convite/abc", "", ENV), "https://app.advogando.io/convite/abc");
});

test("site: páginas públicas ficam no site", () => {
  for (const p of ["/", "/planos", "/blog/x", "/application", "/entrarx", "/apps", "/demonstracao"]) {
    assert.equal(decidirHost("advogando.io", p, "", ENV), null, p);
  }
});

test("www vai para o site sem www (ou direto para o app nas rotas do painel)", () => {
  assert.equal(decidirHost("www.advogando.io", "/", "", ENV), "https://advogando.io/");
  assert.equal(decidirHost("www.advogando.io", "/planos", "?a=1", ENV), "https://advogando.io/planos?a=1");
  assert.equal(decidirHost("www.advogando.io", "/app/hoje", "", ENV), "https://app.advogando.io/app/hoje");
});

test("app: a raiz leva para /app; rotas do painel, API e arquivos ficam", () => {
  assert.equal(decidirHost("app.advogando.io", "/", "", ENV), "https://app.advogando.io/app");
  assert.equal(decidirHost("app.advogando.io", "/", "?a=1", ENV), "https://app.advogando.io/app?a=1");
  for (const p of [
    "/app", "/app/hoje", "/admin", "/admin/usuarios", "/entrar", "/comecar", "/auth/callback", "/convite/abc",
    "/api", "/api/webhooks/stripe", "/_next/static/chunks/x.js",
    "/sw.js", "/offline.html", "/manifest.webmanifest", "/icon-192.png", "/icon-maskable.png", "/favicon.ico", "/robots.txt",
    "/icon", "/apple-icon", "/opengraph-image",
  ]) {
    assert.equal(decidirHost("app.advogando.io", p, "", ENV), null, p);
  }
});

test("app: páginas do site vão para o site com caminho e query (308 no middleware)", () => {
  assert.equal(decidirHost("app.advogando.io", "/planos", "", ENV), "https://advogando.io/planos");
  assert.equal(decidirHost("app.advogando.io", "/blog/x", "?utm=1", ENV), "https://advogando.io/blog/x?utm=1");
  assert.equal(decidirHost("app.advogando.io", "/termos", "", ENV), "https://advogando.io/termos");
  // A demonstração pública mora no site: não é tela do painel, então o app a devolve para o site.
  assert.equal(decidirHost("app.advogando.io", "/demonstracao", "", ENV), "https://advogando.io/demonstracao");
  assert.equal(ehRotaDoApp("/demonstracao"), false);
  assert.equal(decidirHost("app.advogando.io", "/privacidade", "", ENV), "https://advogando.io/privacidade");
  assert.equal(decidirHost("APP.ADVOGANDO.IO", "/calculadora-de-prazo-processual", "", ENV), "https://advogando.io/calculadora-de-prazo-processual");
  // parecidos com rotas do app, mas não são
  assert.equal(decidirHost("app.advogando.io", "/apps", "", ENV), "https://advogando.io/apps");
  assert.equal(decidirHost("app.advogando.io", "/entrarx", "", ENV), "https://advogando.io/entrarx");
  assert.equal(decidirHost("app.advogando.io", "/apix", "", ENV), "https://advogando.io/apix");
});

test("app sem NEXT_PUBLIC_SITE_URL: páginas do site vão para o app sem o prefixo app.", () => {
  const env = { appUrl: "https://app.advogando.io" };
  assert.equal(decidirHost("app.advogando.io", "/planos", "", env), "https://advogando.io/planos");
  assert.equal(decidirHost("app.advogando.io", "/app/hoje", "", env), null);
});

test("app sem site identificável: nada além da raiz muda", () => {
  const env = { appUrl: "https://painel.exemplo.com" };
  assert.equal(decidirHost("painel.exemplo.com", "/planos", "", env), null);
  assert.equal(decidirHost("painel.exemplo.com", "/", "", env), "https://painel.exemplo.com/app");
});

test("ficaNoHostDoApp", () => {
  assert.equal(ficaNoHostDoApp("/"), true);
  assert.equal(ficaNoHostDoApp("/app/hoje"), true);
  assert.equal(ficaNoHostDoApp("/api/ics/abc"), true);
  assert.equal(ficaNoHostDoApp("/sw.js"), true);
  assert.equal(ficaNoHostDoApp("/planos"), false);
  assert.equal(ficaNoHostDoApp("/blog"), false);
});

test("outros hosts não são tocados", () => {
  assert.equal(decidirHost("malicioso.com", "/app", "", ENV), null);
  assert.equal(decidirHost(null, "/app", "", ENV), null);
});

test("sem NEXT_PUBLIC_SITE_URL, o site é o app sem o prefixo app.", () => {
  const env = { appUrl: "https://app.advogando.io" };
  assert.equal(decidirHost("advogando.io", "/app", "", env), "https://app.advogando.io/app");
  assert.equal(decidirHost("www.advogando.io", "/", "", env), "https://advogando.io/");
});

test("site e app no mesmo host: só o www redireciona", () => {
  const env = { appUrl: "https://advogando.io", siteUrl: "https://advogando.io" };
  assert.equal(decidirHost("advogando.io", "/app", "", env), null);
  assert.equal(decidirHost("advogando.io", "/", "", env), null);
  assert.equal(decidirHost("www.advogando.io", "/app", "", env), "https://advogando.io/app");
});

test("ehRotaDoApp", () => {
  assert.equal(ehRotaDoApp("/app"), true);
  assert.equal(ehRotaDoApp("/convite"), true);
  assert.equal(ehRotaDoApp("/apps"), false);
  assert.equal(ehRotaDoApp("/"), false);
});

test("endereço do painel sem /app: conversões e lista de seções igual às pastas", async () => {
  const { caminhoInterno, caminhoPublico, SECOES_PAINEL } = await import("../src/lib/dominio.ts");
  const { readdirSync } = await import("node:fs");
  assert.equal(caminhoInterno("/hoje"), "/app/hoje");
  assert.equal(caminhoInterno("/processos/abc"), "/app/processos/abc");
  assert.equal(caminhoInterno("/app/hoje"), "/app/hoje");
  assert.equal(caminhoInterno("/planos"), "/planos");
  assert.equal(caminhoInterno("/calculadora-de-prazo-processual"), "/calculadora-de-prazo-processual");
  assert.equal(caminhoInterno("/"), "/");
  assert.equal(caminhoPublico("/app/hoje"), "/hoje");
  assert.equal(caminhoPublico("/app/escritorio?aba=plano#x"), "/escritorio?aba=plano#x");
  assert.equal(caminhoPublico("/app"), "/app");
  assert.equal(caminhoPublico("/app/inexistente"), "/app/inexistente");
  assert.equal(caminhoPublico("/admin"), "/admin");
  assert.equal(caminhoPublico("https://x.test/app/hoje"), "https://x.test/app/hoje");
  assert.equal(ehRotaDoApp("/hoje"), true);
  assert.equal(ehRotaDoApp("/planos"), false);
  assert.equal(ficaNoHostDoApp("/agenda"), true);
  const pastas = [...readdirSync("src/app/app/(shell)", { withFileTypes: true }), ...readdirSync("src/app/app", { withFileTypes: true })]
    .filter((d) => d.isDirectory() && /^[a-z]/.test(d.name)).map((d) => d.name).sort();
  assert.deepEqual([...SECOES_PAINEL].sort(), pastas);
  // nenhuma seção pode coincidir com página do site
  const site = readdirSync("src/app/(marketing)", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const s of SECOES_PAINEL) assert.ok(!site.includes(s), s);
});

test("/calculadora: no site é a calculadora de prazo; no painel fica", () => {
  const env = { appUrl: "https://app.advogando.io", siteUrl: "https://advogando.io" };
  assert.equal(decidirHost("advogando.io", "/calculadora", "", env), "https://advogando.io/calculadora-de-prazo-processual");
  assert.equal(decidirHost("www.advogando.io", "/calculadora", "", env), "https://advogando.io/calculadora-de-prazo-processual");
  assert.equal(decidirHost("app.advogando.io", "/calculadora", "", env), null);
  assert.equal(decidirHost("advogando.io", "/hoje", "?a=1", env), "https://app.advogando.io/hoje?a=1");
  assert.equal(decidirHost("app.advogando.io", "/hoje", "", env), null);
});
