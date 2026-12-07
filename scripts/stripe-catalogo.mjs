// Catálogo da Stripe (produtos e preços) exatamente como o app espera. Idempotente: rodar de novo não duplica nada.
//
// Uso:
//   node scripts/stripe-catalogo.mjs                 só mostra o que faria (padrão, igual a --dry-run)
//   node scripts/stripe-catalogo.mjs --aplicar       cria/atualiza na conta da chave
//   node scripts/stripe-catalogo.mjs --aplicar --live  idem no modo real (sem --live, chave live é recusada)
//
// Chave: STRIPE_SECRET_KEY do ambiente (ou, se faltar, do .env.local). A chave nunca é impressa.
// Sem chave, o modo de simulação só lista o catálogo esperado.
//
// O que é criado (a fonte é src/lib/plans.ts, importado direto; Node 23.6+ lê TypeScript sem flag):
//  - um produto por plano: advogando_plano_${plano}, com os preços advogando_${plano}_${centavos} (mensal)
//    e advogando_${plano}_${centavos*10}_ano (anual, 10 mensalidades por 12 meses);
//  - o produto advogando_oab_extra, com advogando_oab_extra_3990 (mensal) e advogando_oab_extra_39900_ano (anual).
// Preço com a mesma lookup_key mas valor, ciclo ou produto diferente: cria o novo (transfer_lookup_key) e arquiva o
// antigo. Assinaturas existentes continuam no preço antigo até mudarem. O produto genérico antigo
// (advogando_assinatura), se ainda estiver ativo, é arquivado (preços e produto).

import { readFileSync, existsSync } from "node:fs";

const API = "https://api.stripe.com/v1";
const STRIPE_VERSION = "2026-11-18.endive";
const DESCRITOR = "ADVOGANDO";
const PRODUTO_ANTIGO = "advogando_assinatura";

const args = new Set(process.argv.slice(2));
const conhecidos = new Set(["--dry-run", "--aplicar", "--live", "--ajuda", "-h"]);
for (const a of args) if (!conhecidos.has(a)) sair(`Opção desconhecida: ${a}. Use --dry-run, --aplicar ou --live.`);
if (args.has("--ajuda") || args.has("-h")) {
  console.log("Uso: node scripts/stripe-catalogo.mjs [--dry-run | --aplicar] [--live]");
  process.exit(0);
}
if (args.has("--aplicar") && args.has("--dry-run")) sair("Use --aplicar OU --dry-run, não os dois.");
const APLICAR = args.has("--aplicar");

