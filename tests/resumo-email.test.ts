import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assinarSaida, conferirSaida, dataPorExtenso, desdeUltimo, idempotenciaResumo, linkSaida, montarResumo, prefResumoEmail,
  podeVerPublicacoes, recebeResumoEmail, resumoEmailAtivo, resumoEmailEfetivo, segredoResumoEmail, separarPrazos, MAX_ITENS_SECAO,
  type EntradaResumo, type PrazoResumo,
} from "../src/lib/resumo-email.ts";
import { emailResumoManha } from "../src/lib/email-templates.ts";

const U = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const base = { pref: null, temPush: false, resumoLigado: true, bloqueado: false, email: "ana@escritorio.com.br" } as const;

test("ligado só com RESEND_API_KEY e EMAIL_RESUMO_ATIVO=1", () => {
  assert.equal(resumoEmailAtivo({}), false);
  assert.equal(resumoEmailAtivo({ EMAIL_RESUMO_ATIVO: "1" }), false);
  assert.equal(resumoEmailAtivo({ RESEND_API_KEY: "re_x" }), false);
  assert.equal(resumoEmailAtivo({ RESEND_API_KEY: "re_x", EMAIL_RESUMO_ATIVO: "true" }), false);
  assert.equal(resumoEmailAtivo({ RESEND_API_KEY: "re_x", EMAIL_RESUMO_ATIVO: "1" }), true);
});

test("preferência gravada em profiles.prefs.resumo_email", () => {
  assert.equal(prefResumoEmail(null), null);
  assert.equal(prefResumoEmail({}), null);
  assert.equal(prefResumoEmail({ resumo_email: "sim" }), null);
  assert.equal(prefResumoEmail({ resumo_email: true }), true);
  assert.equal(prefResumoEmail({ resumo_email: false }), false);
  assert.equal(prefResumoEmail([true]), null);
});

test("quem recebe: padrão para quem não tem push; escolha explícita vence", () => {
  assert.equal(recebeResumoEmail({ ...base }), true); // sem push, sem escolha
  assert.equal(recebeResumoEmail({ ...base, temPush: true }), false); // tem push: fica no push
  assert.equal(recebeResumoEmail({ ...base, temPush: true, pref: true }), true); // escolheu também por e-mail
  assert.equal(recebeResumoEmail({ ...base, pref: false }), false); // desligou
  assert.equal(recebeResumoEmail({ ...base, resumoLigado: false }), false); // resumo da manhã desligado, sem escolha
  assert.equal(recebeResumoEmail({ ...base, resumoLigado: false, pref: true }), true); // ligou o e-mail de propósito
  assert.equal(recebeResumoEmail({ ...base, pref: true, bloqueado: true }), false);
  assert.equal(recebeResumoEmail({ ...base, pref: true, email: null }), false);
  assert.equal(recebeResumoEmail({ ...base, pref: true, email: "sem-arroba" }), false);
  // o que a tela mostra
  assert.equal(resumoEmailEfetivo(null, false), true);
  assert.equal(resumoEmailEfetivo(null, true), false);
  assert.equal(resumoEmailEfetivo(false, false), false);
  assert.equal(resumoEmailEfetivo(true, true), true);
});

const prazo = (id: string, dataFim: string, extra: Partial<PrazoResumo> = {}): PrazoResumo =>
  ({ id, officeId: "o1", titulo: `Prazo ${id}`, dataFim, processo: null, publicationId: null, ...extra });

test("prazos: hoje, amanhã e o resto da semana (sem vencidos e sem os distantes)", () => {
  const hoje = "2026-12-07"; // segunda
  const s = separarPrazos([
    prazo("a", "2026-12-07"), prazo("b", "2026-12-08"), prazo("c", "2026-12-10"), prazo("d", "2026-12-13"),
    prazo("e", "2026-12-14"), prazo("f", "2026-12-05"), prazo("a", "2026-12-07"),
  ], hoje);
  assert.deepEqual(s.hoje.map((p) => p.id), ["a"]);
  assert.deepEqual(s.amanha.map((p) => p.id), ["b"]);
  assert.deepEqual(s.semana.map((p) => p.id), ["c", "d"]);
});

const entrada = (e: Partial<EntradaResumo> = {}): EntradaResumo => ({
  nome: "Ana Souza", hoje: "2026-12-07", appUrl: "https://app.advogando.io/", linkSair: "https://app.advogando.io/api/resumo-email/sair?u=x&t=y",
  publicacoes: [], prazos: [], compromissos: [], aConfirmar: 0, ...e,
});

test("resumo vazio não sai; com qualquer coisa a contar, sai", () => {
  assert.equal(montarResumo(entrada()).vazio, true);
  assert.equal(montarResumo(entrada({ aConfirmar: 2 })).vazio, false);
  assert.equal(montarResumo(entrada({ prazos: [prazo("x", "2026-12-20")] })).vazio, true); // fora da semana
  assert.equal(montarResumo(entrada({ prazos: [prazo("x", "2026-12-09")] })).vazio, false);
});

