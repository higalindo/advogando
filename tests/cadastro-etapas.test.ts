import { test } from "node:test";
import assert from "node:assert/strict";
import { apelidos } from "./_modulos.ts";

apelidos();
const {
  etapaDoCadastro, etapaPedida, cartaoSatisfeito, precisaRegistro, precisaAssinaturas, conferirOabsDoCadastro, limiteOabsDoPlano,
  numeroDaEtapa, ehCadastroAntigo, escritorioConcluido, podeSelar, CADASTRO_EM_ETAPAS_DESDE,
} = await import("../src/lib/cadastro-etapas.ts");
type Estado = Parameters<typeof etapaDoCadastro>[0];

const NOVO = "2026-12-20T12:00:00Z";
const ANTIGO = "2026-11-01T12:00:00Z";
const FUTURO = new Date(Date.now() + 5 * 86_400_000).toISOString();

// Rascunho do cadastro em etapas: tem o registro "office.draft_created" do servidor.
const base = (p: Partial<Estado> = {}): Estado => ({
  temEscritorio: true, papel: "owner", etapaGravada: "cartao", concluidoSelado: false, criadoEm: NOVO,
  status: "trialing", trialEndsAt: null, cartaoVivo: false, registroConcluido: false, registroRascunho: true, ...p,
});
// Escritório do cadastro antigo: sem registro do rascunho.
const antigo = (p: Partial<Estado> = {}): Estado => base({ etapaGravada: undefined, criadoEm: ANTIGO, registroRascunho: false, ...p });

test("etapas: sem escritório começa no plano", () => {
  assert.equal(etapaDoCadastro(base({ temEscritorio: false })), "plano");
});

test("etapas: rascunho sem cartão fica no cartão; com cartão confirmado ou teste correndo vai ao escritório", () => {
  assert.equal(etapaDoCadastro(base()), "cartao");
  assert.equal(etapaDoCadastro(base({ status: "expired" })), "cartao"); // e-mail já testado: assina na etapa do cartão
  assert.equal(etapaDoCadastro(base({ trialEndsAt: FUTURO })), "escritorio");
  assert.equal(etapaDoCadastro(base({ status: "expired", cartaoVivo: true })), "escritorio");
  assert.equal(etapaDoCadastro(base({ status: "active" })), "escritorio");
  assert.equal(etapaDoCadastro(base({ status: "past_due" })), "escritorio");
  // Gravar "escritorio" no JSON não pula o cartão: a etapa sai dos fatos.
  assert.equal(etapaDoCadastro(base({ etapaGravada: "escritorio" })), "cartao");
  // Tentativa de cobrança pendente (3DS abandonado) não conta como cartão: o servidor não a inclui em cartaoVivo.
  assert.equal(etapaDoCadastro(base({ status: "expired", cartaoVivo: false })), "cartao");
});

test("etapas: cortesia do admin (status active) sem cartão pula direto para o escritório", () => {
  assert.equal(etapaDoCadastro(base({ status: "active", cartaoVivo: false })), "escritorio");
});

test("etapas: concluído só com o selo ou com o registro do servidor; JSON adulterado não libera o painel", () => {
  assert.equal(etapaDoCadastro(base({ etapaGravada: "concluido", concluidoSelado: true, trialEndsAt: FUTURO })), "concluido");
  assert.equal(etapaDoCadastro(base({ etapaGravada: "concluido", concluidoSelado: false })), "cartao");
  assert.equal(etapaDoCadastro(base({ etapaGravada: "concluido", concluidoSelado: false, trialEndsAt: FUTURO })), "escritorio");
  // Apagar a etapa num rascunho não o torna "antigo".
  assert.equal(etapaDoCadastro(base({ etapaGravada: undefined, trialEndsAt: FUTURO })), "escritorio");
  assert.equal(etapaDoCadastro(base({ etapaGravada: "", trialEndsAt: FUTURO })), "escritorio");
  // Selo que deixou de valer (troca do segredo), mas com "office.created" no histórico: continua concluído.
  assert.equal(etapaDoCadastro(base({ etapaGravada: "concluido", concluidoSelado: false, trialEndsAt: FUTURO, registroConcluido: true })), "concluido");
});