function sair(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

// ---------- Catálogo esperado (de src/lib/plans.ts) ----------

let plans;
try {
  plans = await import(new URL("../src/lib/plans.ts", import.meta.url).href);
} catch (e) {
  sair(`Não consegui ler src/lib/plans.ts (${e.message}). Use Node 23.6 ou mais novo (ou rode com --experimental-strip-types).`);
}
const { PLANS, PLAN_CODES, EXTRA_OAB_PLAN, ANNUAL_MONTHS_CHARGED, stripeProdutoPlano, STRIPE_PRODUTO_OAB_EXTRA, lookupKeyPlano, lookupKeyOabExtra, extraOabCycleCents } = plans;

function catalogo() {
  const out = [];
  for (const code of PLAN_CODES) {
    const p = PLANS[code];
    const prod = stripeProdutoPlano(code);
    out.push({
      id: prod.id, name: prod.name,
      description: `${p.tagline} ${p.oabs === 1 ? "1 OAB" : `${p.oabs} OABs`}${code === EXTRA_OAB_PLAN ? ", aceita OAB adicional" : ""}.`,
      prices: [
        { lookup_key: lookupKeyPlano(code, "monthly"), cents: p.priceCents, interval: "month", nickname: `Plano ${p.name} (mensal)` },
        { lookup_key: lookupKeyPlano(code, "annual"), cents: p.priceCents * ANNUAL_MONTHS_CHARGED, interval: "year", nickname: `Plano ${p.name} (anual, 2 meses grátis)` },
      ],
    });
  }
  out.push({
    id: STRIPE_PRODUTO_OAB_EXTRA.id, name: STRIPE_PRODUTO_OAB_EXTRA.name, description: "OAB adicional no plano Banca.",
    prices: [
      { lookup_key: lookupKeyOabExtra("monthly"), cents: extraOabCycleCents("monthly"), interval: "month", nickname: "OAB adicional (mensal)" },
      { lookup_key: lookupKeyOabExtra("annual"), cents: extraOabCycleCents("annual"), interval: "year", nickname: "OAB adicional (anual)" },
    ],
  });
  return out;
}

const brl = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const CATALOGO = catalogo();

// ---------- Chave e modo ----------

function lerChave() {
  const doAmbiente = process.env.STRIPE_SECRET_KEY?.trim();
  if (doAmbiente) return doAmbiente;
  if (!existsSync(".env.local")) return "";
  const linha = readFileSync(".env.local", "utf8").split(/\r?\n/).find((l) => /^STRIPE_SECRET_KEY=/.test(l));
  return linha ? linha.slice(linha.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "") : "";
}
const KEY = lerChave();

if (!KEY) {
  if (APLICAR) sair("STRIPE_SECRET_KEY não definida (ambiente ou .env.local).");
  console.log("Sem STRIPE_SECRET_KEY: mostrando só o catálogo esperado (nada foi consultado).\n");
  for (const p of CATALOGO) {
    console.log(`${p.id}  ${p.name}`);
    for (const pr of p.prices) console.log(`   ${pr.lookup_key.padEnd(34)} ${brl(pr.cents).padStart(12)} / ${pr.interval === "year" ? "ano" : "mês"}`);
  }
  process.exit(0);
}

const LIVE = /^(sk|rk)_live_/.test(KEY);
if (!LIVE && !/^(sk|rk)_test_/.test(KEY)) sair("STRIPE_SECRET_KEY não parece uma chave secreta da Stripe (sk_test_/sk_live_).");
if (LIVE && !args.has("--live")) sair("A chave é do modo REAL (live). Para mexer no catálogo de verdade, repita com --live.");
if (!LIVE && args.has("--live")) sair("--live informado, mas a chave é de teste. Confira a variável STRIPE_SECRET_KEY.");

console.log(`Stripe: modo ${LIVE ? "REAL (live)" : "de teste"} · API ${STRIPE_VERSION} · ${APLICAR ? "APLICANDO" : "simulação (nada é alterado; use --aplicar)"}\n`);

// ---------- API REST (sem SDK) ----------

class ErroStripe extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

/** Codifica objetos aninhados no formato da Stripe: a[b]=valor. */
function codificar(params, prefixo = "", out = []) {
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null) continue;
    const chave = prefixo ? `${prefixo}[${k}]` : k;
    if (typeof v === "object" && !Array.isArray(v)) codificar(v, chave, out);
    else if (Array.isArray(v)) v.forEach((x) => out.push([`${chave}[]`, String(x)]));
    else out.push([chave, String(v)]);
  }
  return out;
}

