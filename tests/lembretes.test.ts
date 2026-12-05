import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agendaPrefs, horaDoEscritorio, horaDoResumo, proximaRodada, avisarAgora,
  avisoFeriado, feriadoAteOFatal, entePublico,
} from "../src/lib/lembretes.ts";

const brt = (iso: string) => Date.parse(`${iso}-03:00`);

test("agendaPrefs: padrões e valores inválidos", () => {
  assert.deepEqual(agendaPrefs(null), { lembrete_agenda: true, lembrete_agenda_min: 60, lembrete_dia_inteiro: true });
  assert.deepEqual(agendaPrefs({ lembrete_agenda: false, lembrete_agenda_min: 1440, lembrete_dia_inteiro: false }),
    { lembrete_agenda: false, lembrete_agenda_min: 1440, lembrete_dia_inteiro: false });
  assert.equal(agendaPrefs({ lembrete_agenda_min: 7 }).lembrete_agenda_min, 60);
});

test("hora do resumo: pessoa x escritório", () => {
  assert.equal(horaDoEscritorio({ avisos: { resumo_hora: 8 } }), 8);
  assert.equal(horaDoEscritorio({ avisos: { resumo_hora: 20 } }), null);
  assert.equal(horaDoEscritorio(null), null);
  // conta antiga no padrão (7h) segue o escritório
  assert.equal(horaDoResumo({ digestHour: 7, prefs: {}, officeHour: 9 }), 9);
  // conta antiga que mudou a hora mantém a sua
  assert.equal(horaDoResumo({ digestHour: 6, prefs: {}, officeHour: 9 }), 6);
  assert.equal(horaDoResumo({ digestHour: 7, prefs: { resumo_hora_propria: true }, officeHour: 9 }), 7);
  assert.equal(horaDoResumo({ digestHour: 6, prefs: { resumo_hora_propria: false }, officeHour: 9 }), 9);
  assert.equal(horaDoResumo({ digestHour: 6, prefs: { resumo_hora_propria: false }, officeHour: null }), 6);
  assert.equal(horaDoResumo({ digestHour: null, prefs: {}, officeHour: null }), 7);
});

test("próxima rodada do cron", () => {
  assert.equal(proximaRodada(brt("2026-12-07T08:00:05")), brt("2026-12-07T09:00:00"));
  assert.equal(proximaRodada(brt("2026-12-07T11:00:00")), brt("2026-12-07T13:00:00"));
  assert.equal(proximaRodada(brt("2026-12-07T13:00:00")), brt("2026-12-07T14:00:00"));
  assert.equal(proximaRodada(brt("2026-12-07T20:00:00")), brt("2026-12-08T05:00:00"));
  assert.equal(proximaRodada(brt("2026-12-07T23:30:00")), brt("2026-12-08T05:00:00"));
});

test("aviso de compromisso sai na última rodada antes da hora desejada", () => {
  const now = brt("2026-12-07T08:00:00"), prox = proximaRodada(now);
  // 9h30 com 1 h de antecedência: desejado 8h30, a próxima rodada (9h) seria tarde → avisa agora
  assert.equal(avisarAgora(brt("2026-12-07T09:30:00"), 60, now, prox), true);
  // 10h30 com 1 h: desejado 9h30 → espera a rodada das 9h
  assert.equal(avisarAgora(brt("2026-12-07T10:30:00"), 60, now, prox), false);
  // já começou
  assert.equal(avisarAgora(brt("2026-12-07T07:30:00"), 60, now, prox), false);
  // de tarde: na rodada das 13h, 17h com 30 min espera a rodada das 16h
  const n13 = brt("2026-12-07T13:00:00");
  assert.equal(avisarAgora(brt("2026-12-07T17:00:00"), 30, n13, proximaRodada(n13)), false);
  // na última rodada (20h) avisa tudo até a manhã seguinte
  const n20 = brt("2026-12-07T20:00:00");
  assert.equal(avisarAgora(brt("2026-12-07T22:00:00"), 30, n20, proximaRodada(n20)), true);
  // 1 dia antes
  assert.equal(avisarAgora(brt("2026-12-08T08:30:00"), 1440, now, prox), true);
  assert.equal(avisarAgora(brt("2026-12-08T09:30:00"), 1440, now, prox), false);
});

test("frase do próximo feriado", () => {
  const por = new Map([
    ["TJPR", [{ day: "2026-12-08", scope: "TJPR" }]],
    ["TJSP", [{ day: "2026-12-11", scope: "TJSP" }]],
  ]);
  assert.equal(avisoFeriado("2026-12-07", por), "Amanhã (08/12) não conta prazo no TJPR");
  assert.equal(avisoFeriado("2026-12-09", por), "Sexta (11/12) não conta prazo no TJSP");
  assert.equal(avisoFeriado("2026-12-08", por), "Hoje não conta prazo no TJPR");
  assert.equal(avisoFeriado("2026-12-14", por), null);
  const nac = new Map([["TJSP", [{ day: "2026-12-25", scope: "NACIONAL" }]]]);
  assert.equal(avisoFeriado("2026-12-24", nac), "Amanhã (25/12) é feriado nacional: não conta prazo");
});

test("feriado entre a véspera e o fatal", () => {
  assert.equal(feriadoAteOFatal("2026-12-07", "2026-12-09", [{ day: "2026-12-08", scope: "TJPR" }], "TJPR"), "08/12 é feriado no TJPR");
  assert.equal(feriadoAteOFatal("2026-12-04", "2026-12-07", [], "TJPR"), null); // só fim de semana
});

test("ente público entre os destinatários", () => {
  assert.equal(entePublico([{ nome: "INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS" }]), "INSS");
  assert.equal(entePublico([{ nome: "Município de Curitiba" }]), "Município");
  assert.equal(entePublico([{ nome: "ESTADO DO PARANÁ" }]), "Estado");
  assert.equal(entePublico([{ nome: "Ministério Público do Estado de São Paulo" }]), "Ministério Público");
  assert.equal(entePublico(null, ["Fazenda Nacional", "Fulano"]), "Fazenda Pública");
  assert.equal(entePublico([{ nome: "João da Silva" }, { nome: "Banco XYZ S.A." }]), null);
});

test("feriado: dia listado como nacional e como do tribunal conta como nacional, em qualquer ordem", () => {
  const linhas = [{ day: "2026-12-25", scope: "TJPR" }, { day: "2026-12-25", scope: "NACIONAL" }];
  assert.equal(avisoFeriado("2026-12-24", new Map([["TJPR", linhas]])), "Amanhã (25/12) é feriado nacional: não conta prazo");
  assert.equal(avisoFeriado("2026-12-24", new Map([["TJPR", [...linhas].reverse()]])), "Amanhã (25/12) é feriado nacional: não conta prazo");
  assert.equal(feriadoAteOFatal("2026-12-24", "2026-12-28", linhas, "TJPR"), "25/12 é feriado nacional");
});
