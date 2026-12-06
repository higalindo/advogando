import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcularPrazo, pascoa, toISO, feriadosNacionaisDoAno, feriadosJFDoAno, completarFeriados, anosEntre,
} from "../src/lib/prazos.ts";

const dias = (hs: { day: string }[]) => hs.map((h) => h.day);

test("Páscoa: datas conhecidas", () => {
  assert.equal(toISO(pascoa(2026)), "2026-04-05");
  assert.equal(toISO(pascoa(2027)), "2027-03-28");
  assert.equal(toISO(pascoa(2028)), "2028-04-16");
  assert.equal(toISO(pascoa(2030)), "2030-04-21");
});

test("feriados por regra batem com o seed de 2026 e 2027 (Carnaval, Paixão e Corpus Christi como nacionais)", () => {
  const f26 = feriadosNacionaisDoAno(2026);
  for (const d of ["2026-01-01", "2026-02-16", "2026-02-17", "2026-04-03", "2026-04-21", "2026-05-01", "2026-06-04",
    "2026-09-07", "2026-10-12", "2026-11-02", "2026-11-15", "2026-11-20", "2026-12-25"]) assert.ok(dias(f26).includes(d), d);
  assert.equal(f26.length, 13);
  assert.ok(f26.every((h) => h.scope === "NACIONAL" && h.gerado));
  const f27 = dias(feriadosNacionaisDoAno(2027));
  for (const d of ["2027-02-08", "2027-02-09", "2027-03-26", "2027-05-27"]) assert.ok(f27.includes(d), d);
});

test("2028: Carnaval 28-29/02 (ano bissexto), Paixão 14/04, Corpus Christi 15/06", () => {
  const f = feriadosNacionaisDoAno(2028);
  const nome = (d: string) => f.find((h) => h.day === d)?.name;
  assert.equal(nome("2028-02-28"), "Carnaval");
  assert.equal(nome("2028-02-29"), "Carnaval");
  assert.equal(nome("2028-04-14"), "Sexta-feira da Paixão");
  assert.equal(nome("2028-06-15"), "Corpus Christi");
});

test("Consciência Negra (20/11) só é nacional a partir de 2024 (Lei 14.759/2023)", () => {
  assert.ok(!dias(feriadosNacionaisDoAno(2023)).includes("2023-11-20"));
  assert.ok(!dias(feriadosNacionaisDoAno(2010)).includes("2010-11-20"));
  assert.ok(dias(feriadosNacionaisDoAno(2024)).includes("2024-11-20"));
  assert.ok(dias(feriadosNacionaisDoAno(2030)).includes("2030-11-20"));
});

test("feriados da Justiça Federal por regra (Lei 5.010/66)", () => {
  const jf = dias(feriadosJFDoAno(2028));
  for (const d of ["2028-04-12", "2028-04-13", "2028-08-11", "2028-11-01", "2028-12-08"]) assert.ok(jf.includes(d), d);
});

test("completarFeriados: só preenche ano sem feriado nacional cadastrado e não duplica", () => {
  const cadastrados = [{ day: "2027-01-01", name: "Confraternização Universal", scope: "NACIONAL" }];
  const r = completarFeriados(cadastrados, anosEntre(2027, 2028));
  // 2027 tem linha NACIONAL: fica como está
  assert.equal(r.filter((h) => h.day.startsWith("2027")).length, 1);
  // 2028 não tem: entram os 13 por regra
  assert.equal(r.filter((h) => h.day.startsWith("2028")).length, 13);
  // feriado de tribunal não conta como nacional
  const soTribunal = completarFeriados([{ day: "2028-01-25", name: "Aniversário de SP", scope: "TJSP" }], [2028]);
  assert.ok(dias(soTribunal).includes("2028-02-28"));
  // JF só com federal
  assert.ok(!dias(completarFeriados([], [2028])).includes("2028-12-08"));
  assert.ok(dias(completarFeriados([], [2028], { federal: true })).includes("2028-12-08"));
  // lista completa não muda
  const cheio = feriadosNacionaisDoAno(2028);
  assert.equal(completarFeriados(cheio, [2028]), cheio);
});

test("prazo em 2028 sem feriado cadastrado não ignora o Carnaval e avisa que usou a regra", () => {
  // Disponibilizada qui 24/02/2028 → publicada sex 25/02 → 28 e 29/02 Carnaval → conta 01,02,03,06,07/03
  const holidays = completarFeriados([], anosEntre(2027, 2029));
  const r = calcularPrazo({ dataDisponibilizacao: "2028-02-24", dias: 5, contagem: "uteis", holidays });
  assert.equal(r.dataInicio, "2028-03-01");
  assert.equal(r.dataFim, "2028-03-07");
  assert.ok(r.avisos.some((a) => a.includes("2028") && a.includes("por regra")));
  // Sem o plano B, sairia antes (o bug que o plano B evita)
  const sem = calcularPrazo({ dataDisponibilizacao: "2028-02-24", dias: 5, contagem: "uteis", holidays: [] });
  assert.equal(sem.dataFim, "2028-03-03");
});

test("penal corrido que venceria no sábado 19/12 vai para depois da suspensão do art. 798-A", () => {
  // Disponibilizada sex 11/12/2026 → publicada seg 14/12 → dia 1 ter 15/12 … dia 5 sáb 19/12
  const r = calcularPrazo({ dataDisponibilizacao: "2026-12-11", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(r.dataInicio, "2026-12-15");
  assert.equal(r.dataFim, "2027-01-21");
  assert.ok(r.avisos.some((a) => a.includes("798-A")));
  // Réu preso: o prazo corre no recesso e a prorrogação é para o dia útil seguinte (seg 21/12)
  const preso = calcularPrazo({ dataDisponibilizacao: "2026-12-11", dias: 5, contagem: "corridos", holidays: [], reuPreso: true });
  assert.equal(preso.dataFim, "2026-12-21");
});
