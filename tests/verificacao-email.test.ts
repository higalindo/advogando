import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assinarVerificacao, conferirVerificacao, usuarioDoSelo, linkVerificacao, decidirLoginGoogle, identidadesAlheias, mascararEmail,
  VERIFICACAO_VALIDADE_MS, JANELA_GOOGLE_NOVO_MS,
  type IdentidadeAuth,
} from "../src/lib/verificacao-email.ts";

const UID = "0f8e2a4c-1b3d-4e5f-9a7b-6c5d4e3f2a1b";
const AGORA = 1_765_000_000_000;

test("selo de verificação: assinatura, usuário e e-mail atual", () => {
  const selo = assinarVerificacao(UID, "Maria@X.com", AGORA, "segredo");
  assert.equal(usuarioDoSelo(selo), UID);
  assert.equal(conferirVerificacao(selo, UID, "maria@x.com", AGORA + 1000, "segredo"), true, "e-mail sem diferenciar maiúsculas");
  assert.equal(conferirVerificacao(selo, UID, " MARIA@x.com ", AGORA, "segredo"), true);
  assert.equal(conferirVerificacao(selo, "outro-uid-1234", "maria@x.com", AGORA, "segredo"), false, "outro usuário");
  assert.equal(conferirVerificacao(selo, UID, "maria@x.com", AGORA, "outro-segredo"), false, "outro segredo");
  assert.equal(conferirVerificacao(selo, UID, "maria@x.com", AGORA, ""), false, "sem segredo no servidor");
  assert.equal(conferirVerificacao(selo, UID, null, AGORA, "segredo"), false, "conta sem e-mail");
});

test("selo de verificação: vale 7 dias e não aceita validade adulterada", () => {
  const selo = assinarVerificacao(UID, "maria@x.com", AGORA, "segredo");
  assert.equal(conferirVerificacao(selo, UID, "maria@x.com", AGORA + VERIFICACAO_VALIDADE_MS - 1, "segredo"), true);
  assert.equal(conferirVerificacao(selo, UID, "maria@x.com", AGORA + VERIFICACAO_VALIDADE_MS + 1, "segredo"), false, "expirado");
  const [uid, exp, sig] = selo.split(".");
  assert.equal(conferirVerificacao(`${uid}.${Number(exp) + 86_400_000}.${sig}`, UID, "maria@x.com", AGORA, "segredo"), false, "validade estendida");
  assert.equal(conferirVerificacao(`${uid}.${exp}.${sig.slice(0, -2)}xx`, UID, "maria@x.com", AGORA, "segredo"), false, "assinatura alterada");
  assert.equal(conferirVerificacao(`${uid}.${exp}`, UID, "maria@x.com", AGORA, "segredo"), false, "sem assinatura");
  assert.equal(conferirVerificacao("x".repeat(400), UID, "maria@x.com", AGORA, "segredo"), false, "grande demais");
  assert.equal(conferirVerificacao(null, UID, "maria@x.com", AGORA, "segredo"), false);
});

test("selo de verificação: depois de trocar o e-mail, o link antigo não vale", () => {
  const selo = assinarVerificacao(UID, "antigo@x.com", AGORA, "segredo");
  assert.equal(conferirVerificacao(selo, UID, "novo@x.com", AGORA, "segredo"), false);
  assert.equal(conferirVerificacao(selo, UID, "antigo@x.com", AGORA, "segredo"), true);
});

test("usuário do selo e link", () => {
  assert.equal(usuarioDoSelo(null), null);
  assert.equal(usuarioDoSelo("a.b"), null);
  assert.equal(usuarioDoSelo("../etc.1.x"), null);
  const selo = assinarVerificacao(UID, "m@x.com", AGORA, "s");
  assert.equal(linkVerificacao("https://app.advogando.io/", selo), `https://app.advogando.io/auth/verificar-email?t=${encodeURIComponent(selo)}`);
  assert.doesNotMatch(linkVerificacao("https://app.advogando.io", selo), /m@x\.com|m%40x/, "o e-mail não aparece no link");
});


test("e-mail mascarado na página aberta sem login", () => {
  assert.equal(mascararEmail("Maria.Silva@Gmail.com"), "ma***@gmail.com");
  assert.equal(mascararEmail("a@x.com"), "a***@x.com");
  assert.equal(mascararEmail("lixo"), "seu e-mail");
  assert.equal(mascararEmail(null), "seu e-mail");
});

const iso = (t: number) => new Date(t).toISOString();
const google = (criada: number, email = "maria@x.com", id = `g-${email}`): IdentidadeAuth => ({ id, provider: "google", created_at: iso(criada), identity_data: { email } });
const senha = (criada: number): IdentidadeAuth => ({ id: "e", provider: "email", created_at: iso(criada), identity_data: { email: "maria@x.com" } });
const base = { email: "Maria@x.com", agora: AGORA };

test("login Google em conta não verificada com senha: protege (descarta a senha)", () => {
  const d = decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 86_400_000), google(AGORA - 5_000)], temSenha: true, verificadoEm: null });
  assert.deepEqual(d, { google: true, proteger: true, redefinirSenha: true, identidadesAlheias: [], marcarVerificado: true });
});

