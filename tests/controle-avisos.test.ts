import { test } from "node:test";
import assert from "node:assert/strict";
import {
  controlePrazosConfig, avisoControle, referenciaDoAviso, destinatariosControle, canaisDoAviso, mensagemControle, prefsAvisosEquipe,
  processoParadoConfig, ultimaAtividade, diasParado, estaParado, destinatariosParado, segundaDaSemana, silenciarAte, silenciado,
  linkParados, mensagemParados, paradoDoLink, CONTROLE_PADRAO, HORA_CONTROLE_PADRAO, HORAS_CONTROLE, type ItemControle,
} from "../src/lib/controle-avisos.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

/* ---------------- Controle de prazos ---------------- */

test("controlePrazosConfig: padrão ligado, sócios, 14h; valores inválidos voltam ao padrão", () => {
  assert.equal(HORA_CONTROLE_PADRAO, 14);
  assert.ok((HORAS_CONTROLE as readonly number[]).includes(HORA_CONTROLE_PADRAO), "o padrão é uma das opções da tela");
  assert.deepEqual(controlePrazosConfig(null), { ativo: true, pessoas: null, hora: 14 });
  assert.deepEqual(controlePrazosConfig({ controle_prazos: { ativo: true } }), { ativo: true, pessoas: null, hora: 14 }, "sem hora gravada: 14h");
  assert.equal(controlePrazosConfig({ controle_prazos: { hora: 15 } }).hora, 15, "quem já gravou 15h mantém");
  assert.deepEqual(controlePrazosConfig({ controle_prazos: { ativo: false, hora: 17, pessoas: [A, "x", A, 3] } }), { ativo: false, pessoas: [A], hora: 17 });
  assert.equal(controlePrazosConfig({ controle_prazos: { hora: 22 } }).hora, 14);
  assert.equal(controlePrazosConfig({ controle_prazos: { hora: "16" } }).hora, 16);
  assert.equal(controlePrazosConfig({ controle_prazos: { pessoas: "todos" } }).pessoas, null);
});

test("avisoControle: fatal do dia só a partir do horário; vencido de 1 a 5 dias, a partir das 7h", () => {
  const cfg = CONTROLE_PADRAO;
  const hoje = "2026-12-07";
  assert.equal(avisoControle(hoje, hoje, 13, cfg), null);
  assert.equal(avisoControle(hoje, hoje, 14, cfg), "fatal_tarde", "padrão: a partir das 14h");
  assert.equal(avisoControle(hoje, hoje, 15, cfg), "fatal_tarde");
  assert.equal(avisoControle(hoje, hoje, 14, { ...cfg, hora: 15 }), null, "escritório que gravou 15h só recebe às 15h");
  assert.equal(avisoControle(hoje, hoje, 20, cfg), "fatal_tarde");
  assert.equal(avisoControle(hoje, hoje, 9, cfg, "tarde"), "fatal_tarde", "rodada manual da tarde ignora o horário");
  assert.equal(avisoControle(hoje, hoje, 9, cfg, "manha"), null, "manual da manhã não manda o fatal");
  assert.equal(avisoControle("2026-12-06", hoje, 6, cfg), null, "vencido só depois das 7h");
  assert.equal(avisoControle("2026-12-06", hoje, 7, cfg), "vencido");
  assert.equal(avisoControle("2026-12-02", hoje, 7, cfg), "vencido");
  assert.equal(avisoControle("2026-12-01", hoje, 7, cfg), null, "mais de 5 dias: fora da janela");
  assert.equal(avisoControle("2026-12-08", hoje, 18, cfg), null, "futuro não avisa");
  assert.equal(avisoControle(null, hoje, 18, cfg), null);
  assert.equal(avisoControle(hoje, hoje, 18, { ...cfg, ativo: false }), null);
  assert.equal(avisoControle(hoje, hoje, 16, { ...cfg, hora: 17 }), null);
});

test("referência do aviso: fatal por dia; vencido uma vez por prazo", () => {
  assert.equal(referenciaDoAviso("fatal_tarde", "2026-12-07", "2026-12-07"), "2026-12-07");
  assert.equal(referenciaDoAviso("vencido", "2026-12-04", "2026-12-07"), "2026-12-04");
  assert.equal(referenciaDoAviso("vencido", "2026-12-04", "2026-12-08"), "2026-12-04", "no dia seguinte a chave é a mesma");
});

