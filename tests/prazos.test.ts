import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcularPrazo, diasUteisAte, dataPublicacaoDJEN, feriadosSet,
  calcularPrazoComDobro, regraDobro, isParaQuem, preClassificarPublicacao, categoriaPelaLeitura, isCategoriaPub,
  datasNoTexto, ehJuizado,
} from "../src/lib/prazos.ts";
import { META_DIAS_PADRAO } from "../src/lib/meta-interna.ts";

const nacionais = [
  { day: "2026-11-20", name: "Consciência Negra" },
  { day: "2026-12-08", name: "Dia da Justiça" },
];

test("15 dias úteis simples", () => {
  // Disponibilizada quarta 04/11/2026 -> publicada qui 05/11 -> início sex 06/11
  const r = calcularPrazo({ dataDisponibilizacao: "2026-11-04", dias: 15, contagem: "uteis", holidays: nacionais });
  assert.equal(r.dataPublicacao, "2026-11-05");
  assert.equal(r.dataInicio, "2026-11-06");
  // 06,09,10,11,12,13,16,17,18,19,(20 feriado),23,24,25,26,27 => dia 15 = 27/11
  assert.equal(r.dataFim, "2026-11-27");
});

test("disponibilização na sexta publica na segunda", () => {
  const r = calcularPrazo({ dataDisponibilizacao: "2026-11-06", dias: 5, contagem: "uteis", holidays: [] });
  assert.equal(r.dataPublicacao, "2026-11-09");
  assert.equal(r.dataInicio, "2026-11-10");
  assert.equal(r.dataFim, "2026-11-16");
});

test("recesso suspende a contagem em dias úteis", () => {
  // pub 17/12 (qui), início 18/12 (sex) = dia 1, 19/12 sábado, 20/12–20/01 suspenso, retoma 21/01
  const r = calcularPrazo({ dataDisponibilizacao: "2026-12-16", dias: 5, contagem: "uteis", holidays: nacionais });
  assert.equal(r.dataPublicacao, "2026-12-17");
  assert.equal(r.dataInicio, "2026-12-18");
  assert.equal(r.dataFim, "2027-01-26"); // 18/12=1, 21/01=2, 22=3, 25=4, 26=5
});

