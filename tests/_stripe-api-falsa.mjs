// API da Stripe falsa para o teste do scripts/stripe-catalogo.mjs (carregada com --import; não é teste).
// Troca globalThis.fetch: produtos e preços ficam no JSON de STRIPE_FALSA_ESTADO, cada requisição vai para o
// mesmo arquivo em "chamadas". Nenhuma rede é usada.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const ARQ = process.env.STRIPE_FALSA_ESTADO;
const ler = () => (existsSync(ARQ) ? JSON.parse(readFileSync(ARQ, "utf8")) : { products: {}, prices: [], chamadas: [] });
const gravar = (s) => writeFileSync(ARQ, JSON.stringify(s, null, 2));
const resp = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname !== "api.stripe.com") throw new Error(`rede bloqueada no teste: ${u.hostname}`);
  const metodo = init.method ?? "GET";
  const corpo = Object.fromEntries(new URLSearchParams(init.body ?? ""));
  const s = ler();
  s.chamadas.push({ metodo, caminho: u.pathname, versao: init.headers?.["stripe-version"] ?? null, idem: init.headers?.["idempotency-key"] ?? null });
  const p = u.pathname.replace(/^\/v1/, "");
  let r;
  let m;
  if (metodo === "GET" && (m = /^\/products\/(\w+)$/.exec(p))) {
    r = s.products[m[1]] ? resp(200, s.products[m[1]]) : resp(404, { error: { message: "No such product", code: "resource_missing" } });
  } else if (metodo === "POST" && p === "/products") {
    s.products[corpo.id] = { id: corpo.id, name: corpo.name, description: corpo.description, active: true, statement_descriptor: corpo.statement_descriptor ?? null };
    r = resp(200, s.products[corpo.id]);
  } else if (metodo === "POST" && (m = /^\/products\/(\w+)$/.exec(p))) {
    const prod = s.products[m[1]];
    if (corpo.name) prod.name = corpo.name;
    if (corpo.description) prod.description = corpo.description;
    if (corpo.active) prod.active = corpo.active === "true";
    r = resp(200, prod);
  } else if (metodo === "GET" && p === "/prices") {
    const chaves = u.searchParams.getAll("lookup_keys[]");
    const prod = u.searchParams.get("product");
    const ativo = u.searchParams.get("active");
    const data = s.prices.filter((x) => (!chaves.length || chaves.includes(x.lookup_key)) && (!prod || x.product === prod) && (ativo == null || String(x.active) === ativo));
    r = resp(200, { object: "list", data });
  } else if (metodo === "POST" && p === "/prices") {
    if (corpo.transfer_lookup_key === "true") {
      for (const x of s.prices) if (x.lookup_key === corpo.lookup_key) x.lookup_key = null;
    } else if (s.prices.some((x) => x.lookup_key === corpo.lookup_key)) {
      gravar(s);
      return resp(400, { error: { message: "lookup_key em uso" } });
    }
    const novo = {
      id: `price_${s.prices.length + 1}`, product: corpo.product, currency: corpo.currency, unit_amount: Number(corpo.unit_amount),
      recurring: { interval: corpo["recurring[interval]"], interval_count: 1 }, lookup_key: corpo.lookup_key, nickname: corpo.nickname, active: true,
    };
    s.prices.push(novo);
    r = resp(200, novo);
  } else if (metodo === "POST" && (m = /^\/prices\/(\w+)$/.exec(p))) {
    const pr = s.prices.find((x) => x.id === m[1]);
    if (corpo.active) pr.active = corpo.active === "true";
    r = resp(200, pr);
  } else {
    r = resp(400, { error: { message: `rota não simulada: ${metodo} ${p}` } });
  }
  gravar(s);
  return r;
};