test("etapas: created_at no passado não transforma um rascunho em cadastro antigo", () => {
  // O dono muda offices.created_at e apaga a etapa pela API do banco: o registro do rascunho continua lá.
  const adulterado = base({ etapaGravada: undefined, criadoEm: ANTIGO, trialEndsAt: FUTURO });
  assert.equal(ehCadastroAntigo(adulterado), false);
  assert.equal(etapaDoCadastro(adulterado), "escritorio");
  assert.equal(etapaDoCadastro({ ...adulterado, status: "expired", trialEndsAt: null }), "cartao");
  assert.equal(etapaDoCadastro({ ...adulterado, trialEndsAt: null }), "cartao");
  // Na dúvida (registro do rascunho desconhecido), nunca é antigo.
  assert.equal(ehCadastroAntigo({ criadoEm: ANTIGO, registroConcluido: false, registroRascunho: undefined }), false);
});

test("etapas: sócios e membros só entram em escritório que concluiu o cadastro", () => {
  assert.equal(etapaDoCadastro(base({ papel: "member" })), "aguardando");
  assert.equal(etapaDoCadastro(base({ papel: "admin", trialEndsAt: FUTURO })), "aguardando");
  assert.equal(etapaDoCadastro(base({ papel: null })), "aguardando");
  assert.equal(etapaDoCadastro(base({ papel: "admin", concluidoSelado: true })), "concluido");
  assert.equal(etapaDoCadastro(antigo({ papel: "member", status: "active" })), "concluido");
  // Membro de escritório antigo com teste reservado não fica preso (só o titular passa pelo cartão).
  assert.equal(etapaDoCadastro(antigo({ papel: "member" })), "concluido");
  assert.equal(escritorioConcluido(base({ registroConcluido: true })), true);
});

test("etapas: cadastro antigo conta como concluído, exceto o teste reservado sem cartão", () => {
  assert.equal(etapaDoCadastro(antigo({ status: "active" })), "concluido");
  assert.equal(etapaDoCadastro(antigo({ status: "expired" })), "concluido");
  assert.equal(etapaDoCadastro(antigo({ status: "trialing", trialEndsAt: FUTURO })), "concluido");
  assert.equal(etapaDoCadastro(antigo({ status: "trialing", trialEndsAt: null })), "cartao");
  assert.equal(etapaDoCadastro(antigo({ status: "trialing", trialEndsAt: null, cartaoVivo: true })), "concluido");
  // Etapa gravada (ex.: "Trocar plano" na etapa do cartão) não tira a condição de antigo.
  assert.equal(etapaDoCadastro(antigo({ etapaGravada: "cartao", status: "trialing", trialEndsAt: FUTURO })), "concluido");
  // Criado depois do início das etapas pelo cadastro antigo: vale o registro "office.created" do servidor.
  const depois = base({ etapaGravada: undefined, criadoEm: NOVO, status: "expired", registroRascunho: false });
  assert.equal(etapaDoCadastro({ ...depois, registroConcluido: true }), "concluido");
  assert.equal(etapaDoCadastro({ ...depois, registroConcluido: false }), "cartao");
  assert.ok(Date.parse(CADASTRO_EM_ETAPAS_DESDE) > Date.parse(ANTIGO));
});

test("etapas: selo gravado só quando o cadastro está mesmo concluído", () => {
  assert.equal(podeSelar(antigo({ status: "active" })), true);
  assert.equal(podeSelar(antigo({ status: "trialing", trialEndsAt: null })), false); // ainda falta o cartão
  assert.equal(podeSelar(base({ trialEndsAt: FUTURO })), false);
  assert.equal(podeSelar(base({ trialEndsAt: FUTURO, registroConcluido: true })), true);
  assert.equal(podeSelar(base({ concluidoSelado: true })), false); // já selado
});

test("etapas: consultas extras só quando precisam", () => {
  assert.equal(precisaRegistro(base()), true);
  assert.equal(precisaRegistro(base({ papel: "member" })), true);
  assert.equal(precisaRegistro(base({ concluidoSelado: true })), false);
  assert.equal(precisaRegistro(base({ temEscritorio: false })), false);
  assert.equal(precisaAssinaturas(base()), true);
  assert.equal(precisaAssinaturas(base({ papel: "member" })), false);
  assert.equal(precisaAssinaturas(base({ status: "active" })), false);
  assert.equal(precisaAssinaturas(base({ trialEndsAt: FUTURO })), false);
  assert.equal(precisaAssinaturas(base({ concluidoSelado: true })), false);
  assert.equal(cartaoSatisfeito({ status: "canceled", trialEndsAt: null, cartaoVivo: false }), false);
});

