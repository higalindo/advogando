import { test } from "node:test";
import assert from "node:assert/strict";
import {
  escritorioComCaptura, testeReservadoSemCartao, dentroDaJanelaSemCartao, buscaSemCartaoDevida,
  horarioDeConferirSaude, oabAtrasada, oabsDentroDoLimite,
} from "../src/lib/djen-acesso.ts";

const H = 3_600_000, D = 24 * H;
const AGORA = Date.parse("2026-12-09T15:00:00Z"); // quarta, 12h em Brasília
const iso = (t: number) => new Date(t).toISOString();

test("captura diária: só teste com cartão ou assinatura ativos", () => {
  assert.equal(escritorioComCaptura({ status: "active", trial_ends_at: null }, AGORA), true);
  assert.equal(escritorioComCaptura({ status: "past_due", trial_ends_at: null }, AGORA), true);
  assert.equal(escritorioComCaptura({ status: "trialing", trial_ends_at: iso(AGORA + D) }, AGORA), true);
  assert.equal(escritorioComCaptura({ status: "trialing", trial_ends_at: iso(AGORA - H) }, AGORA), false);
  assert.equal(escritorioComCaptura({ status: "trialing", trial_ends_at: null }, AGORA), false); // reservado, sem cartão
  assert.equal(escritorioComCaptura({ status: "expired", trial_ends_at: null }, AGORA), false);
});

test("teste reservado sem cartão e janela de 3 dias", () => {
  assert.equal(testeReservadoSemCartao({ status: "trialing", trial_ends_at: null }), true);
  assert.equal(testeReservadoSemCartao({ status: "trialing", trial_ends_at: iso(AGORA + D) }), false);
  assert.equal(testeReservadoSemCartao({ status: "expired", trial_ends_at: null }), false);
  const f = (criado: number) => ({ status: "trialing", trial_ends_at: null, created_at: iso(criado) });
  assert.equal(dentroDaJanelaSemCartao(f(AGORA - 2 * D), AGORA), true);
  assert.equal(dentroDaJanelaSemCartao(f(AGORA - 3 * D - H), AGORA), false);
  assert.equal(dentroDaJanelaSemCartao({ status: "trialing", trial_ends_at: null, created_at: null }, AGORA), false);
});

test("busca sem cartão: inicial incompleta continua; depois no máximo 1 a cada 20 h", () => {
  const f = { status: "trialing", trial_ends_at: null, created_at: iso(AGORA - D) };
  const oab = (o: Partial<{ created_at: string; last_synced_at: string | null; first_backfill_done: boolean }>) =>
    ({ created_at: iso(AGORA - D), last_synced_at: null, first_backfill_done: true, ...o });
  // recém-criada: a busca do onboarding está rodando
  assert.equal(buscaSemCartaoDevida(f, oab({ created_at: iso(AGORA - 5 * 60_000), first_backfill_done: false }), AGORA), false);
  assert.equal(buscaSemCartaoDevida(f, oab({ first_backfill_done: false, last_synced_at: iso(AGORA - H) }), AGORA), true);
  assert.equal(buscaSemCartaoDevida(f, oab({ last_synced_at: iso(AGORA - 2 * H) }), AGORA), false);
  assert.equal(buscaSemCartaoDevida(f, oab({ last_synced_at: iso(AGORA - 21 * H) }), AGORA), true);
  // passou dos 3 dias ou cadastrou o cartão: não busca por aqui
  assert.equal(buscaSemCartaoDevida({ ...f, created_at: iso(AGORA - 4 * D) }, oab({ last_synced_at: iso(AGORA - 30 * H) }), AGORA), false);
  assert.equal(buscaSemCartaoDevida({ ...f, trial_ends_at: iso(AGORA + 6 * D) }, oab({ last_synced_at: null }), AGORA), false);
});

test("saúde: confere só em dia útil, das 12h às 23h de Brasília", () => {
  assert.equal(horarioDeConferirSaude(AGORA), true); // quarta 12h BRT
  assert.equal(horarioDeConferirSaude(Date.parse("2026-12-09T14:00:00Z")), false); // 11h BRT: folga da busca das 9h
  assert.equal(horarioDeConferirSaude(Date.parse("2026-12-09T11:00:00Z")), false); // 8h BRT
  assert.equal(horarioDeConferirSaude(Date.parse("2026-12-10T02:30:00Z")), true); // quarta 23h30 BRT
  assert.equal(horarioDeConferirSaude(Date.parse("2026-12-12T15:00:00Z")), false); // sábado
});

test("saúde: OAB atrasada sem sucesso desde a busca diária (9h BRT), passada a folga de 3 h", () => {
  const base = { created_at: iso(AGORA - 30 * D), last_synced_at: null, first_backfill_done: true };
  // quarta: busca das 9h BRT = 12:00 UTC
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-09T12:30:00Z" }, AGORA), false);
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-08T12:10:00Z" }, Date.parse("2026-12-09T14:00:00Z")), false); // ainda na folga
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-08T12:10:00Z" }, AGORA), true);
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: null }, AGORA), true);
  // segunda: a anterior foi sexta; atraso só depois das 12h BRT de segunda
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-04T12:05:00Z" }, Date.parse("2026-12-07T13:00:00Z")), false);
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-04T12:05:00Z" }, Date.parse("2026-12-07T16:00:00Z")), true);
  // fim de semana: vale a busca de sexta
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-04T12:05:00Z" }, Date.parse("2026-12-06T15:00:00Z")), false);
  // OAB criada depois da busca de hoje não conta
  assert.equal(oabAtrasada({ ...base, created_at: "2026-12-09T13:00:00Z", last_sync_ok_at: null }, AGORA), false);
  // noite (22h BRT): conta desde a busca das 9h do mesmo dia
  const noite = Date.parse("2026-12-10T01:00:00Z");
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-09T17:00:00Z" }, noite), false);
  assert.equal(oabAtrasada({ ...base, last_sync_ok_at: "2026-12-09T11:00:00Z" }, noite), true);
});

test("limite do plano: as mais antigas primeiro", () => {
  const l = [
    { id: "c", created_at: "2026-12-03" }, { id: "a", created_at: "2026-12-01" }, { id: "b", created_at: "2026-12-02" },
  ];
  assert.deepEqual(oabsDentroDoLimite(l, 2).map((x) => x.id), ["a", "b"]);
  assert.equal(oabsDentroDoLimite(l, 5).length, 3);
});
