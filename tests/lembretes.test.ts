import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agendaPrefs, horaDoEscritorio, horaDoResumo, proximaRodada, avisarAgora, fraseAutoRevisar, LINK_AUTO_REVISAR,
  avisoFeriado, feriadoAteOFatal, entePublico, diaInteiroAvisa, proximaRodadaAgenda, avisoTarefa,
  HORA_RESUMO_PADRAO, ehHoraResumoPadrao, ehRodada,
} from "../src/lib/lembretes.ts";

const brt = (iso: string) => Date.parse(`${iso}-03:00`);

test("agendaPrefs: padrões e valores inválidos", () => {
  assert.deepEqual(agendaPrefs(null), { lembrete_agenda: true, lembrete_agenda_min: 30, lembrete_dia_inteiro: true, lembrete_dia_inteiro_modo: "dia_8h" });
  assert.deepEqual(agendaPrefs({ lembrete_agenda: false, lembrete_agenda_min: 1440, lembrete_dia_inteiro: false }),
    { lembrete_agenda: false, lembrete_agenda_min: 1440, lembrete_dia_inteiro: false, lembrete_dia_inteiro_modo: "nao" });
  assert.equal(agendaPrefs({ lembrete_agenda_min: 7 }).lembrete_agenda_min, 30);
  assert.equal(agendaPrefs({ lembrete_agenda_min: 10 }).lembrete_agenda_min, 10);
  assert.equal(agendaPrefs({ lembrete_dia_inteiro_modo: "vespera_18h" }).lembrete_dia_inteiro_modo, "vespera_18h");
  assert.equal(agendaPrefs({ lembrete_dia_inteiro_modo: "xyz", lembrete_dia_inteiro: true }).lembrete_dia_inteiro_modo, "dia_8h");
});

test("dia inteiro: quando avisa cada modo", () => {
  assert.deepEqual(diaInteiroAvisa("dia_8h"), { dia: "8h", vespera: false });
  assert.deepEqual(diaInteiroAvisa("dia_resumo"), { dia: "resumo", vespera: false });
  assert.deepEqual(diaInteiroAvisa("vespera_18h"), { dia: null, vespera: true });
  assert.deepEqual(diaInteiroAvisa("vespera_e_dia"), { dia: "8h", vespera: true });
  assert.deepEqual(diaInteiroAvisa("nao"), { dia: null, vespera: false });
});

test("rodadas de 10 em 10 minutos da agenda", () => {
  assert.equal(proximaRodadaAgenda(brt("2026-12-07T08:00:05")), brt("2026-12-07T08:10:00"));
  assert.equal(proximaRodadaAgenda(brt("2026-12-07T08:55:00")), brt("2026-12-07T09:00:00"));
  // 12h cheia não tem rodada; 12h10 tem
  assert.equal(proximaRodadaAgenda(brt("2026-12-07T11:50:30")), brt("2026-12-07T12:10:00"));
  assert.equal(proximaRodadaAgenda(brt("2026-12-07T20:50:00")), brt("2026-12-08T05:00:00"));
  assert.equal(proximaRodadaAgenda(brt("2026-12-07T23:30:00")), brt("2026-12-08T05:00:00"));
  // 10 min antes de 14h30: sai na rodada das 14h20
  const now = brt("2026-12-07T14:20:00");
  assert.equal(avisarAgora(brt("2026-12-07T14:30:00"), 10, now, proximaRodadaAgenda(now)), true);
  assert.equal(avisarAgora(brt("2026-12-07T14:30:00"), 10, brt("2026-12-07T14:10:00"), proximaRodadaAgenda(brt("2026-12-07T14:10:00"))), false);
});

test("aviso de tarefa pelo vencimento", () => {
  assert.equal(avisoTarefa("2026-12-07", "2026-12-07"), "hoje");
  assert.equal(avisoTarefa("2026-12-08", "2026-12-07"), "amanha");
  assert.equal(avisoTarefa("2026-12-02", "2026-12-07"), "vencida");
  assert.equal(avisoTarefa("2026-12-01", "2026-12-07"), null);
  assert.equal(avisoTarefa("2026-12-10", "2026-12-07"), null);
  assert.equal(avisoTarefa(null, "2026-12-07"), null);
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
  assert.equal(horaDoResumo({ digestHour: 6, prefs: { resumo_hora_propria: false }, officeHour: null }), 9);
  assert.equal(horaDoResumo({ digestHour: null, prefs: {}, officeHour: null }), 9);
  // padrão novo: 9h (depois da busca diária no DJEN das 08:24/08:44); o 7 e o 10 antigos, nunca escolhidos, também viram 9h
  assert.equal(horaDoResumo({ digestHour: 7, prefs: {}, officeHour: null }), 9);
  assert.equal(horaDoResumo({ digestHour: 10, prefs: {}, officeHour: null }), 9);
  assert.equal(horaDoResumo({ digestHour: 10, prefs: {}, officeHour: 8 }), 8);
});

test("resumo da manhã: padrão 9h; 7h e 10h são horas de fábrica antigas; hora própria é respeitada", () => {
  assert.equal(HORA_RESUMO_PADRAO, 9);
  assert.ok(ehRodada(HORA_RESUMO_PADRAO, 0), "o cron de lembretes tem rodada às 9h de Brasília (12h UTC)");
  for (const h of [7, 9, 10]) {
    assert.equal(ehHoraResumoPadrao(h), true, `${h}h é hora de fábrica`);
    // sem a marca de hora própria: não escolheu, recebe no padrão (ou na hora do escritório)
    assert.equal(horaDoResumo({ digestHour: h, prefs: {}, officeHour: null }), 9);
    assert.equal(horaDoResumo({ digestHour: h, prefs: null, officeHour: 11 }), 11);
    // com a marca: a hora é da pessoa e fica
    assert.equal(horaDoResumo({ digestHour: h, prefs: { resumo_hora_propria: true }, officeHour: null }), h);
    assert.equal(horaDoResumo({ digestHour: h, prefs: { resumo_hora_propria: true }, officeHour: 6 }), h);
  }
  for (const h of [5, 6, 8, 11]) {
    assert.equal(ehHoraResumoPadrao(h), false);
    assert.equal(horaDoResumo({ digestHour: h, prefs: {}, officeHour: null }), h, "quem mudou a hora mantém a sua");
  }
  // escritório com hora gravada mantém a sua, inclusive 10h
  assert.equal(horaDoResumo({ digestHour: 7, prefs: {}, officeHour: 10 }), 10);
  assert.equal(horaDoResumo({ digestHour: 9, prefs: { resumo_hora_propria: false }, officeHour: 10 }), 10);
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

test("resumo da manhã: frase dos prazos agendados automaticamente a revisar", () => {
  assert.equal(fraseAutoRevisar(0), null);
  assert.equal(fraseAutoRevisar(-3), null);
  assert.equal(fraseAutoRevisar(Number.NaN), null);
  assert.equal(fraseAutoRevisar(1), "1 prazo agendado automaticamente espera revisão");
  assert.equal(fraseAutoRevisar(4), "4 prazos agendados automaticamente esperam revisão");
  assert.equal(LINK_AUTO_REVISAR, "/app/hoje#h-auto");
});
