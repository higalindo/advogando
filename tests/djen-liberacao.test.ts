/** Horário de liberação da edição do DJEN: registro por dia, plano da rodada, resumo e cron no vercel.json. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const L = await import("../src/lib/djen-liberacao.ts");
const { DJEN_HORA_BRT, DJEN_MIN_BRT } = await import("../src/lib/djen-agenda.ts");

// Segunda 07/12/2026. Brasília = UTC−3: 03:00Z = 0h00, 06:20Z = 3h20.
const DIA = "2026-12-07";
const em = (hhmm: string) => new Date(`${DIA}T${hhmm}:00-03:00`).toISOString();
const aplicar = (sondagens: [string, Record<string, number>][]) =>
  sondagens.reduce<ReturnType<typeof L.aplicarSondagem> | null>((r, [h, totais]) => L.aplicarSondagem(r, DIA, { em: em(h), totais }), null)!;

test("relógio de Brasília", () => {
  assert.equal(L.diaBrt("2026-12-08T02:59:00Z"), "2026-12-07");
  assert.equal(L.diaBrt("2026-12-08T03:00:00Z"), "2026-12-08");
  assert.equal(L.minutosBrt("2026-12-07T11:24:00Z"), 8 * 60 + 24);
  assert.equal(L.horaBrt("2026-12-07T06:25:00Z"), "03:25");
  assert.equal(L.hhmm(5), "00:05");
  assert.equal(L.diaDaSemana("2026-12-07"), "segunda");
  assert.equal(L.diaUtilBrt("2026-12-06T12:00:00Z"), false); // domingo
  assert.equal(L.diaUtilBrt("2026-12-05T02:00:00Z"), true); // sábado em UTC, mas sexta 23h em Brasília
});

test("registro: último zero, primeira vez, total na primeira vez e último aumento", () => {
  const r = aplicar([
    ["00:00", { geral: 0, TJSP: 0 }],
    ["00:10", { geral: 0, TJSP: 0 }],
    ["00:20", { geral: 800, TJSP: 0 }],
    ["00:30", { geral: 800, TJSP: 300 }],
    ["00:40", { geral: 4000, TJSP: 300 }],
    ["00:50", { geral: 4000, TJSP: 2500 }],
    ["01:00", { geral: 4000, TJSP: 2500 }],
  ]);
  assert.equal(L.horaBrt(r.primeira!.em), "00:20");
  assert.deepEqual(r.primeira!.totais, { geral: 800, TJSP: 0 });
  assert.equal(L.horaBrt(r.zero_ate), "00:10");
  assert.equal(L.horaBrt(r.conferido_em), "01:00");
  const g = r.alvos.geral, sp = r.alvos.TJSP;
  assert.deepEqual([L.horaBrt(g.zero_ate), L.horaBrt(g.primeira_em), g.total_primeira, g.total, L.horaBrt(g.ultimo_aumento_em), g.sem_aumento], ["00:10", "00:20", 800, 4000, "00:40", 2]);
  assert.deepEqual([L.horaBrt(sp.zero_ate), L.horaBrt(sp.primeira_em), sp.total_primeira, sp.total, L.horaBrt(sp.ultimo_aumento_em), sp.sem_aumento], ["00:20", "00:30", 300, 2500, "00:50", 1]);

  const l = L.linhaDoDia(r);
  // o geral tem coluna própria; os totais dos tribunais usam a mesma base (cada um na sua 1ª vez / no fim)
  assert.deepEqual(l, {
    dia: DIA, liberadaMin: 20, zeroAteMin: 10, conferidoMin: 60, geralPrimeira: 800, tribunaisPrimeira: 300, totalFinal: 2500,
    teto: false, parouMin: 50, parouDesdeMin: 40, crescendoNoFim: false,
  });
});

test("registro: só o geral respondeu na primeira vez não mistura geral com tribunais", () => {
  const l = L.linhaDoDia(aplicar([["00:00", { geral: 0 }], ["00:10", { geral: 10000 }]]));
  assert.deepEqual([l.geralPrimeira, l.tribunaisPrimeira, l.totalFinal, l.parouMin], [10000, null, null, null]);
  const depois = L.linhaDoDia(aplicar([["00:10", { geral: 10000 }], ["00:20", { TJSP: 5000, TJMG: 0 }], ["00:30", { TJSP: 5000, TJMG: 3000 }]]));
  assert.deepEqual([depois.geralPrimeira, depois.tribunaisPrimeira, depois.totalFinal], [10000, 8000, 8000]);
});

test("registro: rodada sem o alvo geral não mexe no limite inferior do dia", () => {
  // geral falhou às 00:00 (timeout); tribunais zerados não provam que a edição não saiu
  const parcial = aplicar([["00:00", { TJSP: 0 }]]);
  assert.equal(parcial.zero_ate, null);
  assert.equal(parcial.conferido_em, null);
  assert.equal(L.horaBrt(parcial.alvos.TJSP.zero_ate), "00:00", "o zero do tribunal fica no registro do tribunal");
  const r = aplicar([["00:00", { TJSP: 0 }], ["00:10", { geral: 10000, TJSP: 0 }]]);
  const l = L.linhaDoDia(r);
  assert.deepEqual([l.liberadaMin, l.zeroAteMin, l.conferidoMin], [10, null, 10]);
  assert.equal(L.resumoLiberacao([l], 504).jaNoAr, 1);
  // com o geral zerado medido antes, o limite é o do geral, não o da rodada parcial seguinte
  const comGeral = aplicar([["02:00", { geral: 0, TJSP: 0 }], ["02:10", { TJSP: 0 }], ["02:20", { geral: 9000, TJSP: 0 }]]);
  assert.equal(L.horaBrt(comGeral.zero_ate), "02:00");
  assert.equal(L.horaBrt(comGeral.primeira!.em), "02:20");
  // depois da liberação, rodada só de tribunais (geral no teto) atualiza a última conferência do dia
  assert.equal(L.horaBrt(aplicar([["02:20", { geral: 10000, TJSP: 0 }], ["02:30", { TJSP: 0 }]]).conferido_em), "02:30");
});

test("registro: último aumento guarda a conferência anterior e marca dia que ainda crescia no fim da janela", () => {
  // conferência de hora em hora: lote visto às 11:00, depois de conferir às 10:00
  const r = aplicar([["00:00", { geral: 10000, TJSP: 2000 }], ["10:00", { TJSP: 2000 }], ["11:00", { TJSP: 9000 }]]);
  assert.deepEqual([L.horaBrt(r.alvos.TJSP.ultimo_aumento_em), L.horaBrt(r.alvos.TJSP.aumento_desde)], ["11:00", "10:00"]);
  const l = L.linhaDoDia(r);
  assert.deepEqual([l.parouMin, l.parouDesdeMin, l.crescendoNoFim], [660, 600, false]);
  // aumento na primeira conferência do alvo: sem limite inferior
  assert.equal(L.linhaDoDia(aplicar([["00:00", { geral: 10000, TJSP: 2000 }]])).parouDesdeMin, null);
  // limite inferior do dia = o maior "desde" entre os tribunais, anterior ao último aumento
  const dois = L.linhaDoDia(aplicar([["03:00", { TJSP: 100, TJMG: 0 }], ["03:10", { TJSP: 100, TJMG: 50 }], ["03:20", { TJSP: 400, TJMG: 50 }]]));
  assert.deepEqual([dois.parouMin, dois.parouDesdeMin], [200, 190]);
  // aumento às 12:10 ou depois: a janela (13:00) acaba antes de 6 rodadas sem aumento
  assert.equal(L.linhaDoDia(aplicar([["12:00", { TJSP: 100 }], ["12:50", { TJSP: 900 }]])).crescendoNoFim, true);
  assert.equal(L.linhaDoDia(aplicar([["11:50", { TJSP: 100 }], ["12:00", { TJSP: 900 }]])).crescendoNoFim, false);
});

test("registro: edição já no ar na primeira conferência não tem limite inferior", () => {
  const r = aplicar([["00:00", { geral: 10000, TJSP: 2696 }]]);
  const l = L.linhaDoDia(r);
  assert.equal(l.liberadaMin, 0);
  assert.equal(l.zeroAteMin, null);
  assert.deepEqual([l.geralPrimeira, l.tribunaisPrimeira, l.totalFinal], [10000, 2696, 2696]);
});

test("registro: dia sem edição (feriado) fica como não liberada", () => {
  const l = L.linhaDoDia(aplicar([["00:00", { geral: 0, TJSP: 0 }], ["12:50", { geral: 0, TJSP: 0 }]]));
  assert.deepEqual([l.liberadaMin, l.zeroAteMin, l.conferidoMin, l.totalFinal, l.parouMin], [null, 12 * 60 + 50, 12 * 60 + 50, 0, null]);
});

test("registro: idempotente, tolerante à ordem e não altera o registro recebido", () => {
  const a: [string, Record<string, number>] = ["02:00", { geral: 0, TJSP: 0 }];
  const b: [string, Record<string, number>] = ["02:10", { geral: 500, TJSP: 100 }];
  const c: [string, Record<string, number>] = ["02:20", { geral: 900, TJSP: 100 }];
  const certo = aplicar([a, b, c]);
  assert.deepEqual(aplicar([a, b, c, c]), certo, "a mesma sondagem duas vezes não muda nada");
  assert.deepEqual(aplicar([a, b, b, c]), certo);
  // duas rodadas que se cruzam (b gravada depois de c): mesmos horários e totais
  const cruzado = aplicar([a, c, b]);
  assert.equal(cruzado.primeira!.em, certo.primeira!.em);
  assert.deepEqual(cruzado.primeira!.totais, certo.primeira!.totais);
  assert.equal(cruzado.zero_ate, certo.zero_ate);
  for (const n of ["geral", "TJSP"]) {
    for (const campo of ["primeira_em", "total_primeira", "zero_ate", "total", "conferido_em"] as const) assert.equal(cruzado.alvos[n][campo], certo.alvos[n][campo], `${n}.${campo}`);
  }
  assert.equal(cruzado.alvos.geral.ultimo_aumento_em, certo.alvos.geral.ultimo_aumento_em);
  // zero que chega atrasado, depois da liberação, não vira "último zero" errado nem apaga a liberação
  const atrasado = aplicar([b, a]);
  assert.equal(L.horaBrt(atrasado.zero_ate), "02:00");
  assert.equal(L.horaBrt(atrasado.primeira!.em), "02:10");
  const zeroDepois = aplicar([b, ["02:30", { geral: 0, TJSP: 0 }]]); // API oscilou para zero: ignora
  assert.equal(zeroDepois.zero_ate, null);
  assert.equal(zeroDepois.alvos.geral.total, 500);
  // imutabilidade
  const base = aplicar([a]);
  const copia = structuredClone(base);
  L.aplicarSondagem(base, DIA, { em: em("02:10"), totais: { geral: 5 } });
  assert.deepEqual(base, copia);
  // sondagem vazia (429 logo na primeira chamada) não cria nada
  assert.deepEqual(L.aplicarSondagem(base, DIA, { em: em("02:20"), totais: {} }), base);
});

test("estado: grava no dia de Brasília e guarda só 90 dias", () => {
  let e = L.lerEstado(null);
  assert.deepEqual(e, { versao: 1, dias: {} });
  assert.deepEqual(L.lerEstado("lixo"), { versao: 1, dias: {} });
  e = L.registrarSondagem(e, { em: "2026-08-31T05:00:00Z", totais: { geral: 3 } });
  e = L.registrarSondagem(e, { em: "2026-09-09T05:00:00Z", totais: { geral: 3 } });
  e = L.registrarSondagem(e, { em: "2026-12-08T02:30:00Z", totais: { geral: 7 } }); // 23h30 de 07/12 em Brasília
  assert.deepEqual(Object.keys(e.dias).sort(), ["2026-09-09", "2026-12-07"]);
  assert.equal(e.dias["2026-12-07"].alvos.geral.total, 7);
  assert.deepEqual(L.lerEstado(JSON.parse(JSON.stringify(e))), e);
});

test("plano da rodada: janela, teto e estabilidade", () => {
  const alvos = ["geral", "TJSP", "TRT2"];
  const as = (h: string) => new Date(em(h));
  // fim de semana e depois das 13h: nada
  assert.equal(L.planoDaRodada(null, new Date("2026-12-06T08:00:00-03:00"), alvos).motivo, "fora_da_janela");
  assert.equal(L.planoDaRodada(null, as("13:10"), alvos).motivo, "fora_da_janela");
  assert.equal(L.planoDaRodada(null, as("13:00"), alvos).sondar, true);
  // sem registro: sonda tudo
  assert.deepEqual(L.planoDaRodada(null, as("00:00"), alvos), { sondar: true, alvos, motivo: "sondar" });
  // alvo no teto sai da lista
  const r = aplicar([["03:00", { geral: 10000, TJSP: 2000, TRT2: 0 }]]);
  assert.deepEqual(L.planoDaRodada(r, as("03:10"), alvos).alvos, ["TJSP", "TRT2"]);
  // todos no teto: não chama a API
  const cheio = aplicar([["03:00", { geral: 10000, TJSP: 10000, TRT2: 12000 }]]);
  assert.deepEqual(L.planoDaRodada(cheio, as("03:10"), alvos), { sondar: false, alvos: [], motivo: "teto" });
  // antes das 09:00 (a busca roda às 08:24) a sonda nunca espaça, mesmo com tudo parado há horas
  const rodadas = (hs: string[], totais: Record<string, number>) => hs.map((h): [string, Record<string, number>] => [h, totais]);
  const cedo = aplicar([["03:00", { geral: 10000, TJSP: 2000, TRT2: 50 }], ...rodadas(["03:10", "03:20", "03:30", "03:40", "03:50", "04:00", "04:10"], { TJSP: 2000, TRT2: 50 })]);
  assert.equal(cedo.alvos.TJSP.sem_aumento, 7);
  for (const h of ["04:20", "08:10", "08:30", "08:50"]) assert.deepEqual(L.planoDaRodada(cedo, as(h), alvos), { sondar: true, alvos: ["TJSP", "TRT2"], motivo: "sondar" }, h);
  // depois das 09:00, 6 rodadas sem aumento: só a rodada do minuto :00
  const parado = aplicar([["09:00", { geral: 10000, TJSP: 2000, TRT2: 50 }], ...rodadas(["09:10", "09:20", "09:30", "09:40", "09:50"], { TJSP: 2000, TRT2: 50 })]);
  assert.equal(parado.alvos.TJSP.sem_aumento, 5);
  assert.equal(L.planoDaRodada(parado, as("10:00"), alvos).sondar, true, "5 rodadas ainda não é estável");
  const estavel = L.aplicarSondagem(parado, DIA, { em: em("10:00"), totais: { TJSP: 2000, TRT2: 50 } });
  assert.equal(L.planoDaRodada(estavel, as("10:10"), alvos).motivo, "estavel");
  assert.equal(L.planoDaRodada(estavel, as("10:50"), alvos).sondar, false);
  assert.equal(L.planoDaRodada(estavel, as("11:00"), alvos).sondar, true);
  // lote tardio zera o contador e a sonda volta ao ritmo normal
  const lote = L.aplicarSondagem(estavel, DIA, { em: em("11:00"), totais: { TJSP: 6000, TRT2: 50 } });
  assert.equal(L.planoDaRodada(lote, as("11:10"), alvos).sondar, true);
  // tribunal ainda zerado não conta como "sem aumento": enquanto ele não sai, continua a cada 10 minutos
  const esperando = aplicar([["09:00", { geral: 10000, TJSP: 2000, TRT2: 0 }], ...rodadas(["09:10", "09:20", "09:30", "09:40", "09:50", "10:00", "10:10"], { TJSP: 2000, TRT2: 0 })]);
  assert.deepEqual([esperando.alvos.TJSP.sem_aumento, esperando.alvos.TRT2.sem_aumento], [7, 0]);
  assert.equal(L.planoDaRodada(esperando, as("10:20"), alvos).sondar, true);
  // dia ainda zerado nunca fica "estável"
  const zerado = aplicar(rodadas(["09:00", "09:10", "09:20", "09:30", "09:40", "09:50", "10:00"], { geral: 0, TJSP: 0, TRT2: 0 }));
  assert.equal(L.planoDaRodada(zerado, as("10:10"), alvos).sondar, true);
});

test("mediana", () => {
  assert.equal(L.mediana([]), null);
  assert.equal(L.mediana([7]), 7);
  assert.equal(L.mediana([30, 10, 20]), 20);
  assert.equal(L.mediana([10, 20, 30, 41]), 25); // média dos dois do meio
  assert.equal(L.mediana([10, 21]), 16); // 15,5 arredonda para cima
});

test("resumo: faixas e comparação com o horário da busca (8h24)", () => {
  const busca = DJEN_HORA_BRT * 60 + DJEN_MIN_BRT;
  assert.equal(busca, 504);
  const linha = (dia: string, lib: number | null, parou: number | null, extra: Partial<ReturnType<typeof L.linhaDoDia>> = {}) =>
    ({ dia, liberadaMin: lib, zeroAteMin: lib === null ? 770 : lib - 10, conferidoMin: 770, geralPrimeira: lib === null ? null : 10, tribunaisPrimeira: lib === null ? null : 10, totalFinal: 100,
      teto: false, parouMin: parou, parouDesdeMin: parou === null ? null : parou - 10, crescendoNoFim: false, ...extra });
  const linhas = [
    linha("2026-12-01", 120, 400),
    linha("2026-12-02", 130, 510),             // aumento visto às 8h30, conferência anterior às 8h20: a busca das 8h24 caiu no meio (incerto)
    linha("2026-12-03", 100, 504),             // parou exatamente às 8h24: a busca não rodou "antes"
    linha("2026-12-04", 520, 600),             // liberou depois da busca (última zerada às 8h30)
    linha("2026-12-07", 0, 780, { zeroAteMin: null, teto: true, crescendoNoFim: true }),
    linha("2026-12-08", null, null),           // feriado: não conta
  ];
  const r = L.resumoLiberacao(linhas, busca, "2026-12-08", true);
  assert.equal(r.diasMedidos, 5);
  assert.equal(r.coletando, false);
  assert.deepEqual(r.liberacao, { cedo: 0, tarde: 520, mediana: 120 });
  assert.deepEqual(r.parou, { cedo: 400, tarde: 780, mediana: 510 });
  assert.equal(r.buscaAntesDeCompleta, 2, "04/12 (590 a 600) e 07/12 (770 a 780)");
  assert.equal(r.buscaIncerta, 1, "02/12: entre 500 e 510");
  assert.equal(r.buscaAntesDeLiberar, 1);
  assert.equal(r.crescendoNoFim, 1);
  // lote visto às 09:00 com a conferência anterior às 08:00 (sonda espaçada): incerto, não "antes"
  const espacado = L.resumoLiberacao([linha("2026-12-09", 0, 540, { parouDesdeMin: 480 })], busca);
  assert.deepEqual([espacado.buscaAntesDeCompleta, espacado.buscaIncerta], [0, 1]);
  // sem limite inferior conhecido e aumento visto depois da busca: incerto
  assert.deepEqual(L.resumoLiberacao([linha("2026-12-09", 0, 540, { parouDesdeMin: null })], busca).buscaIncerta, 1);
  // liberação vista às 08:30 com a última zerada às 08:20: não dá para afirmar que a busca rodou antes
  assert.equal(L.resumoLiberacao([linha("2026-12-09", 510, 600)], busca).buscaAntesDeLiberar, 0);
  assert.equal(r.jaNoAr, 1);
  assert.equal(r.comTeto, 1);
  // hoje ainda dentro da janela fica de fora; com menos de 5 dias, "coletando"
  const parcial = L.resumoLiberacao(linhas, busca, "2026-12-07", false);
  assert.equal(parcial.diasMedidos, 4);
  assert.equal(parcial.coletando, true);
  assert.equal(L.resumoLiberacao([], busca).liberacao, null);
  assert.equal(L.janelaEncerrada(new Date("2026-12-07T12:00:00-03:00")), false);
  assert.equal(L.janelaEncerrada(new Date("2026-12-07T13:06:00-03:00")), true);
  assert.equal(L.janelaEncerrada(new Date("2026-12-06T09:00:00-03:00")), true);
});

test("total da resposta da API", () => {
  assert.equal(L.totalDaResposta({ status: "success", count: 2696, items: [] }), 2696);
  assert.equal(L.totalDaResposta({ count: "10000" }), 10000);
  assert.equal(L.totalDaResposta({ count: 0 }), 0);
  assert.equal(L.totalDaResposta({ items: [] }), null);
  assert.equal(L.totalDaResposta(null), null);
  assert.equal(L.totalDaResposta({ count: -1 }), null);
});

test("pouca vaga no limite por minuto (X-RateLimit-Remaining) encerra a rodada", () => {
  assert.equal(L.poucaVaga("19"), false);
  assert.equal(L.poucaVaga("7"), false);
  assert.equal(L.poucaVaga("6"), true);
  assert.equal(L.poucaVaga("0"), true);
  assert.equal(L.poucaVaga(null), false, "sem o cabeçalho, segue");
  assert.equal(L.poucaVaga(""), false);
  assert.equal(L.poucaVaga("abc"), false);
  assert.ok(readFileSync(new URL("../src/lib/djen-liberacao-sonda.ts", import.meta.url), "utf8").includes('poucaVaga(res.headers.get("x-ratelimit-remaining"))'));
});

test("vercel.json: sonda a cada 10 minutos, 0h00–13h00 de Brasília (3h00–16h00 UTC), seg a sex; no máximo 5 alvos", () => {
  const crons = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).crons as { path: string; schedule: string }[];
  assert.deepEqual(crons.filter((c) => c.path === "/api/cron/djen/liberacao").map((c) => c.schedule), ["*/10 3-15 * * 1-5", "0 16 * * 1-5"]);
  // a última rodada (16:00 UTC = 13:00 de Brasília) está dentro da janela do plano
  assert.equal(L.planoDaRodada(null, new Date("2026-12-07T16:00:20Z")).sondar, true);
  assert.equal(L.JANELA_FIM_MIN, 13 * 60);
  assert.equal(L.INTERVALO_SONDA_MIN, 10);
  assert.ok(L.ALVOS_SONDADOS.length <= 5);
  assert.ok(readFileSync(new URL("../src/app/api/cron/djen/liberacao/route.ts", import.meta.url), "utf8").includes("isCronAuthorized(req)"));
});