test("destinatariosControle: sócios por padrão, escolhidos, fora da equipe e o responsável ficam de fora", () => {
  const equipe = new Set([A, B, C]);
  assert.deepEqual(destinatariosControle({ cfg: CONTROLE_PADRAO, equipe, socios: [A, B], jaRecebem: [C] }), [A, B]);
  assert.deepEqual(destinatariosControle({ cfg: CONTROLE_PADRAO, equipe, socios: [A, B], jaRecebem: [A] }), [B], "o sócio responsável não recebe duas vezes");
  assert.deepEqual(destinatariosControle({ cfg: { ...CONTROLE_PADRAO, pessoas: [C, "99999999-9999-4999-8999-999999999999"] }, equipe, socios: [A], jaRecebem: [A] }), [C],
    "escolhida que saiu da equipe não recebe");
  assert.deepEqual(destinatariosControle({ cfg: { ...CONTROLE_PADRAO, ativo: false }, equipe, socios: [A], jaRecebem: [] }), []);
  assert.deepEqual(destinatariosControle({ cfg: { ...CONTROLE_PADRAO, pessoas: [] }, equipe, socios: [A], jaRecebem: [] }), []);
});

test("canaisDoAviso: sino sempre, push e e-mail conforme as preferências", () => {
  assert.deepEqual(canaisDoAviso("controle", { prefs: null, bloqueado: false, email: "a@b.com", emailConfigurado: true }), { sino: true, push: true, email: true });
  assert.deepEqual(canaisDoAviso("controle", { prefs: { aviso_controle_push: false }, bloqueado: false, email: "a@b.com", emailConfigurado: true }), { sino: true, push: false, email: true });
  assert.deepEqual(canaisDoAviso("controle", { prefs: { aviso_controle_email: false }, bloqueado: false, email: "a@b.com", emailConfigurado: true }), { sino: true, push: true, email: false });
  assert.equal(canaisDoAviso("controle", { prefs: null, bloqueado: false, email: "a@b.com", emailConfigurado: false }).email, false, "sem Resend, sem e-mail");
  assert.equal(canaisDoAviso("controle", { prefs: null, bloqueado: false, email: null, emailConfigurado: true }).email, false);
  assert.equal(canaisDoAviso("parado", { prefs: { aviso_controle_push: false }, bloqueado: false, email: null, emailConfigurado: false }).push, true, "cada aviso tem a sua chave");
  assert.equal(canaisDoAviso("parado", { prefs: { aviso_parado_push: false }, bloqueado: false, email: null, emailConfigurado: false }).push, false);
  assert.deepEqual(canaisDoAviso("parado", { prefs: null, bloqueado: true, email: "a@b.com", emailConfigurado: true }), { sino: false, push: false, email: false });
  assert.deepEqual(prefsAvisosEquipe({ aviso_parado_email: false }), { aviso_controle_push: true, aviso_controle_email: true, aviso_parado_push: true, aviso_parado_email: false });
});

test("mensagemControle: contagens, sem título do prazo; link conforme o caso", () => {
  const hoje = "2026-12-07";
  const f: ItemControle = { id: "1", kind: "fatal_tarde", dataFim: hoje, processo: "0001234-56.2026.8.26.0100", responsavel: "Ana", publicationId: "pub1" };
  const v: ItemControle = { id: "2", kind: "vencido", dataFim: "2026-12-04", processo: null, responsavel: null, publicationId: null };
  const um = mensagemControle([f], hoje);
  assert.equal(um.title, "Controle de prazos: 1 prazo fatal de hoje ainda sem baixa");
  assert.match(um.body, /0001234-56\.2026\.8\.26\.0100 \(vence hoje, Ana\)\./);
  assert.equal(um.link, "/app/publicacoes/pub1");
  const dois = mensagemControle([v, f], hoje);
  assert.equal(dois.title, "Controle de prazos: 1 prazo fatal de hoje ainda sem baixa e 1 prazo vencido sem baixa");
  assert.match(dois.body, /^0001234.*; Prazo sem processo \(venceu 04\/12, sem responsável\)\.$/);
  assert.equal(dois.link, "/app/agenda?visao=lista&d=2026-12-04&tipo=prazo");
  const soFatais = mensagemControle([f, { ...f, id: "3" }], hoje);
  assert.equal(soFatais.link, `/app/agenda?visao=dia&d=${hoje}&tipo=prazo`);
  const muitos = mensagemControle([1, 2, 3, 4, 5].map((i) => ({ ...f, id: String(i) })), hoje);
  assert.match(muitos.body, /; e mais 2\.$/);
});

/* ---------------- Processo parado ---------------- */