test("login Google: o Google de quem pré-cadastrou (outro e-mail) é removido, mesmo sem senha", () => {
  // Invasor criou a conta com o próprio Google, trocou o e-mail para o da vítima e não tem senha nem identidade "email".
  const invasor = google(AGORA - 3 * 86_400_000, "invasor@gmail.com");
  const d = decidirLoginGoogle({ ...base, identidades: [invasor, google(AGORA)], temSenha: false, verificadoEm: null });
  assert.equal(d.proteger, true);
  assert.equal(d.redefinirSenha, false);
  assert.deepEqual(d.identidadesAlheias.map((i) => i.identity_data?.email), ["invasor@gmail.com"]);
  // Senha criada direto pela API (sem identidade "email" e sem a marca): o banco diz que tem senha.
  assert.equal(decidirLoginGoogle({ ...base, identidades: [invasor, google(AGORA)], temSenha: true, verificadoEm: null }).redefinirSenha, true);
});

test("login Google: sem janela de tempo com a coluna presente (uma falha anterior é refeita no próximo login)", () => {
  const antigo = google(AGORA - JANELA_GOOGLE_NOVO_MS - 86_400_000);
  const d = decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 2 * 86_400_000), antigo], temSenha: true, verificadoEm: null });
  assert.equal(d.proteger, true);
  assert.equal(d.redefinirSenha, true);
});

test("login Google: coluna ausente (migração não aplicada) = não sei", () => {
  const ids = [senha(AGORA - 86_400_000), google(AGORA - 5_000)];
  // Conta antiga confirmada por link (confirmação bem depois da criação): conta como verificada, nada é descartado.
  const antiga = decidirLoginGoogle({ ...base, identidades: ids, temSenha: true, verificadoEm: undefined, contaCriadaEm: iso(AGORA - 90 * 86_400_000), emailConfirmadoEm: iso(AGORA - 90 * 86_400_000 + 600_000) });
  assert.deepEqual(antiga, { google: true, proteger: false, redefinirSenha: false, identidadesAlheias: [], marcarVerificado: false });
  // Conta nova (autoconfirmada na criação) e Google vinculado agora: protege.
  const nova = decidirLoginGoogle({ ...base, identidades: ids, temSenha: true, verificadoEm: undefined, contaCriadaEm: iso(AGORA - 86_400_000), emailConfirmadoEm: iso(AGORA - 86_400_000) });
  assert.equal(nova.proteger, true);
  assert.equal(nova.marcarVerificado, false, "sem coluna não há o que marcar");
  // Conta nova, mas o Google já era usado antes: não descarta de novo a cada login.
  const jaUsava = decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 9 * 86_400_000), google(AGORA - 8 * 86_400_000)], temSenha: true, verificadoEm: undefined, contaCriadaEm: iso(AGORA - 9 * 86_400_000), emailConfirmadoEm: iso(AGORA - 9 * 86_400_000) });
  assert.equal(jaUsava.proteger, false);
});

test("login Google: não protege quando não deve", () => {
  // Já verificado
  assert.deepEqual(
    decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 60_000), google(AGORA)], temSenha: true, verificadoEm: iso(AGORA - 1000) }),
    { google: true, proteger: false, redefinirSenha: false, identidadesAlheias: [], marcarVerificado: false },
  );
  // Conta nova só com Google: nada a descartar, só verifica
  assert.deepEqual(
    decidirLoginGoogle({ ...base, identidades: [google(AGORA)], temSenha: false, verificadoEm: null }),
    { google: true, proteger: false, redefinirSenha: false, identidadesAlheias: [], marcarVerificado: true },
  );
  // Google de outro e-mail: não é login Google desta conta (não prova nada)
  assert.equal(decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 60_000), google(AGORA, "outra@x.com")], temSenha: true, verificadoEm: null }).google, false);
  // Sem Google
  assert.equal(decidirLoginGoogle({ ...base, identidades: [senha(AGORA - 60_000)], temSenha: true, verificadoEm: null }).google, false);
  // Dados ruins
  assert.equal(decidirLoginGoogle({ ...base, email: null, identidades: [google(AGORA)], temSenha: true, verificadoEm: null }).google, false);
  assert.equal(decidirLoginGoogle({ ...base, identidades: null, temSenha: true, verificadoEm: null }).google, false);
  // Coluna ausente e data do Google ilegível: não protege às cegas
  assert.equal(decidirLoginGoogle({ ...base, identidades: [{ provider: "google", created_at: "lixo", identity_data: { email: "maria@x.com" } }, senha(AGORA - 1)], temSenha: true, verificadoEm: undefined }).proteger, false);
});

test("identidades alheias: só provedores externos com outro e-mail", () => {
  const ids = [senha(AGORA), google(AGORA, "MARIA@x.com"), google(AGORA, "outro@y.com"), { provider: "github", identity_data: {} } as IdentidadeAuth];
  assert.deepEqual(identidadesAlheias(ids, "maria@x.com").map((i) => i.provider + ":" + (i.identity_data?.email ?? "")), ["google:outro@y.com", "github:"]);
  assert.deepEqual(identidadesAlheias(ids, null), []);
  assert.deepEqual(identidadesAlheias(null, "maria@x.com"), []);
});