test("dias corridos prorroga vencimento em fim de semana", () => {
  // pub 05/11 (qui); 5 corridos => 10/11 (ter)
  const r = calcularPrazo({ dataDisponibilizacao: "2026-11-04", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(r.dataFim, "2026-11-10");
  // pub 05/11; 2 corridos => 07/11 sábado -> 09/11
  const r2 = calcularPrazo({ dataDisponibilizacao: "2026-11-04", dias: 2, contagem: "corridos", holidays: [] });
  assert.equal(r2.dataFim, "2026-11-09");
});

test("caso real conferido na tela do concorrente (TJPR, 08/12 conta)", () => {
  const nacionaisSemJF = [{ day: "2026-12-25", name: "Natal" }, { day: "2027-01-01", name: "Confraternização" }];
  const r = calcularPrazo({ dataDisponibilizacao: "2026-11-27", dias: 15, contagem: "uteis", holidays: nacionaisSemJF });
  assert.equal(r.dataPublicacao, "2026-11-30");
  assert.equal(r.dataInicio, "2026-12-01");
  assert.equal(r.dataFim, "2027-01-21");
  assert.equal(r.metaInterna, "2026-12-17");
});

test("penal: recesso suspende, salvo réu preso", () => {
  // pub 17/12 (qui); corridos começam 18/12. 5 dias: 18,19 + (20/12–20/01 suspenso) + 21,22,23 => 23/01 (sáb) -> 25/01
  const r = calcularPrazo({ dataDisponibilizacao: "2026-12-16", dias: 5, contagem: "corridos", holidays: [] });
  assert.equal(r.dataFim, "2027-01-25");
  const preso = calcularPrazo({ dataDisponibilizacao: "2026-12-16", dias: 5, contagem: "corridos", holidays: [], reuPreso: true });
  assert.equal(preso.dataFim, "2026-12-22");
});

test("prazo em dobro", () => {
  const r = calcularPrazo({ dataDisponibilizacao: "2026-11-06", dias: 5, contagem: "uteis", emDobro: true, holidays: [] });
  assert.equal(r.diasEfetivos, 10);
  assert.equal(r.dataFim, "2026-11-23");
});

test("disponibilização na sexta antes de segunda feriado: publica na terça, conta da quarta", () => {
  // Sex 30/10/2026 disponibilizada; seg 02/11 é Finados.
  // Publicação = 1º dia útil seguinte (ter 03/11); início = dia útil seguinte (qua 04/11).
  const finados = [{ day: "2026-11-02", name: "Finados" }];
  const r = calcularPrazo({ dataDisponibilizacao: "2026-10-30", dias: 5, contagem: "uteis", holidays: finados });
  assert.equal(r.dataPublicacao, "2026-11-03");
  assert.equal(r.dataInicio, "2026-11-04");
  // 04, 05, 06, 09, 10 => vence 10/11
  assert.equal(r.dataFim, "2026-11-10");
  assert.equal(dataPublicacaoDJEN("2026-10-30", finados), "2026-11-03");
  // Se a disponibilização fosse tratada como publicação, venceria um dia útil antes (09/11).
  assert.notEqual(r.dataFim, "2026-11-09");
});

test("meta interna configurável (0 a 10 dias úteis)", () => {
  const base = { dataDisponibilizacao: "2026-11-04", dias: 15, contagem: "uteis" as const, holidays: nacionais };
  assert.equal(calcularPrazo(base).metaInterna, "2026-11-25"); // motor sem meta informada: 2 (calculadora do site e demonstração)
  assert.equal(calcularPrazo({ ...base, metaDiasUteis: META_DIAS_PADRAO }).metaInterna, "2026-11-26"); // padrão de escritório novo: 1 dia útil antes
  assert.equal(calcularPrazo({ ...base, metaDiasUteis: 0 }).metaInterna, "2026-11-27");
  assert.equal(calcularPrazo({ ...base, metaDiasUteis: 3 }).metaInterna, "2026-11-24");
  assert.equal(calcularPrazo({ ...base, metaDiasUteis: 99 }).metaInterna, calcularPrazo({ ...base, metaDiasUteis: 10 }).metaInterna);
});

test("diasUteisAte: exclusivo no início, inclusivo no fim, negativo no passado", () => {
  const f = feriadosSet(nacionais);
  assert.equal(diasUteisAte("2026-11-04", "2026-11-04", f), 0);
  assert.equal(diasUteisAte("2026-11-04", "2026-11-05", f), 1);
  // sex 06/11 -> seg 09/11: sábado e domingo não contam
  assert.equal(diasUteisAte("2026-11-06", "2026-11-09", f), 1);
  // qui 19/11 -> seg 23/11: 20/11 feriado
  assert.equal(diasUteisAte("2026-11-19", "2026-11-23", f), 1);
  assert.equal(diasUteisAte("2026-11-23", "2026-11-19", f), -1);
  assert.equal(diasUteisAte("2026-11-09", "2026-11-06", f), -1);
  // recesso (20/12 a 20/01) não conta por padrão
  assert.equal(diasUteisAte("2026-12-18", "2027-01-21", new Set()), 1);
  assert.equal(diasUteisAte("2026-12-18", "2026-12-21", new Set(), { recesso: false }), 1);
});

test("dobro por para quem corre", () => {
  const base = { dataDisponibilizacao: "2026-11-06", dias: 5, contagem: "uteis" as const, holidays: [] };
  const comum = calcularPrazoComDobro({ ...base, paraQuem: "comum" });
  assert.equal(comum.emDobro, false);
  assert.equal(comum.dataFim, calcularPrazo(base).dataFim);

  const faz = calcularPrazoComDobro({ ...base, paraQuem: "fazenda" });
  assert.equal(faz.emDobro, true);
  assert.equal(faz.diasEfetivos, 10);
  assert.equal(faz.dataFim, calcularPrazo({ ...base, emDobro: true }).dataFim);
  assert.equal(faz.fundamentoDobro, "CPC art. 183");

  // Litisconsortes: processo eletrônico não dobra (CPC 229, §2º); autos físicos dobram
  assert.equal(calcularPrazoComDobro({ ...base, paraQuem: "litisconsortes" }).emDobro, false);
  assert.equal(calcularPrazoComDobro({ ...base, paraQuem: "litisconsortes", autosEletronicos: false }).emDobro, true);

  // Juizado: Fazenda e INSS sem dobro
  assert.equal(regraDobro("inss", { juizado: true }).emDobro, false);
  assert.equal(regraDobro("defensoria", { juizado: true }).emDobro, true);

  assert.equal(isParaQuem("mp"), true);
  assert.equal(isParaQuem("toString"), false);
});

test("pré-classificador: pauta e distribuição dispensam a IA", () => {
  const pauta = preClassificarPublicacao({ tipoComunicacao: "Pauta", tipoDocumento: null });
  assert.equal(pauta?.categoria, "pauta");
  assert.equal(pauta?.pularIA, true);
  assert.equal(preClassificarPublicacao({ tipoComunicacao: "Intimação", tipoDocumento: "Pauta de Julgamento" })?.categoria, "pauta");
  const dist = preClassificarPublicacao({ tipoComunicacao: "Lista de distribuição", tipoDocumento: "Distribuição" });
  assert.equal(dist?.categoria, "so_ciencia");
  assert.equal(dist?.pularIA, true);
  assert.equal(preClassificarPublicacao({ tipoComunicacao: "Intimação", tipoDocumento: "Despacho" }), null);
  assert.equal(preClassificarPublicacao({ tipoComunicacao: "Citação", tipoDocumento: "Decisão" }), null);
  // "Despautado" não é pauta (palavra inteira)
  assert.equal(preClassificarPublicacao({ tipoComunicacao: "Intimação", tipoDocumento: "Despautado" }), null);
});

test("categoria pela leitura", () => {
  assert.equal(categoriaPelaLeitura({ temPrazo: true, exigeProvidencia: true }), "prazo");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: true }), "leia_decida");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: false }), "so_ciencia");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: false, tipoComunicacao: "Ata" }), "outros");
  assert.equal(isCategoriaPub("leia_decida"), true);
  assert.equal(isCategoriaPub("constructor"), false);
});