test("processoParadoConfig: padrão 60 dias ligado; só 30/60/90/180", () => {
  assert.deepEqual(processoParadoConfig(undefined), { ativo: true, dias: 60 });
  assert.deepEqual(processoParadoConfig({ processo_parado: { ativo: false, dias: 90 } }), { ativo: false, dias: 90 });
  assert.equal(processoParadoConfig({ processo_parado: { dias: 45 } }).dias, 60);
  assert.equal(paradoDoLink("180"), 180);
  assert.equal(paradoDoLink("7"), null);
  assert.equal(paradoDoLink(undefined), null);
});

test("ultimaAtividade e diasParado: a mais recente entre publicação, andamento (fuso de Brasília) e cadastro", () => {
  assert.equal(ultimaAtividade({ ultimaPublicacao: "2026-09-01", ultimaMovimentacao: "2026-10-02T01:00:00+00:00", criadoEm: "2026-01-01T12:00:00Z" }), "2026-10-01",
    "01h UTC do dia 2 ainda é dia 1 em Brasília");
  assert.equal(ultimaAtividade({}), null);
  assert.equal(diasParado({ ultimaPublicacao: "2026-10-08" }, "2026-12-07"), 60);
  assert.equal(diasParado({ criadoEm: "2026-12-07T10:00:00Z" }, "2026-12-07"), 0);
});

test("estaParado: limite, encerrado, arquivado e silenciado", () => {
  const hoje = "2026-12-07";
  const base = { status: "ativo", etapa: "conhecimento", ultimaPublicacao: "2026-10-08", criadoEm: "2025-01-01T12:00:00Z" };
  assert.equal(estaParado(base, hoje, 60), true, "60 dias exatos conta");
  assert.equal(estaParado({ ...base, ultimaPublicacao: "2026-10-09" }, hoje, 60), false);
  assert.equal(estaParado({ ...base, ultimaMovimentacao: "2026-12-01T15:00:00Z" }, hoje, 60), false, "andamento recente tira da lista");
  assert.equal(estaParado({ ...base, status: "arquivado" }, hoje, 30), false);
  assert.equal(estaParado({ ...base, etapa: "encerrado" }, hoje, 30), false);
  assert.equal(estaParado({ ...base, silenciadoAte: "2026-12-07" }, hoje, 30), false, "silenciado até hoje, inclusive");
  assert.equal(estaParado({ ...base, silenciadoAte: "2026-12-06" }, hoje, 30), true, "o silêncio acabou ontem");
  assert.equal(estaParado({ status: "ativo", etapa: null, criadoEm: "2026-11-30T12:00:00Z" }, hoje, 30), false, "cadastrado há pouco");
  assert.equal(estaParado({ status: "ativo" }, hoje, 30), false, "sem data nenhuma não acusa");
});

test("destinatariosParado: o responsável; sem ele (ou fora da equipe), os sócios", () => {
  const equipe = new Set([A, B]);
  assert.deepEqual(destinatariosParado(B, equipe, [A]), [B]);
  assert.deepEqual(destinatariosParado(null, equipe, [A]), [A]);
  assert.deepEqual(destinatariosParado(C, equipe, [A, C]), [A], "responsável que saiu: sócios da equipe");
});

test("semana, silêncio e link", () => {
  assert.equal(segundaDaSemana("2026-12-07"), "2026-12-07"); // segunda
  assert.equal(segundaDaSemana("2026-12-13"), "2026-12-07"); // domingo
  assert.equal(segundaDaSemana("2026-12-09"), "2026-12-07"); // quarta
  assert.equal(silenciarAte("2026-12-07", 30), "2027-01-06");
  assert.equal(silenciado("2027-01-06", "2027-01-06"), true);
  assert.equal(silenciado("2027-01-06", "2027-01-07"), false);
  assert.equal(silenciado(null, "2027-01-07"), false);
  assert.equal(linkParados(60), "/app/processos?aba=ativos&ordem=parado&parado=60&resp=eu");
  assert.equal(linkParados(90, false), "/app/processos?aba=ativos&ordem=parado&parado=90");
});

test("mensagemParados: contagem e o mais antigo, sem nome das partes no push", () => {
  const m = mensagemParados([
    { id: "1", processo: "0001", nome: "Silva x Banco", dias: 70 },
    { id: "2", processo: "0002", nome: null, dias: 120 },
  ], 60, true);
  assert.equal(m.title, "2 processos parados há mais de 60 dias");
  assert.match(m.body, /há 120 dias .*\(0002\)/);
  assert.doesNotMatch(m.body, /Silva/);
  assert.equal(m.link, linkParados(60, true));
  assert.equal(mensagemParados([{ id: "1", processo: "0001", nome: null, dias: 31 }], 30, false).title, "1 processo parado há mais de 30 dias");
});
