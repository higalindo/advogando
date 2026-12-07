import { test } from "node:test";
import assert from "node:assert/strict";
import {
  caminhoDeRetorno, origemDoApp, urlDeRetorno, validarSenhaCadastro, emailOk, sugestaoEmail, mascaraTelefone, telefoneOk,
  separarOab, filtrarUtm, mensagemErroCadastro, mensagemErroLogin, emailNaoConfirmado, mensagemDaUrl, tipoLinkValido, linkDefineSenha,
  DESTINO_CADASTRO, NOVA_SENHA_PATH,
} from "../src/lib/cadastro.ts";
import { assinarRecuperacao, conferirRecuperacao, RECUPERACAO_VALIDADE_MS } from "../src/lib/recuperacao.ts";

const APP = "https://app.advogando.io";

test("caminho de retorno: destino interno seguro, com padrão no primeiro acesso", () => {
  assert.equal(caminhoDeRetorno(null), "/auth/callback?next=%2Fapp%2Fonboarding");
  assert.equal(caminhoDeRetorno("/app/onboarding?plano=banca"), "/auth/callback?next=%2Fapp%2Fonboarding%3Fplano%3Dbanca");
  assert.equal(caminhoDeRetorno("/convite/abc"), "/auth/callback?next=%2Fconvite%2Fabc");
  assert.equal(caminhoDeRetorno(NOVA_SENHA_PATH), "/auth/callback?next=%2Fentrar%2Fnova-senha");
  // Fora da origem, "//", barra invertida, caracteres de controle e laço para /entrar ou /comecar caem no padrão
  for (const ruim of ["https://evil.example/x", "//evil.example", "/\\evil.example", "/\t/evil.example", "/entrar", "/comecar"]) {
    assert.equal(caminhoDeRetorno(ruim), `/auth/callback?next=${encodeURIComponent(DESTINO_CADASTRO)}`, ruim);
  }
  assert.equal(caminhoDeRetorno("javascript:alert(1)", "/app/hoje"), "/auth/callback?next=%2Fapp%2Fhoje");
});

test("origem do app: produção usa NEXT_PUBLIC_APP_URL; local e preview usam a própria página", () => {
  assert.equal(origemDoApp("https://app.advogando.io", APP), APP);
  assert.equal(origemDoApp("https://advogando.io", APP), APP);
  assert.equal(origemDoApp("http://localhost:3000", APP), "http://localhost:3000");
  assert.equal(origemDoApp("https://advogando-abc.vercel.app", APP), "https://advogando-abc.vercel.app");
  assert.equal(origemDoApp("https://advogando.io", null), "https://advogando.io");
  assert.equal(origemDoApp("https://advogando.io", "lixo"), "https://advogando.io");
  assert.equal(urlDeRetorno("https://advogando.io", `${APP}/`, "/app/onboarding"), `${APP}/auth/callback?next=%2Fapp%2Fonboarding`);
});

test("senha do cadastro: 8+ caracteres, letra e número, sem senha comum nem o e-mail", () => {
  assert.equal(validarSenhaCadastro("Prazo2026x", "maria@x.com"), null);
  assert.match(validarSenhaCadastro("Prazo26", "maria@x.com") ?? "", /8 caracteres/);
  assert.match(validarSenhaCadastro("abcdefgh", "maria@x.com") ?? "", /número/);
  assert.match(validarSenhaCadastro("12345678x".slice(0, 8) + "9", "a@x.com") ?? "", /letra/);
  assert.match(validarSenhaCadastro("senha123", "a@x.com") ?? "", /comum/);
  assert.match(validarSenhaCadastro("mariasouza1", "mariasouza@x.com") ?? "", /e-mail/);
  assert.match(validarSenhaCadastro(" Prazo2026x", "a@x.com") ?? "", /espaço/);
  assert.match(validarSenhaCadastro("", "a@x.com") ?? "", /Digite/);
});

test("e-mail: formato e sugestão de domínio digitado errado", () => {
  assert.equal(emailOk("maria@exemplo.com.br"), true);
  assert.equal(emailOk("maria@exemplo"), false);
  assert.equal(emailOk("maria exemplo.com"), false);
  assert.equal(sugestaoEmail("maria@gmial.com"), "maria@gmail.com");
  assert.equal(sugestaoEmail("maria@gmail.com"), null);
});