test("categoria pela leitura respeita a sugestão coerente da IA", () => {
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: true, sugerida: "pauta" }), "pauta");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: false, sugerida: "outros" }), "outros");
  // "prazo" sem prazo e "só ciência" com providência não valem
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: true, sugerida: "prazo" }), "leia_decida");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: true, sugerida: "so_ciencia" }), "leia_decida");
  // prazo calculado sempre manda
  assert.equal(categoriaPelaLeitura({ temPrazo: true, exigeProvidencia: true, sugerida: "so_ciencia" }), "prazo");
  assert.equal(categoriaPelaLeitura({ temPrazo: false, exigeProvidencia: false, sugerida: "xyz" }), "so_ciencia");
});

test("datas no texto e pauta com data da sessão", () => {
  const texto = "Processo distribuído em 10/02/2020. Incluído em pauta da sessão de 15 de março de 2027, às 14h. Data limite 31/02/2027.";
  assert.deepEqual(datasNoTexto(texto, "2026-12-01"), ["2027-03-15"]);
  assert.deepEqual(datasNoTexto("1º de abril de 2027 e 05.04.2027"), ["2027-04-01", "2027-04-05"]);
  const pauta = preClassificarPublicacao({ tipoComunicacao: "Pauta", texto, dataDisponibilizacao: "2026-12-01" });
  assert.equal(pauta?.titulo, "Processo em pauta para 15/03/2027");
  assert.deepEqual(pauta?.datas, ["2027-03-15"]);
  assert.equal(preClassificarPublicacao({ tipoComunicacao: "Pauta" })?.titulo, "Processo incluído em pauta de julgamento");
});

test("juizado tira o dobro da Fazenda", () => {
  assert.equal(ehJuizado("Procedimento do Juizado Especial Cível", null), true);
  assert.equal(ehJuizado(null, "2ª Turma Recursal"), true);
  assert.equal(ehJuizado("Procedimento Comum Cível", "3ª Vara da Fazenda Pública"), false);
  assert.equal(regraDobro("fazenda", { juizado: ehJuizado("Juizado Especial da Fazenda Pública", null) }).emDobro, false);
});