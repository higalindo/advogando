import { test } from "node:test";
import assert from "node:assert/strict";
import { semanaAtual, isoValida } from "../src/app/app/(shell)/board/board-config.ts";

test("semanaAtual: segunda a domingo", () => {
  assert.deepEqual(semanaAtual("2026-12-05"), { de: "2026-11-30", ate: "2026-12-06" }); // sábado
  assert.deepEqual(semanaAtual("2026-12-06"), { de: "2026-11-30", ate: "2026-12-06" }); // domingo
  assert.deepEqual(semanaAtual("2026-11-30"), { de: "2026-11-30", ate: "2026-12-06" }); // segunda
  assert.deepEqual(semanaAtual("2027-01-01"), { de: "2026-12-28", ate: "2027-01-03" }); // virada do ano
});

test("isoValida", () => {
  assert.equal(isoValida("2026-02-29"), null);
  assert.equal(isoValida("2028-02-29"), "2028-02-29");
  assert.equal(isoValida("2026-13-01"), null);
  assert.equal(isoValida("x"), null);
  assert.equal(isoValida(undefined), null);
});