test("montagem: seções, links absolutos, resumo da IA, compromissos de hoje e assunto", () => {
  const r = montarResumo(entrada({
    prazos: [
      prazo("p1", "2026-12-07", { processo: "0001234-56.2026.8.16.0001", publicationId: "pub9" }),
      prazo("p2", "2026-12-08"),
      prazo("p3", "2026-12-11"),
    ],
    compromissos: [
      { id: "e1", officeId: "o1", titulo: "Audiência de conciliação", tipo: "audiencia", inicio: "2026-12-07T17:30:00Z", diaInteiro: false, local: "Fórum Central" },
      { id: "e2", officeId: "o1", titulo: "Amanhã", tipo: "reuniao", inicio: "2026-12-08T13:00:00Z", diaInteiro: false },
      { id: "e3", officeId: "o1", titulo: "Mutirão", tipo: "outro", inicio: "2026-12-07T03:00:00Z", diaInteiro: true },
    ],
    publicacoes: [
      { id: "n1", officeId: "o1", criadaEm: "2026-12-06T10:00:00Z", processo: "0009999-11.2026.5.09.0001", tribunal: "TRT9", titulo: "Intimação", resumo: "Prazo de 8 dias para contrarrazões.", tipo: "Intimação" },
      { id: "n2", officeId: "o1", criadaEm: "2026-12-06T11:00:00Z", processo: null, tribunal: "TJPR", titulo: null, resumo: null, tipo: "Edital" },
    ],
    aConfirmar: 3,
  }));
  assert.equal(r.vazio, false);
  assert.deepEqual(r.contagem, { hoje: 1, amanha: 1, semana: 1, compromissos: 2, publicacoes: 2 });
  const titulos = r.dados.secoes.map((s) => s.titulo);
  assert.deepEqual(titulos, ["Vencem hoje (1)", "Vencem amanhã (1)", "Ainda nesta semana (1)", "Compromissos de hoje (2)", "Publicações novas (2)"]);
  assert.equal(r.dados.secoes[0].destaque, true);
  const [hojeS, , semanaS, evS, pubS] = r.dados.secoes;
  assert.equal(hojeS.itens[0].link, "https://app.advogando.io/app/publicacoes/pub9");
  assert.equal(hojeS.itens[0].detalhe, "Processo 0001234-56.2026.8.16.0001");
  assert.equal(semanaS.itens[0].link, "https://app.advogando.io/app/board?tab=prazos&card=d.p3");
  assert.equal(semanaS.itens[0].detalhe, "Vence 11/12");
  // dia inteiro primeiro, depois por horário (Brasília)
  assert.equal(evS.itens[0].titulo, "Dia inteiro · Compromisso: Mutirão");
  assert.equal(evS.itens[1].titulo, "14h30 · Audiência: Audiência de conciliação");
  assert.equal(evS.itens[1].detalhe, "Local: Fórum Central");
  assert.equal(evS.itens[1].link, "https://app.advogando.io/app/agenda?abrir=evento%3Ae1");
  // mais recente primeiro; resumo da IA quando houver; senão o tipo
  assert.equal(pubS.itens[0].titulo, "Processo sem número · TJPR");
  assert.equal(pubS.itens[0].detalhe, "Edital");
  assert.equal(pubS.itens[1].detalhe, "Prazo de 8 dias para contrarrazões.");
  assert.equal(r.dados.aConfirmar, 3);
  assert.equal(r.dados.assunto, "Resumo da manhã: 1 prazo vence hoje, 2 compromissos, 2 publicações novas");
  assert.equal(r.dados.dataExtenso, "segunda-feira, 7 de dezembro");
});

test("assunto sem nada de hoje cita os próximos dias; listas longas são cortadas", () => {
  const muitos = Array.from({ length: MAX_ITENS_SECAO + 4 }, (_, i) => prazo(`s${i}`, "2026-12-10"));
  const r = montarResumo(entrada({ prazos: muitos }));
  assert.equal(r.dados.assunto, `Resumo da manhã: ${MAX_ITENS_SECAO + 4} prazos nos próximos dias`);
  assert.equal(r.dados.secoes[0].itens.length, MAX_ITENS_SECAO);
  assert.equal(r.dados.secoes[0].resto, 4);
});

test("vários escritórios: o nome aparece no item; um só, não", () => {
  const um = montarResumo(entrada({ prazos: [prazo("a", "2026-12-07")], escritorios: { o1: "Souza Advocacia" } }));
  assert.equal(um.dados.secoes[0].itens[0].detalhe, null);
  const dois = montarResumo(entrada({ prazos: [prazo("a", "2026-12-07")], escritorios: { o1: "Souza Advocacia", o2: "Outro" } }));
  assert.equal(dois.dados.secoes[0].itens[0].detalhe, "Souza Advocacia");
});