async function api(method, path, params, idem) {
  const qs = new URLSearchParams(codificar(params)).toString();
  const url = `${API}${path}${method === "GET" && qs ? `?${qs}` : ""}`;
  const headers = { authorization: `Bearer ${KEY}`, "stripe-version": STRIPE_VERSION };
  if (method !== "GET") headers["content-type"] = "application/x-www-form-urlencoded";
  if (idem) headers["idempotency-key"] = idem;
  const r = await fetch(url, { method, headers, body: method === "GET" ? undefined : qs, signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroStripe(r.status, j.error?.message ?? `HTTP ${r.status}`, j.error?.code);
  return j;
}

const acoes = [];
/** Registra a ação; só executa com --aplicar. */
async function fazer(descricao, fn) {
  acoes.push(descricao);
  console.log(`${APLICAR ? "→" : "[simulação]"} ${descricao}`);
  if (APLICAR) await fn();
}

// ---------- Produtos ----------

async function garantirProduto(p) {
  let atual = null;
  try {
    atual = await api("GET", `/products/${p.id}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  if (!atual) {
    await fazer(`criar produto ${p.id} ("${p.name}")`, () =>
      api("POST", "/products", { id: p.id, name: p.name, description: p.description, statement_descriptor: DESCRITOR }, `catalogo-produto-${p.id}`));
    return;
  }
  const mudar = {};
  if (atual.name !== p.name) mudar.name = p.name;
  if ((atual.description ?? "") !== p.description) mudar.description = p.description;
  if (atual.active === false) mudar.active = "true";
  if (atual.statement_descriptor && atual.statement_descriptor !== DESCRITOR) mudar.statement_descriptor = DESCRITOR;
  if (Object.keys(mudar).length) {
    await fazer(`atualizar produto ${p.id} (${Object.keys(mudar).join(", ")})`, () => api("POST", `/products/${p.id}`, mudar));
  } else {
    console.log(`  ok  produto ${p.id}`);
  }
}

// ---------- Preços (por lookup_key) ----------

async function garantirPreco(prod, pr) {
  const lista = await api("GET", "/prices", { lookup_keys: [pr.lookup_key], active: "true", limit: 10 });
  const ativos = lista.data ?? [];
  const confere = (x) => x.product === prod.id && x.unit_amount === pr.cents && x.currency === "brl"
    && x.recurring?.interval === pr.interval && (x.recurring?.interval_count ?? 1) === 1;
  const certo = ativos.find(confere);
  if (certo) {
    console.log(`  ok  ${pr.lookup_key} = ${brl(pr.cents)} / ${pr.interval === "year" ? "ano" : "mês"} (${certo.id})`);
    return;
  }
  const antigos = ativos.filter((x) => !confere(x));
  await fazer(`criar preço ${pr.lookup_key}: ${brl(pr.cents)} / ${pr.interval === "year" ? "ano" : "mês"} no produto ${prod.id}${antigos.length ? " (a chave passa do preço antigo para o novo)" : ""}`, () =>
    api("POST", "/prices", {
      product: prod.id, currency: "brl", unit_amount: pr.cents, recurring: { interval: pr.interval },
      lookup_key: pr.lookup_key, transfer_lookup_key: antigos.length ? "true" : undefined, nickname: pr.nickname,
    }, `catalogo-preco-${pr.lookup_key}-${prod.id}-${pr.cents}-${pr.interval}`));
  for (const a of antigos) {
    await fazer(`arquivar preço antigo ${a.id} (${brl(a.unit_amount ?? 0)}, produto ${a.product})`, () => api("POST", `/prices/${a.id}`, { active: "false" }));
  }
}

// ---------- Produto genérico antigo ----------

async function arquivarProdutoAntigo() {
  let antigo = null;
  try {
    antigo = await api("GET", `/products/${PRODUTO_ANTIGO}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  if (!antigo) return;
  const precos = await api("GET", "/prices", { product: PRODUTO_ANTIGO, active: "true", limit: 100 });
  for (const p of precos.data ?? []) {
    await fazer(`arquivar preço ${p.id} do produto antigo ${PRODUTO_ANTIGO}`, () => api("POST", `/prices/${p.id}`, { active: "false" }));
  }
  if (antigo.active) await fazer(`arquivar produto antigo ${PRODUTO_ANTIGO}`, () => api("POST", `/products/${PRODUTO_ANTIGO}`, { active: "false" }));
}

// ---------- Execução ----------

try {
  for (const prod of CATALOGO) {
    console.log(`\n${prod.id}`);
    await garantirProduto(prod);
    for (const pr of prod.prices) await garantirPreco(prod, pr);
  }
  console.log("");
  await arquivarProdutoAntigo();
} catch (e) {
  sair(`\nFalhou: ${e.message}${e.status ? ` (HTTP ${e.status})` : ""}. Rodar de novo é seguro.`);
}

if (!acoes.length) console.log("\nCatálogo em dia: nada a fazer.");
else if (!APLICAR) console.log(`\n${acoes.length} alteração(ões) pendente(s). Para aplicar: node scripts/stripe-catalogo.mjs --aplicar${LIVE ? " --live" : ""}`);
else console.log(`\nPronto: ${acoes.length} alteração(ões) aplicada(s).`);
