/** Busca diária do DJEN: dias úteis às 8h24 de Brasília (11:24 UTC), igual ao vercel.json. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { ultimaBuscaPrevista, proximaBuscaPrevista, inicioDaBuscaDeHoje } = await import("../src/lib/djen-agenda.ts");

test("busca diária às 8h24 de Brasília", () => {
  // quarta 09/12/2026, 8h23 BRT: a de hoje ainda não rodou; a última foi terça 8h24
  assert.equal(ultimaBuscaPrevista(new Date("2026-12-09T11:23:00Z")).toISOString(), "2026-12-08T11:24:00.000Z");
  assert.equal(proximaBuscaPrevista(new Date("2026-12-09T11:23:00Z")).toISOString(), "2026-12-09T11:24:00.000Z");
  // 8h24 em ponto: já conta a de hoje
  assert.equal(ultimaBuscaPrevista(new Date("2026-12-09T11:24:00Z")).toISOString(), "2026-12-09T11:24:00.000Z");
  assert.equal(inicioDaBuscaDeHoje(new Date("2026-12-09T15:00:00Z")), "2026-12-09T11:24:00.000Z");
  // sexta depois da busca: a próxima é segunda
  assert.equal(proximaBuscaPrevista(new Date("2026-12-11T12:00:00Z")).toISOString(), "2026-12-14T11:24:00.000Z");
  // segunda antes das 8h24: a última foi sexta
  assert.equal(ultimaBuscaPrevista(new Date("2026-12-14T10:00:00Z")).toISOString(), "2026-12-11T11:24:00.000Z");
});

test("vercel.json roda a busca às 11:24 UTC de segunda a sexta", () => {
  const crons = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).crons as { path: string; schedule: string }[];
  const djen = crons.filter((c) => c.path === "/api/cron/djen").map((c) => c.schedule);
  assert.deepEqual(djen, ["24,44 11 * * 1-5", "4 12-23 * * 1-5"]);
});