test("etapas: voltar ao plano só antes do cartão", () => {
  assert.equal(etapaPedida("cartao", "plano"), "plano");
  assert.equal(etapaPedida("escritorio", "plano"), "escritorio");
  assert.equal(etapaPedida("cartao", "escritorio"), "cartao");
  assert.equal(etapaPedida("cartao", undefined), "cartao");
  assert.equal(etapaPedida("aguardando", "plano"), "aguardando");
  assert.deepEqual(["plano", "cartao", "escritorio", "concluido"].map((e) => numeroDaEtapa(e as never)), [1, 2, 3, 4]);
});

test("OABs: limite por plano (adicionais só no Banca)", () => {
  assert.equal(limiteOabsDoPlano("autonomo"), 1);
  assert.equal(limiteOabsDoPlano("escritorio"), 3);
  assert.equal(limiteOabsDoPlano("equipe"), 5);
  assert.equal(limiteOabsDoPlano("banca"), 10);
  assert.equal(limiteOabsDoPlano("banca", 4), 14);
  assert.equal(limiteOabsDoPlano("escritorio", 4), 3);
  assert.equal(limiteOabsDoPlano("mesa"), 1); // código antigo
});

test("OABs: conferência da lista do cadastro", () => {
  const ok = conferirOabsDoCadastro([{ uf: "sp", numero: "012.345" }, { uf: "", numero: "" }], "autonomo");
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual(ok.oabs, [{ uf: "SP", numero: "012345", digitos: "12345" }]);

  const vazia = conferirOabsDoCadastro([{ uf: "", numero: "" }], "escritorio");
  assert.equal(vazia.ok, false);

  const demais = conferirOabsDoCadastro([{ uf: "SP", numero: "1" }, { uf: "RJ", numero: "2" }], "autonomo");
  assert.ok(!demais.ok && /até 1 OAB\b/.test(demais.erro));

  const tres = conferirOabsDoCadastro([{ uf: "SP", numero: "1" }, { uf: "RJ", numero: "2" }, { uf: "MG", numero: "3" }], "escritorio");
  assert.ok(tres.ok);
  const quatro = conferirOabsDoCadastro([{ uf: "SP", numero: "1" }, { uf: "RJ", numero: "2" }, { uf: "MG", numero: "3" }, { uf: "PR", numero: "4" }], "escritorio");
  assert.ok(!quatro.ok && /até 3 OABs/.test(quatro.erro));

  const extras = Array.from({ length: 12 }, (_, i) => ({ uf: "SP", numero: String(100 + i) }));
  assert.ok(conferirOabsDoCadastro(extras, "banca", 2).ok);
  assert.equal(conferirOabsDoCadastro(extras, "banca", 1).ok, false);

  const repetida = conferirOabsDoCadastro([{ uf: "SP", numero: "12345" }, { uf: "sp", numero: "0012345" }], "equipe");
  assert.ok(!repetida.ok && repetida.indice === 1);

  const semUf = conferirOabsDoCadastro([{ uf: "SP", numero: "1" }, { uf: "XX", numero: "2" }], "equipe");
  assert.ok(!semUf.ok && semUf.indice === 1);
  const semNumero = conferirOabsDoCadastro([{ uf: "SP", numero: "abc" }], "equipe");
  assert.ok(!semNumero.ok && semNumero.indice === 0);
});

test("OABs: linha com UF e sem número (\"Incluir outra OAB\" sem preencher) é ignorada", () => {
  const r = conferirOabsDoCadastro([{ uf: "SP", numero: "123" }, { uf: "SP", numero: "" }, { uf: "RJ", numero: "  " }], "equipe");
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.oabs.length, 1);
  const so = conferirOabsDoCadastro([{ uf: "SP", numero: "" }], "equipe");
  assert.ok(!so.ok && /pelo menos 1/.test(so.erro));
});
