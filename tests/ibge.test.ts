import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const { validarCidadeIbge, municipiosIbge, limparCacheIbge, urlMunicipiosIbge } = await import("../src/lib/ibge.ts");

type Chamada = { url: string; revalidate?: number };

/** fetch simulado: responde a lista dada (ou falha), registrando as chamadas. */
function falsoIbge(resposta: unknown, opts: { status?: number; lancar?: boolean } = {}) {
  const chamadas: Chamada[] = [];
  const buscar = async (url: string, init?: { next?: { revalidate?: number } }) => {
    chamadas.push({ url, revalidate: init?.next?.revalidate });
    if (opts.lancar) throw new Error("rede fora");
    return new Response(JSON.stringify(resposta), { status: opts.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { buscar, chamadas };
}

const SP = [{ id: 1, nome: "São Paulo" }, { id: 2, nome: "São José dos Campos" }, { id: 3, nome: "Campinas" }, { id: 4, nome: "Mogi das Cruzes" }];

beforeEach(() => limparCacheIbge());

test("IBGE: cidade da lista é confirmada com o nome oficial (sem acento/maiúscula na digitação)", async () => {
  const f = falsoIbge(SP);
  const r = await validarCidadeIbge("sp", "sao jose dos campos", { buscar: f.buscar });
  assert.deepEqual(r, { ok: true, cidade: "São José dos Campos", uf: "SP", confirmada: true });
  assert.equal(f.chamadas[0].url, urlMunicipiosIbge("SP"));
  assert.equal(f.chamadas[0].url, "https://servicodados.ibge.gov.br/api/v1/localidades/estados/SP/municipios");
  assert.equal(f.chamadas[0].revalidate, 30 * 86_400); // cache longo do Next (30 dias)
});

test("IBGE: cidade fora da lista da UF é recusada", async () => {
  const f = falsoIbge(SP);
  const r = await validarCidadeIbge("SP", "Niterói", { buscar: f.buscar });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.erro, /Niterói/);
});

test("IBGE fora do ar (erro de rede, HTTP 500 ou resposta estranha): aceita a digitada sem confirmação", async () => {
  for (const f of [falsoIbge(null, { lancar: true }), falsoIbge({ erro: 1 }, { status: 500 }), falsoIbge({ nao: "lista" }), falsoIbge([])]) {
    limparCacheIbge();
    const r = await validarCidadeIbge("RJ", "  Niterói ", { buscar: f.buscar });
    assert.deepEqual(r, { ok: true, cidade: "Niterói", uf: "RJ", confirmada: false });
  }
});

test("IBGE: UF e tamanho conferidos antes de consultar", async () => {
  const f = falsoIbge(SP);
  assert.equal((await validarCidadeIbge("XX", "São Paulo", { buscar: f.buscar })).ok, false);
  assert.equal((await validarCidadeIbge("SP", "a", { buscar: f.buscar })).ok, false);
  assert.equal((await validarCidadeIbge("SP", "x".repeat(81), { buscar: f.buscar })).ok, false);
  assert.equal(f.chamadas.length, 0);
});

test("IBGE: lista em ordem alfabética e em cache na memória (uma consulta por UF)", async () => {
  const f = falsoIbge(SP);
  const a = await municipiosIbge("SP", { buscar: f.buscar });
  const b = await municipiosIbge("sp", { buscar: f.buscar });
  assert.deepEqual(a, ["Campinas", "Mogi das Cruzes", "São José dos Campos", "São Paulo"]);
  assert.deepEqual(b, a);
  assert.equal(f.chamadas.length, 1);
  // Falha não fica em cache: a próxima consulta tenta de novo.
  limparCacheIbge();
  const ruim = falsoIbge(null, { lancar: true });
  assert.equal(await municipiosIbge("MG", { buscar: ruim.buscar }), null);
  assert.equal(await municipiosIbge("MG", { buscar: ruim.buscar }), null);
  assert.equal(ruim.chamadas.length, 2);
});
