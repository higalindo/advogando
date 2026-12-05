import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

const DIR = path.join(process.cwd(), "content", "blog");
const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const ISO = /^\d{4}-\d{2}-\d{2}$/;

test("posts do blog: date/updated em AAAA-MM-DD e nunca no futuro", () => {
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith(".md"))) {
    const { data } = matter(fs.readFileSync(path.join(DIR, f), "utf8"));
    assert.equal(typeof data.date, "string", `${f}: date deve ser string entre aspas`);
    assert.match(data.date, ISO, `${f}: date fora do formato`);
    assert.ok(data.date <= hoje, `${f}: date ${data.date} está no futuro`);
    if (data.updated !== undefined) {
      assert.equal(typeof data.updated, "string", `${f}: updated deve ser string entre aspas`);
      assert.match(data.updated, ISO, `${f}: updated fora do formato`);
      assert.ok(data.updated <= hoje, `${f}: updated ${data.updated} está no futuro`);
      assert.ok(data.updated >= data.date, `${f}: updated anterior a date`);
    }
  }
});
