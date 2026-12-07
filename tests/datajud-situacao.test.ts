import { test } from "node:test";
import assert from "node:assert/strict";
import { statusPeloRegistro, proximaConsultaDatajud, avisoDatajud, assuntosDatajud, isStatusDatajud } from "../src/lib/datajud-regras.ts";

const AGORA = Date.parse("2026-12-09T15:00:00Z");
const CHECADO = "2026-12-09T08:05:00Z";

test("status pelo que a rodada gravou (mensagens de src/lib/datajud.ts e syncAndamentos)", () => {
  assert.equal(statusPeloRegistro({ checadoEm: null }), null);
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: null, ultimoAndamentoEm: "2026-12-01T10:00:00Z" }), "ok");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: null, ultimoAndamentoEm: null }), "vazio");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: "Não encontrado no DataJud (processo sigiloso, recente ou ainda não enviado pelo tribunal)." }), "nao_encontrado");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: "Tribunal sem índice na API pública do DataJud." }), "sem_indice");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: "Índice api_publica_tjxx não encontrado no DataJud." }), "sem_indice");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: "DataJud indisponível: fetch failed" }), "fonte_indisponivel");
  assert.equal(statusPeloRegistro({ checadoEm: CHECADO, erro: "DataJud 502." }), "fonte_indisponivel");
});

test("próxima consulta: primeiro cron das 8h UTC depois de 20 h", () => {
  // consultado hoje 08:05 → +20h = amanhã 04:05 → amanhã 08:00
  assert.equal(proximaConsultaDatajud(CHECADO, AGORA), "2026-12-10T08:00:00.000Z");
  // consultado ontem 07:00 → +20h = hoje 03:00 (passado) → base agora 15:00 → amanhã 08:00
  assert.equal(proximaConsultaDatajud("2026-12-08T07:00:00Z", AGORA), "2026-12-10T08:00:00.000Z");
  // sem consulta, às 05:00 UTC → hoje 08:00
  assert.equal(proximaConsultaDatajud(null, Date.parse("2026-12-09T05:00:00Z")), "2026-12-09T08:00:00.000Z");
});

const base = { checadoEm: CHECADO, numero: "0001234-56.2019.8.26.0100", tribunal: "TJSP", temIndice: true, temChave: true };

test("aviso: nada a avisar com andamentos ou sem consulta", () => {
  assert.equal(avisoDatajud({ ...base, status: "ok" }, AGORA), null);
  assert.equal(avisoDatajud({ ...base, checadoEm: null }, AGORA), null);
});

test("aviso: tribunal fora da cobertura não tem nova tentativa", () => {
  const a = avisoDatajud({ ...base, tribunal: "STF", temIndice: false, checadoEm: null }, AGORA)!;
  assert.equal(a.status, "sem_indice");
  assert.equal(a.proximaEm, null);
  assert.match(a.motivo, /STF/);
});

test("aviso: não encontrado — antigo sugere sigilo, recente sugere ainda não indexado", () => {
  const antigo = avisoDatajud({ ...base, status: "nao_encontrado" }, AGORA)!;
  assert.equal(antigo.status, "nao_encontrado");
  assert.match(antigo.motivo, /segredo de justiça/);
  assert.equal(antigo.ultimaEm, CHECADO);
  assert.equal(antigo.proximaEm, "2026-12-10T08:00:00.000Z");
  const recente = avisoDatajud({ ...base, status: "nao_encontrado", numero: "0001234-56.2026.8.26.0100" }, AGORA)!;
  assert.match(recente.motivo, /ainda não foi indexado/);
});

test("aviso: vazio, fonte indisponível e chave ausente", () => {
  assert.equal(avisoDatajud({ ...base, status: "vazio" }, AGORA)!.status, "vazio");
  const fora = avisoDatajud({ ...base, status: "ok", fonteComErroDepois: true }, AGORA)!;
  assert.equal(fora.status, "fonte_indisponivel");
  assert.ok(fora.proximaEm);
  const semChave = avisoDatajud({ ...base, status: "nao_encontrado", temChave: false }, AGORA)!;
  assert.equal(semChave.proximaEm, null);
});

test("aviso: sem a coluna nova, deduz do datajud_erro", () => {
  const a = avisoDatajud({ ...base, status: null, erro: "Não encontrado no DataJud (processo sigiloso...)" }, AGORA)!;
  assert.equal(a.status, "nao_encontrado");
  assert.equal(avisoDatajud({ ...base, status: "qualquer", erro: null, ultimoAndamentoEm: "2026-11-01T00:00:00Z" }, AGORA), null);
});

test("assuntos: lista simples, lista de listas, principal primeiro, sem repetição", () => {
  assert.deepEqual(assuntosDatajud([{ codigo: 1, nome: "Indenização por Dano Moral" }, { codigo: 2, nome: "Rescisão do contrato" }]), ["Indenização por Dano Moral", "Rescisão do contrato"]);
  assert.deepEqual(assuntosDatajud([[{ nome: "A" }], [{ nome: "B", principal: true }], { nome: "a" }]), ["B", "A"]);
  assert.deepEqual(assuntosDatajud(null), []);
  assert.deepEqual(assuntosDatajud([{ nome: "X" }, { nome: "Y" }, { nome: "Z" }, { nome: "W" }], 2), ["X", "Y"]);
  assert.equal(isStatusDatajud("vazio"), true);
  assert.equal(isStatusDatajud("pulado"), false);
});