test("telefone: máscara e validação (celular ou fixo com DDD)", () => {
  assert.equal(mascaraTelefone("11912345678"), "(11) 91234-5678");
  assert.equal(mascaraTelefone("1132345678"), "(11) 3234-5678");
  assert.equal(telefoneOk("(11) 91234-5678"), true);
  assert.equal(telefoneOk("(11) 3234-5678"), true);
  assert.equal(telefoneOk("(11) 1234-5678"), false);
  assert.equal(telefoneOk("91234-5678"), false);
});

test("OAB colada: separa UF e número", () => {
  assert.deepEqual(separarOab("SP 123456"), { uf: "SP", number: "123456" });
  assert.deepEqual(separarOab("123.456/RJ"), { uf: "RJ", number: "123456" });
  assert.deepEqual(separarOab("123456"), { uf: undefined, number: "123456" });
  assert.deepEqual(separarOab("XX 12"), { uf: undefined, number: "12" });
});

test("origem da visita: só campanha e indicação, com limites", () => {
  const sp = new URLSearchParams("utm_source=google&utm_campaign=x&gclid=abc&parceiro=ABC123&plano=banca&evil=1&utm_medium=");
  assert.deepEqual(filtrarUtm(sp.entries()), { utm_source: "google", utm_campaign: "x", gclid: "abc", parceiro: "ABC123" });
  assert.deepEqual(filtrarUtm({ utm_source: "a".repeat(300), outro: "x", fbclid: 5 }), { utm_source: "a".repeat(200) });
  assert.deepEqual(filtrarUtm(null), {});
  const muitos = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`utm_k${String.fromCharCode(97 + i)}`, "v"]));
  assert.equal(Object.keys(filtrarUtm(muitos)).length, 12);
});

test("erros do cadastro: e-mail já cadastrado fica neutro (não revela a conta)", () => {
  assert.equal(mensagemErroCadastro(null), null);
  assert.equal(mensagemErroCadastro({ code: "user_already_exists", message: "User already registered" }), null);
  assert.equal(mensagemErroCadastro({ message: "User already registered" }), null);
  assert.match(mensagemErroCadastro({ code: "weak_password", message: "Password should be..." }) ?? "", /fraca/);
  assert.match(mensagemErroCadastro({ message: "captcha protection: request disallowed" }) ?? "", /anti-robô/);
  assert.match(mensagemErroCadastro({ status: 429, code: "over_email_send_rate_limit" }) ?? "", /Aguarde/);
  assert.match(mensagemErroCadastro({ message: "algo novo" }) ?? "", /Não foi possível/);
});

test("erros do login e mensagens da URL", () => {
  assert.equal(mensagemErroLogin({ code: "invalid_credentials", message: "Invalid login credentials" }), "E-mail ou senha incorretos.");
  assert.match(mensagemErroLogin({ code: "email_not_confirmed" }), /Confirme/);
  assert.equal(emailNaoConfirmado({ message: "Email not confirmed" }), true);
  assert.equal(emailNaoConfirmado({ code: "invalid_credentials" }), false);
  assert.match(mensagemErroLogin({ status: 429 }), /Aguarde/);
  const q = (s: string) => new URLSearchParams(s);
  assert.equal(mensagemDaUrl(q("")), null);
  assert.match(mensagemDaUrl(q("bloqueado=1"))?.text ?? "", /bloqueado/);
  assert.match(mensagemDaUrl(q("erro=oauth"))?.text ?? "", /Google/);
  assert.match(mensagemDaUrl(q("erro=link"))?.text ?? "", /expirou/);
  assert.doesNotMatch(JSON.stringify([mensagemDaUrl(q("erro=oauth")), mensagemDaUrl(q("erro=link"))]), /código/);
});

test("tipos de link de e-mail: sem link mágico; recuperação e convite pedem senha", () => {
  for (const t of ["signup", "email", "recovery", "email_change", "invite"]) assert.equal(tipoLinkValido(t), true, t);
  for (const t of ["magiclink", "sms", "", null, 1]) assert.equal(tipoLinkValido(t), false, String(t));
  assert.equal(linkDefineSenha("recovery"), true);
  assert.equal(linkDefineSenha("invite"), true);
  assert.equal(linkDefineSenha("signup"), false);
});