test("e-mail: HTML escapado, versão texto e rodapé com deixar de receber", () => {
  const r = montarResumo(entrada({
    nome: "<b>Ana</b> Souza",
    prazos: [prazo("a", "2026-12-07", { titulo: "Contestação <script>alert(1)</script>" })],
    aConfirmar: 1,
  }));
  const m = emailResumoManha(r.dados);
  assert.equal(m.subject, "Resumo da manhã: 1 prazo vence hoje");
  assert.ok(!m.html.includes("<script>"));
  assert.ok(m.html.includes("&lt;script&gt;"));
  assert.ok(m.html.includes("Bom dia, &lt;b&gt;Ana&lt;/b&gt;!"));
  assert.ok(m.html.includes("Deixar de receber este resumo por e-mail"));
  assert.ok(m.html.includes("https://app.advogando.io/api/resumo-email/sair?u=x&amp;t=y"));
  assert.ok(m.text.includes("VENCEM HOJE (1)"));
  assert.ok(m.text.includes("1 prazo sugerido espera a sua confirmação."));
  assert.ok(m.text.includes("Deixar de receber este resumo por e-mail: https://app.advogando.io/api/resumo-email/sair?u=x&t=y"));
  assert.ok(m.text.includes("https://app.advogando.io/app/hoje"));
});

test("link de saída assinado: confere só o mesmo id e segredo", () => {
  const seg = "segredo-do-servidor";
  const t = assinarSaida(U, seg);
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(conferirSaida(U, t, seg), true);
  assert.equal(conferirSaida(U, t, "outro"), false);
  assert.equal(conferirSaida("7f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f", t, seg), false);
  assert.equal(conferirSaida(U, t.slice(0, 31) + (t.endsWith("A") ? "B" : "A"), seg), false);
  assert.equal(conferirSaida(U, t, ""), false);
  assert.equal(conferirSaida(U, null, seg), false);
  assert.equal(conferirSaida("../../x", t, seg), false);
  assert.equal(linkSaida("https://app.advogando.io/", U, seg), `https://app.advogando.io/api/resumo-email/sair?u=${U}&t=${t}`);
  assert.equal(segredoResumoEmail({}), "");
  assert.equal(segredoResumoEmail({ SUPABASE_SERVICE_ROLE_KEY: "srk" }), "srk");
  assert.equal(segredoResumoEmail({ RESUMO_EMAIL_SEGREDO: "proprio", SUPABASE_SERVICE_ROLE_KEY: "srk" }), "proprio");
});

test("idempotência por pessoa e dia; 'desde o último resumo'", () => {
  assert.equal(idempotenciaResumo(U, "2026-12-07"), `resumo-manha/${U}/2026-12-07`);
  const agora = Date.parse("2026-12-07T10:00:00Z");
  assert.equal(desdeUltimo(null, agora), "2026-12-06T10:00:00.000Z");
  assert.equal(desdeUltimo("2026-12-06T10:05:00Z", agora), "2026-12-06T10:05:00.000Z");
  assert.equal(desdeUltimo("2026-11-01T10:00:00Z", agora), "2026-11-30T10:00:00.000Z"); // no máximo 7 dias
  assert.equal(desdeUltimo("lixo", agora), "2026-12-06T10:00:00.000Z");
  assert.equal(dataPorExtenso("2026-12-11"), "sexta-feira, 11 de dezembro");
});

test("publicações no e-mail só para quem tem pub.ver no escritório", () => {
  assert.equal(podeVerPublicacoes({ role: "owner" }), true);
  assert.equal(podeVerPublicacoes({ role: "admin", funcaoPersonalizada: [] }), true);
  assert.equal(podeVerPublicacoes({ role: "member" }), true); // função padrão (advogado) vê publicações
  assert.equal(podeVerPublicacoes({ role: "member", functionKey: "estagiaria", funcaoPersonalizada: ["prazo.lancar"] }), false);
  assert.equal(podeVerPublicacoes({ role: "member", excecoes: [{ perm: "pub.ver", allowed: false }] }), false);
  assert.equal(podeVerPublicacoes({ role: "member", funcaoPersonalizada: [], excecoes: [{ perm: "pub.ver", allowed: true }] }), true);
  assert.equal(podeVerPublicacoes({ role: null }), false);
});

test("agendados automaticamente a revisar: linha com link para o Hoje; sem eles (ou sem a coluna), nada muda", () => {
  assert.equal(montarResumo(entrada({ autoRevisar: 0 })).vazio, true);
  assert.equal(montarResumo(entrada({ autoRevisar: undefined })).vazio, true);
  const r = montarResumo(entrada({ autoRevisar: 3 }));
  assert.equal(r.vazio, false);
  const s = r.dados.secoes.find((x) => x.titulo === "Agendados automaticamente");
  assert.ok(s);
  assert.equal(s.itens[0].titulo, "3 prazos agendados automaticamente esperam revisão");
  assert.equal(s.itens[0].link, "https://app.advogando.io/app/hoje#h-auto");
  assert.equal(montarResumo(entrada({ autoRevisar: 1 })).dados.secoes.at(-1)?.itens[0].titulo, "1 prazo agendado automaticamente espera revisão");
  const email = emailResumoManha(r.dados);
  assert.match(email.html, /3 prazos agendados automaticamente esperam revisão/);
  assert.match(email.text, /hoje#h-auto/);
});
