import { test } from "node:test";
import assert from "node:assert/strict";
import { podeRemoverOab, umMesDepois } from "../src/lib/oab-permanencia.ts";

const d = (s: string) => Date.parse(s);

test("OAB incluída há menos de 1 mês não pode ser pausada", () => {
  const r = podeRemoverOab({ active: true, created_at: "2026-12-01T12:00:00Z" }, d("2026-12-20T12:00:00Z"));
  assert.equal(r.pode, false);
  if (!r.pode) assert.equal(r.liberaEm.toISOString(), "2027-01-01T12:00:00.000Z");
});

test("depois de 1 mês libera", () => {
  assert.equal(podeRemoverOab({ active: true, created_at: "2026-11-01T12:00:00Z" }, d("2026-12-01T12:00:00Z")).pode, true);
});

test("reativação recomeça o mês (ativada_em vale mais que created_at)", () => {
  const r = podeRemoverOab({ active: true, created_at: "2026-01-01T00:00:00Z", ativada_em: "2026-12-10T00:00:00Z" }, d("2026-12-20T00:00:00Z"));
  assert.equal(r.pode, false);
});

test("OAB já pausada ou sem data não trava", () => {
  assert.equal(podeRemoverOab({ active: false, created_at: "2026-12-19T00:00:00Z" }, d("2026-12-20T00:00:00Z")).pode, true);
  assert.equal(podeRemoverOab({ active: true }, d("2026-12-20T00:00:00Z")).pode, true);
});

test("fim de mês: 31/01 vira o último dia de fevereiro", () => {
  assert.equal(umMesDepois(new Date("2027-01-31T10:00:00Z")).toISOString(), "2027-02-28T10:00:00.000Z");
  assert.equal(umMesDepois(new Date("2028-01-31T10:00:00Z")).toISOString(), "2028-02-29T10:00:00.000Z");
  assert.equal(umMesDepois(new Date("2026-12-15T10:00:00Z")).toISOString(), "2027-01-15T10:00:00.000Z");
});