test("selo da nova senha: mesmo usuário, assinatura e validade", () => {
  const agora = 1_765_000_000_000;
  const selo = assinarRecuperacao("u1", agora, "segredo");
  assert.equal(conferirRecuperacao(selo, "u1", agora + 1000, "segredo"), true);
  assert.equal(conferirRecuperacao(selo, "u2", agora, "segredo"), false, "outro usuário");
  assert.equal(conferirRecuperacao(selo, "u1", agora, "outro-segredo"), false, "outro segredo");
  assert.equal(conferirRecuperacao(selo, "u1", agora + RECUPERACAO_VALIDADE_MS + 1, "segredo"), false, "expirado");
  const [uid, exp, sig] = selo.split(".");
  assert.equal(conferirRecuperacao(`${uid}.${Number(exp) + 999999}.${sig}`, "u1", agora, "segredo"), false, "validade alterada");
  assert.equal(conferirRecuperacao(`${uid}.${exp}.${sig.slice(0, -2)}xx`, "u1", agora, "segredo"), false, "assinatura alterada");
  assert.equal(conferirRecuperacao(null, "u1", agora, "segredo"), false);
  assert.equal(conferirRecuperacao(selo, "u1", agora, ""), false, "sem segredo no servidor");
});

import {
  erroDoRetorno, aceiteGuardadoValido, ACEITE_VALIDADE_MS, conferirEmails, normalizarEmail,
} from "../src/lib/cadastro.ts";

test("retorno de link de e-mail leva via=email; Google não", () => {
  assert.equal(caminhoDeRetorno("/app/onboarding", undefined, "email"), "/auth/callback?next=%2Fapp%2Fonboarding&via=email");
  assert.equal(urlDeRetorno("https://advogando.io", APP, NOVA_SENHA_PATH, undefined, "email"), `${APP}/auth/callback?next=%2Fentrar%2Fnova-senha&via=email`);
  assert.equal(urlDeRetorno("https://advogando.io", APP, "/app/onboarding"), `${APP}/auth/callback?next=%2Fapp%2Fonboarding`);
});

test("erro do retorno: link de e-mail x Google", () => {
  assert.equal(erroDoRetorno({ via: "email" }), "link"); // confirmação aberta em outro navegador (PKCE)
  assert.equal(erroDoRetorno({ tokenHash: "abc" }), "link");
  assert.equal(erroDoRetorno({ destinoPath: NOVA_SENHA_PATH }), "link");
  assert.equal(erroDoRetorno({}), "oauth"); // Google cancelado (?error=access_denied) ou código inválido
  assert.equal(erroDoRetorno({ via: "outro", destinoPath: "/app/hoje" }), "oauth");
});

test("cadastro: os dois e-mails precisam bater (sem diferenciar maiúsculas e espaços)", () => {
  assert.equal(normalizarEmail("  Maria.Souza@Gmail.COM "), "maria.souza@gmail.com");
  assert.equal(normalizarEmail("maria @x.com"), "maria@x.com");
  assert.equal(normalizarEmail(null), "");
  assert.equal(conferirEmails("maria@x.com", "maria@x.com"), null);
  assert.equal(conferirEmails("Maria@X.com", "  maria@x.COM "), null);
  assert.match(conferirEmails("maria@x.com", "") ?? "", /Confirme o e-mail/);
  assert.match(conferirEmails("maria@x.com", "   ") ?? "", /Confirme o e-mail/);
  assert.match(conferirEmails("maria@x.com", "marai@x.com") ?? "", /não são iguais/);
  assert.match(conferirEmails("maria@gmail.com", "maria@gmial.com") ?? "", /não são iguais/);
});

test("mensagens da verificação do e-mail na tela de entrar", () => {
  const q = (s: string) => new URLSearchParams(s);
  assert.equal(mensagemDaUrl(q("aviso=email-verificado"))?.type, "info");
  assert.equal(mensagemDaUrl(q("aviso=verificacao-invalida"))?.type, "error");
});

test("aceite guardado no navegador: data válida, até 7 dias, não futura", () => {
  const agora = Date.parse("2026-12-06T12:00:00Z");
  assert.equal(aceiteGuardadoValido({ em: "2026-12-06T11:00:00Z" }, agora), "2026-12-06T11:00:00.000Z");
  assert.equal(aceiteGuardadoValido({ em: new Date(agora - ACEITE_VALIDADE_MS - 1).toISOString() }, agora), null);
  assert.equal(aceiteGuardadoValido({ em: "2026-12-07T12:00:00Z" }, agora), null);
  assert.equal(aceiteGuardadoValido({ em: "lixo" }, agora), null);
  assert.equal(aceiteGuardadoValido(null, agora), null);
  assert.equal(aceiteGuardadoValido("2026-12-06T11:00:00Z", agora), null);
});

test("aviso de convite sem código na tela de entrar", () => {
  const m = mensagemDaUrl(new URLSearchParams("aviso=convite"));
  assert.equal(m?.type, "info");
  assert.match(m?.text ?? "", /Esqueci a senha/);
});
