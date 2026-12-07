import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PLAN_CODES, lookupKeyPlano, lookupKeyOabExtra, stripeProdutoPlano } from "../src/lib/plans.ts";

// Roda scripts/stripe-catalogo.mjs contra uma Stripe falsa (tests/_stripe-api-falsa.mjs troca o fetch).
// O diretório de trabalho é temporário (sem .env.local) e a chave é fictícia: nenhuma rede é usada.
const SCRIPT = path.join(process.cwd(), "scripts", "stripe-catalogo.mjs");
const FALSA = pathToFileURL(path.join(process.cwd(), "tests", "_stripe-api-falsa.mjs")).href;

type Estado = {
  products: Record<string, { id: string; name: string; active: boolean; description: string }>;
  prices: { id: string; product: string; unit_amount: number; lookup_key: string | null; active: boolean; recurring: { interval: string } }[];
  chamadas: { metodo: string; caminho: string; versao: string | null; idem: string | null }[];
};

function ambiente() {
  const dir = mkdtempSync(path.join(tmpdir(), "catalogo-"));
  const estado = path.join(dir, "estado.json");
  const rodar = (...args: string[]) => {
    const r = spawnSync(process.execPath, ["--import", FALSA, SCRIPT, ...args], {
      cwd: dir, encoding: "utf8",
      env: { ...process.env, STRIPE_SECRET_KEY: "sk_test_FALSO_PARA_TESTE", STRIPE_FALSA_ESTADO: estado, NODE_NO_WARNINGS: "1" },
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const ler = (): Estado => JSON.parse(readFileSync(estado, "utf8"));
  const gravar = (s: Estado) => writeFileSync(estado, JSON.stringify(s));
  return { rodar, ler, gravar, limpar: () => rmSync(dir, { recursive: true, force: true }) };
}

const CHAVES = [...PLAN_CODES.flatMap((c) => [lookupKeyPlano(c, "monthly"), lookupKeyPlano(c, "annual")]), lookupKeyOabExtra("monthly"), lookupKeyOabExtra("annual")];

test("catálogo: lookup_keys esperadas pelo app", () => {
  assert.ok(CHAVES.includes("advogando_autonomo_7990"));
  assert.ok(CHAVES.includes("advogando_banca_499900_ano"));
  assert.ok(CHAVES.includes("advogando_oab_extra_3990"));
  assert.ok(CHAVES.includes("advogando_oab_extra_39900_ano"));
});

test("simulação (padrão) só lê; --aplicar cria tudo; rodar de novo não muda nada", () => {
  const a = ambiente();
  try {
    const sim = a.rodar();
    assert.equal(sim.code, 0, sim.out);
    assert.match(sim.out, /simulação/);
    assert.ok(a.ler().chamadas.every((c) => c.metodo === "GET"), "simulação não pode alterar nada");
    assert.equal(Object.keys(a.ler().products).length, 0);

    const ap = a.rodar("--aplicar");
    assert.equal(ap.code, 0, ap.out);
    const s = a.ler();
    assert.deepEqual(Object.keys(s.products).sort(), [...PLAN_CODES.map((c) => stripeProdutoPlano(c).id), "advogando_oab_extra"].sort());
    assert.deepEqual(s.prices.map((p) => p.lookup_key).sort(), [...CHAVES].sort());
    const anual = s.prices.find((p) => p.lookup_key === "advogando_escritorio_199900_ano")!;
    assert.equal(anual.unit_amount, 199900);
    assert.equal(anual.recurring.interval, "year");
    assert.equal(anual.product, "advogando_plano_escritorio");
    assert.ok(s.chamadas.every((c) => c.versao === "2026-11-18.endive"));
    assert.ok(s.chamadas.filter((c) => c.caminho === "/v1/prices" && c.metodo === "POST").every((c) => c.idem), "criação com idempotency-key");

    const de_novo = a.rodar("--aplicar");
    assert.equal(de_novo.code, 0, de_novo.out);
    assert.match(de_novo.out, /nada a fazer/);
    assert.equal(a.ler().prices.length, CHAVES.length);
  } finally { a.limpar(); }
});

test("preço com valor errado na lookup_key: cria o certo (transfere a chave) e arquiva o antigo", () => {
  const a = ambiente();
  try {
    a.rodar("--aplicar");
    const s = a.ler();
    const errado = s.prices.find((p) => p.lookup_key === "advogando_autonomo_7990")!;
    errado.unit_amount = 6990;
    a.gravar(s);
    const r = a.rodar("--aplicar");
    assert.equal(r.code, 0, r.out);
    const depois = a.ler();
    assert.equal(depois.prices.find((p) => p.id === errado.id)!.active, false);
    const ativos = depois.prices.filter((p) => p.lookup_key === "advogando_autonomo_7990" && p.active);
    assert.equal(ativos.length, 1);
    assert.equal(ativos[0].unit_amount, 7990);
  } finally { a.limpar(); }
});

test("chave do modo real sem --live: recusa antes de qualquer chamada", () => {
  const a = ambiente();
  try {
    const r = spawnSync(process.execPath, ["--import", FALSA, SCRIPT, "--aplicar"], {
      encoding: "utf8", cwd: tmpdir(),
      env: { ...process.env, STRIPE_SECRET_KEY: "sk_live_FALSO_PARA_TESTE", STRIPE_FALSA_ESTADO: path.join(tmpdir(), "nao-usar.json"), NODE_NO_WARNINGS: "1" },
    });
    assert.equal(r.status, 1);
    assert.match(`${r.stdout}${r.stderr}`, /--live/);
  } finally { a.limpar(); }
});
