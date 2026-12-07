import { test } from "node:test";
import assert from "node:assert/strict";
const { emojiFestivoBR } = await import("../src/app/app/(shell)/hoje/tempo.ts");

test("emoji festivo pela data de Brasília", () => {
  assert.equal(emojiFestivoBR(new Date("2026-12-07T12:00:00-03:00")), "🎄");
  assert.equal(emojiFestivoBR(new Date("2026-12-26T02:00:00Z")), "🎄"); // ainda 25/12 em Brasília
  assert.equal(emojiFestivoBR(new Date("2026-12-31T12:00:00-03:00")), "🎉");
  assert.equal(emojiFestivoBR(new Date("2027-01-06T12:00:00-03:00")), "🎉");
  assert.equal(emojiFestivoBR(new Date("2027-01-07T12:00:00-03:00")), null);
  assert.equal(emojiFestivoBR(new Date("2026-06-10T12:00:00-03:00")), null);
});
