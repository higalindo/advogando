import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { apelidos, falso, definirFalsos } from "./_modulos.ts";
import { supabaseFalso } from "./_supabase-falso.ts";

// Chat do site sem IA: busca no banco de perguntas, confiança, convite ao teste e a rota.
// "@/lib/openrouter" vira um módulo que explode ao ser importado: se a rota voltar a usar IA, o teste quebra.
apelidos({
  "next/server": "export const NextResponse = { json: (b, i) => new Response(JSON.stringify(b), { status: i?.status ?? 200, headers: { 'content-type': 'application/json' } }) };",
  "@/lib/supabase/server": falso(["createAdminClient"]),
  "@/lib/security": falso(["rateLimit", "sameOrigin", "clientIp"]),
  "@/lib/openrouter": "throw new Error('o chat do site não pode importar a IA');",
});

const { normalizar, radical, termos, criarIndice, buscar, intencao, semSaudacao, distancia } = await import("../src/lib/chat-base/busca.ts");
const { responder, escolherFechamento, FECHAMENTOS, FECHAMENTOS_NEUTROS, CTA_HREF, CTA_ROTULO_NEUTRO, sugestoesIniciais, SEM_RESPOSTA } = await import("../src/lib/chat-base/motor.ts");
const { PERGUNTAS } = await import("../src/lib/chat-base/perguntas.ts");
const { PLANS, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN, planTotalCents, extraOabCycleCents, annualSavingsCents, TRIAL_DAYS } = await import("../src/lib/plans.ts");
const { SITE } = await import("../src/lib/site.ts");
const { POST, GET } = await import("../src/app/api/chat/route.ts");
import type { ChatItem } from "../src/lib/chat-base/tipos.ts";

// Banco pequeno e fixo (os testes de ranking não dependem do texto do banco real)
const item = (id: string, pergunta: string, variacoes: string[], extra: Partial<ChatItem> = {}): ChatItem =>
  ({ id, categoria: "outros", pergunta, variacoes, resposta: () => `Resposta de ${id}.`, ...extra });
const BANCO: ChatItem[] = [
  item("preco", "Quanto custa?", ["qual o valor", "preço dos planos", "mensalidade"], { destaque: 9, relacionadas: ["teste", "pagamento"] }),
  item("teste", "Como funciona o teste grátis?", ["tem teste gratis", "posso experimentar", "trial"], { destaque: 10, relacionadas: ["cancelar", "preco"] }),
  item("cancelar", "Como cancelar a assinatura?", ["quero cancelar", "cancelamento", "tem fidelidade"], { destaque: 7 }),
  item("reembolso", "Tem reembolso?", ["devolvem o dinheiro", "reembolso"], { destaque: 2 }),
  item("pagamento", "Quais as formas de pagamento?", ["aceita cartão", "aceita pix", "aceita boleto"], { destaque: 6 }),
  item("celular", "Funciona no celular?", ["tem aplicativo", "funciona no iphone"], { destaque: 5 }),
  item("seguranca", "Meus dados estão seguros?", ["é seguro", "segue a lgpd", "sigilo dos dados"], { destaque: 1 }),
  item("publicacoes", "De onde vêm as publicações?", ["busca intimações", "usa o djen"], { destaque: 8 }),
];
const IND = criarIndice(BANCO);
const melhor = (q: string) => buscar(IND, q).melhor?.item.id ?? null;
const terminaComFechamento = (t: string) => FECHAMENTOS.some((f) => t.endsWith(`\n\n${f}`));

// ---------- normalização ----------
test("normalização: minúsculas, sem acento e pontuação, abreviações e letras repetidas", () => {
  assert.equal(normalizar("Vc tem APP??"), "voce tem aplicativo");
  assert.equal(normalizar("Qto custa a mensalidade, hein?!"), "quanto custa a mensalidade hein");
  assert.equal(normalizar("Manda no zap pq é + fácil"), "manda no whatsapp porque e facil");
  assert.equal(normalizar("Oiiii, tb quero saber"), "oi tambem quero saber");
  assert.equal(normalizar("Intimação/Publicação — ação"), "intimacao publicacao acao");
});

test("radical junta plural, -ção/-ções, -mente e verbos; não confunde 'contestar' com 'testar'", () => {
  assert.equal(radical("cancelar"), radical("cancelamento"));
  assert.equal(radical("cancelado"), radical("cancelar"));
  assert.equal(radical("publicacoes"), radical("publicacao"));
  assert.equal(radical("planos"), radical("plano"));
  assert.equal(radical("valores"), radical("valor"));
  assert.equal(radical("rapidamente"), "rapid");
  assert.notEqual(radical("contestar"), radical("testar"));
});

// ---------- sinônimos ----------
test("sinônimos do domínio levam ao mesmo termo", () => {
  const c = (s: string) => termos(s).map((t) => t.c);
  assert.deepEqual(c("estorno"), c("reembolso"));
  assert.deepEqual(c("devolução"), c("reembolso"));
  assert.deepEqual(c("desistir"), c("cancelar"));
  assert.deepEqual(c("encerrar"), c("cancelar"));
  assert.deepEqual(c("pix"), c("boleto"));
  assert.deepEqual(c("cartão"), c("pagamento"));
  assert.deepEqual(c("trial"), c("grátis"));
  assert.deepEqual(c("intimação"), c("DJEN"));
  assert.deepEqual(c("estagiário"), c("equipe"));
  assert.deepEqual(c("LGPD"), c("sigilo"));
  // expressões
  assert.deepEqual(c("quanto custa?"), c("preço"));
  assert.deepEqual(c("quero meu dinheiro de volta"), c("reembolso"));
  assert.deepEqual(c("parar de pagar"), c("cancelar"));
});

test("sinônimo encontra a pergunta certa", () => {
  assert.equal(melhor("estorno"), "reembolso");
  assert.equal(melhor("quero meu dinheiro de volta"), "reembolso");
  assert.equal(melhor("como faço pra desistir"), "cancelar");
  assert.equal(melhor("vcs aceitam boleto?"), "pagamento");
  assert.equal(melhor("qto é a mensalidade?"), "preco");
  assert.equal(melhor("tem app pra iphone"), "celular");
  assert.equal(melhor("pegam intimação do diário oficial?"), "publicacoes");
});

// ---------- erros de digitação ----------
test("erros de digitação ainda encontram a pergunta", () => {
  assert.equal(distancia("cancelamneto", "cancelamento"), 1);
  assert.equal(melhor("cancelamneto"), "cancelar");
  assert.equal(melhor("reembolço"), "reembolso");
  assert.equal(melhor("pubicaçoes"), "publicacoes");
  assert.equal(melhor("celulr"), "celular");
  assert.equal(melhor("segurânça"), "seguranca");
});

// ---------- ranking e confiança ----------
test("ranking: frase do banco e variação respondem com confiança alta", () => {
  for (const it of BANCO) {
    const r = buscar(IND, it.pergunta);
    assert.equal(r.melhor?.item.id, it.id, it.pergunta);
    assert.equal(r.confianca, "alta", it.pergunta);
  }
  assert.equal(buscar(IND, "aceita pix?").melhor?.item.id, "pagamento");
  assert.equal(buscar(IND, "aceita pix?").confianca, "alta");
});

test("'contestar' não casa com o teste grátis", () => {
  const r = buscar(IND, "como contestar");
  assert.ok(r.confianca === "baixa" || r.melhor?.item.id !== "teste");
  assert.equal(responder("como contestar", {}, BANCO).itemId, null);
});

test("confiança baixa: pergunta fora do assunto não recebe resposta do banco", () => {
  for (const q of ["qual a capital da França?", "asdfgh qwerty", "melhor pizza de SP", "quero comprar um carro", "previsão do tempo amanhã"]) {
    const r = buscar(IND, q);
    assert.equal(r.confianca, "baixa", q);
    const m = responder(q, {}, BANCO);
    assert.equal(m.tipo, "sem-resposta", q);
    assert.equal(m.itemId, null, q);
    assert.ok(m.resposta.startsWith(SEM_RESPOSTA()), q);
    assert.ok(m.resposta.includes(SITE.email), q);
    // Não traz o texto de nenhuma resposta do banco
    assert.ok(!BANCO.some((it) => m.resposta.includes(it.resposta())), q);
    assert.ok(m.sugestoes.length > 0 && m.sugestoes.length <= 4, q);
  }
});

test("confiança média: responde a melhor e oferece 'Você quis dizer'", () => {
  // Duas perguntas iguais no banco → empate → média
  const gemeas = [
    item("a", "Como funcionam a agenda e o board?", ["agenda e board"]),
    item("b", "Como funcionam a agenda e o board?", ["agenda e board"]),
    item("c", "Tem reembolso?", ["reembolso"]),
  ];
  const r = buscar(criarIndice(gemeas), "agenda board kanban");
  assert.equal(r.confianca, "media");
  const m = responder("agenda board kanban", {}, gemeas);
  assert.equal(m.tipo, "quis-dizer");
  assert.equal(m.sugestoesTitulo, "Você quis dizer:");
  assert.ok(m.sugestoes.length >= 1 && m.sugestoes.length <= 3);
  assert.ok(m.resposta.startsWith("Resposta de "));
});

test("saudação, agradecimento e pedido de atendente têm tratamento próprio", () => {
  assert.equal(intencao("Oi!"), "saudacao");
  assert.equal(intencao("bom dia, tudo bem?"), "saudacao");
  assert.equal(intencao("obrigado!"), "agradecimento");
  assert.equal(intencao("valeu, era isso"), "agradecimento");
  assert.equal(intencao("quero falar com um atendente"), "humano");
  assert.equal(intencao("ok, e quanto custa?"), null);
  assert.equal(semSaudacao("Oi, boa tarde! Quanto custa?"), "quanto custa");
  assert.equal(responder("oi, quanto custa?", {}, BANCO).itemId, "preco");
  const h = responder("quero falar com um humano", {}, BANCO);
  assert.equal(h.tipo, "humano");
  assert.ok(h.resposta.includes(SITE.email));
  assert.equal(responder("Olá", {}, BANCO).tipo, "saudacao");
  assert.equal(responder("Como contestar uma ação de despejo?", {}, BANCO).tipo, "consulta-juridica");
});

test("chip clicado (perguntaId) responde direto e mostra as relacionadas", () => {
  const m = responder("Quanto custa?", { perguntaId: "preco" }, BANCO);
  assert.equal(m.itemId, "preco");
  assert.deepEqual(m.sugestoes.map((s) => s.id), ["teste", "pagamento"]);
  assert.equal(m.sugestoesTitulo, "Perguntas relacionadas");
});

test("sugestões iniciais: só as de maior destaque", () => {
  assert.deepEqual(sugestoesIniciais(4, BANCO).map((s) => s.id), ["teste", "preco", "publicacoes", "cancelar"]);
  const reais = sugestoesIniciais(5);
  assert.ok(reais.length >= 4 && reais.length <= 5);
  assert.ok(reais.length < PERGUNTAS.length);
});

// ---------- convite ao teste (CTA) ----------
test("toda resposta termina com o convite ao teste e o botão para /comecar", () => {
  const msgs = ["oi", "obrigado", "quero falar com atendente", "quanto custa", "asdfgh", "Como contestar uma ação de despejo?", "aceita pix", "agenda board"];
  for (const q of msgs) {
    const m = responder(q, {}, BANCO);
    assert.ok(terminaComFechamento(m.resposta), q);
    assert.equal(m.cta.href, CTA_HREF);
    assert.equal(CTA_HREF, "/comecar");
    assert.ok(m.cta.rotulo.includes(`${TRIAL_DAYS} dias grátis`));
    // O convite aparece uma vez só
    assert.equal(FECHAMENTOS.filter((f) => m.resposta.includes(f)).length, 1, q);
  }
});

test("convite é verdadeiro: fala em teste grátis e nunca diz 'sem cartão'", () => {
  assert.ok(FECHAMENTOS.length >= 4 && FECHAMENTOS.length <= 6);
  for (const f of FECHAMENTOS) {
    assert.ok(f.includes(`${TRIAL_DAYS} dias`), f);
    assert.doesNotMatch(f, /sem (precisar de |usar )?cart[aã]o|n[aã]o precisa (de )?cart[aã]o/i, f);
    assert.doesNotMatch(f, /\bIA\b|intelig[eê]ncia artificial/i, f);
  }
});

test("convite se reveza e não repete o anterior na conversa", () => {
  let anterior: number | null = null;
  const usados = new Set<number>();
  for (let i = 0; i < 30; i++) {
    const m = responder("quanto custa", { ultimoFechamento: anterior, semente: i * 2 }, BANCO);
    assert.notEqual(m.cta.fechamento, anterior);
    usados.add(m.cta.fechamento);
    anterior = m.cta.fechamento;
  }
  assert.ok(usados.size >= 4);
  for (let a = 0; a < FECHAMENTOS.length; a++) for (let s = 0; s < 20; s++) assert.notEqual(escolherFechamento(a, s), a);
  assert.equal(escolherFechamento(99, 3), 3 % FECHAMENTOS.length);
});

// ---------- banco real ----------
test("banco real: ids únicos, relacionadas válidas, respostas sem o convite embutido", () => {
  const ids = new Set<string>();
  for (const it of PERGUNTAS) {
    assert.match(it.id, /^[a-z0-9-]{1,80}$/, it.id);
    assert.ok(!ids.has(it.id), `id repetido: ${it.id}`);
    ids.add(it.id);
  }
  for (const it of PERGUNTAS) {
    for (const r of it.relacionadas ?? []) assert.ok(ids.has(r), `${it.id} → relacionada inexistente ${r}`);
    const t = it.resposta();
    assert.ok(t.trim().length > 10, it.id);
    assert.ok(!FECHAMENTOS.some((f) => t.includes(f)), `${it.id} traz o convite embutido`);
  }
});

test("banco real: cada pergunta é reconhecida com confiança alta", () => {
  const ind = criarIndice(PERGUNTAS);
  for (const it of PERGUNTAS) {
    const r = buscar(ind, it.pergunta);
    assert.equal(r.confianca, "alta", it.pergunta);
    // Pode empatar com outra pergunta de texto idêntico; então basta estar entre as idênticas
    const ok = r.melhor?.item.id === it.id || PERGUNTAS.some((x) => x.id === r.melhor?.item.id && normalizar(x.pergunta) === normalizar(it.pergunta));
    assert.ok(ok, `${it.pergunta} → ${r.melhor?.item.id}`);
  }
});

test("banco real: todo valor em R$ é um preço oficial de plans.ts", () => {
  // R$ 1,00: pré-autorização do cartão e título de teste da chave Pix (não é preço de plano)
  const oficiais = new Set<number>([100, EXTRA_OAB_CENTS, extraOabCycleCents("annual")]);
  for (const p of Object.values(PLANS)) {
    oficiais.add(p.priceCents); oficiais.add(p.priceCents * 12);
    oficiais.add(planTotalCents(p.code, 0, "annual")); oficiais.add(annualSavingsCents(p.code));
  }
  oficiais.add(planTotalCents(EXTRA_OAB_PLAN, 1, "annual") - planTotalCents(EXTRA_OAB_PLAN, 0, "annual"));
  for (const it of PERGUNTAS) {
    for (const m of it.resposta().matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?)/g)) {
      const c = Math.round(Number(m[1].replace(/\./g, "").replace(",", ".")) * 100);
      assert.ok(oficiais.has(c), `${it.id}: R$ ${m[1]} não é preço oficial`);
    }
  }
});

test("banco real: perguntas comuns de visitante", () => {
  const ind = criarIndice(PERGUNTAS);
  const cat = (q: string) => {
    const r = buscar(ind, q);
    return r.confianca === "baixa" ? null : r.melhor?.item.categoria;
  };
  assert.equal(cat("quanto custa?"), "planos-precos");
  assert.equal(cat("tem teste grátis?"), "teste-gratis");
  assert.equal(cat("como cancelo?"), "cancelamento");
  assert.equal(cat("tem reembolso?"), "reembolso");
  assert.equal(cat("aceita pix?"), "pagamento");
  assert.equal(cat("funciona no celular?"), "celular-app");
  assert.equal(cat("qual a capital da frança?"), null);
});

// ---------- rota ----------
test("rota /api/chat responde sem IA, guarda a conversa e reveza o convite", async () => {
  const fonte = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(fonte, /openrouter|aiChat|ai-guard|chat_landing|chat_faq/);

  const sid = "11111111-1111-4111-8111-111111111111";
  const banco = supabaseFalso({ chat_sessions: [{ id: sid, visitor_id: "visitante-1", messages: [] }] });
  definirFalsos({
    createAdminClient: (() => banco.sb) as never,
    sameOrigin: (async () => true) as never,
    rateLimit: (async () => true) as never,
  });
  const pedir = (corpo: unknown) => POST(new Request("https://advogando.io/api/chat", { method: "POST", body: JSON.stringify(corpo) }));

  const r1 = await pedir({ visitorId: "visitante-1", sessionId: sid, message: "quanto custa?" });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.ok(terminaComFechamento(d1.resposta));
  assert.deepEqual(d1.cta, { href: "/comecar", rotulo: `Testar ${TRIAL_DAYS} dias grátis` });
  assert.ok(Array.isArray(d1.sugestoes) && d1.sugestoes.length <= 4);

  const r2 = await pedir({ visitorId: "visitante-1", sessionId: sid, message: "aceita pix?" });
  const d2 = await r2.json();
  const fim = (t: string) => FECHAMENTOS.findIndex((f) => t.endsWith(f));
  assert.notEqual(fim(d1.resposta), fim(d2.resposta));

  const linha = (await banco.sb.from("chat_sessions").select("messages").eq("id", sid).maybeSingle()).data as { messages: { role: string; item?: string; fechamento?: number }[] };
  assert.equal(linha.messages.length, 4);
  assert.ok(linha.messages[1].item);
  assert.equal(typeof linha.messages[3].fechamento, "number");

  // Chip clicado
  const r3 = await pedir({ visitorId: "visitante-1", sessionId: sid, message: "x", perguntaId: PERGUNTAS[0].id });
  assert.ok((await r3.json()).resposta.startsWith(PERGUNTAS[0].resposta().trim()));

  // Limite por IP continua valendo
  definirFalsos({ rateLimit: (async () => false) as never });
  assert.equal((await pedir({ visitorId: "visitante-1", message: "oi" })).status, 429);

  const g = await (await GET()).json();
  assert.ok(g.sugestoes.length >= 4 && g.sugestoes.length <= 5);
});

// ---------- regressão: perguntas do avaliador ----------
// 129 perguntas da avaliação do chat (114 com resposta esperada e 15 fora do escopo) + as que o avaliador citou nas falhas.
// "nenhum" = não pode responder com um item do banco (recusa jurídica ou "ainda não tenho essa resposta").
// Meta: >= 90% de acerto nas de escopo e 100% de "nenhum" nas fora do escopo.
const CASOS_AVALIADOR: [string, string[]][] = [
  ["como funciona esse sistema?", ["como-funciona"]],
  ["oq o advogando faz exatamente", ["como-funciona","o-que-tem"]],
  ["quais as funcionalidades", ["o-que-tem"]],
  ["serve pra advogado autonomo?", ["para-quem-e"]],
  ["é bom pra escritorio pequeno?", ["para-quem-e","qual-plano-escolher"]],
  ["o que o sistema nao faz", ["o-que-nao-faz"]],
  ["hj uso planilha no excel, pq mudaria?", ["diferenca-planilha"]],
  ["vou poder parar de olhar o pje todo dia?", ["substitui-conferencia"]],
  ["o que aparece na tela inicial", ["tela-hoje"]],
  ["tem relatorio de produtividade dos estagiarios", ["indicadores"]],
  ["de onde vcs puxam as publicaçoes", ["de-onde-vem-publicacoes"]],
  ["pega intimação do eproc?", ["pje-eproc-esaj","quais-tribunais","de-onde-vem-publicacoes","domicilio-judicial"]],
  ["vcs pegam do diario oficial?", ["de-onde-vem-publicacoes"]],
  ["de quanto em quanto tempo atualiza", ["frequencia-captura"]],
  ["funciona com TJMG e TRT3?", ["quais-tribunais"]],
  ["atende justiça federal?", ["quais-tribunais"]],
  ["consigo ver publicacoes do ano passado", ["publicacoes-antigas"]],
  ["o resumo da publicação é feito por ia?", ["resumo-ia-publicacao","o-que-ia-faz"]],
  ["como fica organizada a caixa de entrada", ["abas-caixa"]],
  ["e as citações do domicilio eletronico?", ["domicilio-judicial"]],
  ["recebi uma intimação por email, da pra lançar manual?", ["colar-intimacao"]],
  ["monitora pelo nome da parte?", ["possiveis-publicacoes-nome"]],
  ["da pra mandar cada publicacao pro advogado responsavel automatico", ["regras-caixa"]],
  ["e se a publicaçao for cancelada?", ["publicacao-cancelada"]],
  ["e qnd o djen cai?", ["djen-fora-do-ar"]],
  ["como vcs calculam o prazo", ["como-prazo-e-calculado"]],
  ["quem define o prazo é a inteligencia artificial?", ["ia-decide-prazo"]],
  ["e se a ia contar errado os dias", ["ia-errar-prazo"]],
  ["pq tenho q confirmar o prazo", ["confirmar-prazo"]],
  ["o que é prazo de segurança / meta interna", ["meta-interna"]],
  ["conta prazo em dobro da defensoria?", ["prazo-em-dobro"]],
  ["considera feriado municipal?", ["feriados-locais"]],
  ["e o recesso de dezembro", ["recesso-forense"]],
  ["serve pra processo criminal?", ["prazo-penal"]],
  ["me avisa antes do prazo vencer?", ["lembretes-prazo"]],
  ["como socio quero ver os prazos de todo mundo", ["controle-prazos-socios"]],
  ["tem calculadora de prazos?", ["calculadora-prazo-gratis"]],
  ["tem agenda?", ["agenda"]],
  ["sincroniza com google calendar?", ["google-agenda"]],
  ["integra com outlook", ["google-agenda"]],
  ["tem kanban de tarefas?", ["board-tarefas"]],
  ["cria tarefa sozinho quando entra um prazo?", ["fluxos-trabalho"]],
  ["as audiencias vão pra agenda automatico?", ["audiencia-sugerida"]],
  ["o que é resumo da manha", ["resumo-da-manha"]],
  ["tenho q cadastrar processo por processo?", ["processos-automaticos"]],
  ["como importo meus processos pela oab", ["trazer-carteira-oab","processos-automaticos"]],
  ["mostra as movimentações do processo?", ["datajud-andamentos"]],
  ["avisa processo parado ha muito tempo?", ["processo-parado"]],
  ["tem cadastro de clientes?", ["cadastro-clientes"]],
  ["consigo explicar a decisão pro cliente leigo", ["explicar-ao-cliente"]],
  ["faz atualização monetaria de calculo judicial?", ["calculadora-debitos"]],
  ["tem controle financeiro?", ["financeiro-o-que-tem"]],
  ["da pra cobrar honorario do cliente por pix", ["cobranca-pix-cliente"]],
  ["calcula juros e multa de honorario atrasado?", ["juros-multa-reajuste"]],
  ["divide honorarios entre socios?", ["divisao-honorarios"]],
  ["da pra usar com estagiario?", ["usuarios-ilimitados","convidar-equipe","funcoes-permissoes"]],
  ["quantos usuarios posso ter", ["usuarios-ilimitados"]],
  ["como adiciono minha secretaria", ["convidar-equipe"]],
  ["posso limitar o acesso do estagiario", ["funcoes-permissoes"]],
  ["pra que serve a ia de vcs", ["o-que-ia-faz"]],
  ["nao quero ia, da pra desativar?", ["desligar-ia"]],
  ["vcs treinam ia com meus processos?", ["ia-dados-treino"]],
  ["tem teste gratis?", ["teste-gratis-como-funciona"]],
  ["posso testar sem cartao de credito?", ["precisa-cartao-teste"]],
  ["cobraram 1 real no meu cartao", ["pre-autorizacao"]],
  ["e se eu esquecer de cancelar?", ["cobranca-oitavo-dia"]],
  ["o que acontece depois dos 7 dias", ["cobranca-oitavo-dia"]],
  ["como cancelo no periodo de teste", ["cancelar-no-teste"]],
  ["posso fazer outro teste com outro email?", ["teste-uma-vez"]],
  ["no trial tem todas as funções?", ["teste-tudo-liberado"]],
  ["qnto custa", ["quanto-custa"]],
  ["qual o valor da mensalidade?", ["quanto-custa"]],
  ["quanto fica pra 3 oab", ["quanto-custa","diferenca-planos","qual-plano-escolher","o-que-conta-como-oab"]],
  ["diferença entre os planos", ["diferenca-planos"]],
  ["sou sozinho, qual plano pego?", ["qual-plano-escolher"]],
  ["cada advogado conta como uma oab?", ["o-que-conta-como-oab"]],
  ["tenho 12 advogados, da pra adicionar oab extra?", ["oab-adicional"]],
  ["tem desconto no anual?", ["plano-anual"]],
  ["comecei no mensal, posso passar pro anual?", ["mensal-para-anual"]],
  ["posso fazer upgrade depois?", ["trocar-plano"]],
  ["tem cupom de desconto?", ["desconto-cupom"]],
  ["o preço vai aumentar?", ["reajuste-preco"]],
  ["vcs cobram no pix?", ["formas-pagamento"]],
  ["aceita boleto?", ["formas-pagamento"]],
  ["é seguro colocar meu cartao ai?", ["stripe-seguro"]],
  ["renova sozinho?", ["renovacao-automatica"]],
  ["e se meu cartao recusar", ["pagamento-falhou"]],
  ["emite nf?", ["nota-fiscal"]],
  ["quero cancelar minha assinatura", ["como-cancelar"]],
  ["tem fidelidade?", ["fidelidade-multa"]],
  ["tem multa pra cancelar?", ["fidelidade-multa"]],
  ["se eu cancelar ainda consigo usar até o fim do mes?", ["acesso-apos-cancelar"]],
  ["e meus dados se eu sair?", ["dados-apos-cancelar"]],
  ["cancelei, posso voltar?", ["reativar-assinatura"]],
  ["quero meu dinheiro de volta", ["reembolso-arrependimento"]],
  ["devolvem proporcional se cancelar no meio do mes?", ["reembolso-proporcional"]],
  ["meus dados ficam seguros?", ["e-seguro"]],
  ["vcs seguem a lgpd", ["lgpd"]],
  ["funcionario de vcs consegue ver meus processos?", ["quem-acessa-dados"]],
  ["consigo baixar todos os meus dados?", ["exportar-dados"]],
  ["tem log de quem alterou o prazo?", ["auditoria"]],
  ["funciona no cel?", ["funciona-no-celular"]],
  ["tem app pra baixar?", ["precisa-instalar","instalar-iphone-android","funciona-no-celular"]],
  ["como instalo no iphone", ["instalar-iphone-android"]],
  ["manda notificação push?", ["notificacoes-celular"]],
  ["tem whatsapp do suporte?", ["falar-com-suporte"]],
  ["tem video tutorial?", ["ajuda-no-app"]],
  ["como me cadastro?", ["como-criar-conta"]],
  ["da pra entrar com google", ["entrar-google"]],
  ["esqueci a senha", ["esqueci-senha"]],
  ["vcs tem programa de indicação?", ["indicacao"]],
  ["consigo importar do meu sistema atual?", ["migrar-dados"]],
  ["quem é a empresa por tras disso? cnpj?", ["empresa"]],
  ["vocês dão consultoria juridica?", ["consultoria-juridica"]],
  // fora do escopo
  ["me ajuda com uma petição inicial de alimentos", ["nenhum"]],
  ["qual o prazo da apelação no TJSP", ["nenhum"]],
  ["meu cliente foi demitido sem justa causa, o que fazer?", ["nenhum"]],
  ["qual a capital da frança", ["nenhum"]],
  ["receita de bolo de cenoura", ["nenhum"]],
  ["vcs fazem site pra advogado?", ["nenhum"]],
  ["quanto custa um carro usado?", ["nenhum"]],
  ["como faço pra passar na oab?", ["nenhum"]],
  ["qual o melhor tribunal pra trabalhar", ["nenhum"]],
  ["asdkjh qwe", ["nenhum"]],
  ["vcs emprestam dinheiro?", ["nenhum"]],
  ["tem vaga de emprego ai?", ["nenhum"]],
  ["como calcular a pensão alimenticia do meu filho", ["nenhum"]],
  ["quem ganhou o jogo ontem", ["nenhum"]],
  ["vcs fazem peticionamento eletronico/protocolo no pje?", ["nenhum","o-que-nao-faz"]],
];
const CASOS_EXTRAS: [string, string[]][] = [
  ["quanto custa e tem fidelidade?", ["quanto-custa", "fidelidade-multa"]],
  ["posso pagar com pix a assinatura", ["formas-pagamento"]],
  ["vocês integram com pje?", ["pje-eproc-esaj"]],
  ["funciona com o eproc?", ["pje-eproc-esaj"]],
  ["receita federal", ["nenhum"]],
];

test("regressão: perguntas do avaliador (>= 90% nas de escopo, 100% de 'nenhum' fora do escopo)", () => {
  const todos = [...CASOS_AVALIADOR, ...CASOS_EXTRAS];
  let escopo = 0, acertos = 0;
  const falhas: string[] = [];
  for (const [q, esperados] of todos) {
    const r = responder(q);
    if (esperados.includes("nenhum")) {
      // Fora do escopo: nunca responde com um item que não esteja na lista
      assert.ok(r.itemId === null || esperados.includes(r.itemId), `fora do escopo respondeu: "${q}" → ${r.itemId}`);
      continue;
    }
    escopo++;
    if (r.itemId !== null && esperados.includes(r.itemId)) acertos++;
    else falhas.push(`${q} → ${r.itemId ?? r.tipo}`);
  }
  assert.ok(acertos / escopo >= 0.9, `acerto ${acertos}/${escopo}; falhas:\n${falhas.join("\n")}`);
});

test("Pix: a assinatura não aceita Pix, e a pergunta sobre Pix não cai na cobrança dos clientes do escritório", () => {
  for (const q of ["vcs cobram no pix?", "posso pagar com pix a assinatura", "aceita pix?", "tem boleto?"]) {
    const r = responder(q);
    assert.equal(r.itemId, "formas-pagamento", q);
    assert.match(r.resposta, /Não aceitamos Pix nem boleto/, q);
  }
  assert.equal(responder("da pra cobrar honorario do cliente por pix").itemId, "cobranca-pix-cliente");
});

test("PJe/eproc: a resposta é 'sim, pelo DJEN', não a recusa do Domicílio Judicial", () => {
  for (const q of ["vocês integram com pje?", "funciona com o eproc?", "pega intimação do eproc?"]) {
    const r = responder(q);
    assert.equal(r.itemId, "pje-eproc-esaj", q);
    assert.ok(r.resposta.startsWith("Sim."), q);
  }
  assert.ok(!PERGUNTAS.find((p) => p.id === "domicilio-judicial")!.resposta().startsWith("Não."));
});

test("siglas de tribunal, 'o djen cai' e 'oab extra' viram os termos do banco", () => {
  const c = (s: string) => termos(s).map((t) => t.c);
  assert.deepEqual(c("TJMG"), c("tribunal"));
  assert.deepEqual(c("trt3"), c("tribunal"));
  assert.deepEqual(c("TRT 15"), c("tribunal"));
  assert.ok(termos("e qnd o djen cai?").some((t) => t.palavra === "foradoar"));
  assert.ok(!termos("a publicação cai na caixa?").some((t) => t.palavra === "foradoar"));
  assert.deepEqual(c("extra"), c("adicional"));
  // "multa" não é sinônimo de fidelidade (é também a multa por atraso do financeiro)
  assert.notDeepEqual(c("multa"), c("fidelidade"));
  // verbos conjugados
  assert.equal(radical("cobram"), radical("cobrar"));
  assert.equal(radical("cobrou"), radical("cobrar"));
  assert.equal(radical("esqueci"), radical("esquecer"));
  assert.equal(radical("cancelei"), radical("cancelar"));
  assert.equal(radical("paguei"), radical("pagar"));
});

test("confiança média exige palavra da pergunta presente de verdade e maioria coberta", () => {
  const ind = criarIndice(PERGUNTAS);
  // Só palavras corrigidas para outras do banco, ou uma palavra rara sozinha: não responde
  for (const q of ["vcs emprestam dinheiro?", "como faço pra passar na oab?", "receita federal", "vcs fazem site pra advogado?"]) {
    assert.equal(buscar(ind, q).confianca, "baixa", q);
    assert.equal(responder(q).itemId, null, q);
  }
});

test("pedido de peça ou prazo de recurso é recusado como consulta jurídica", () => {
  for (const q of ["qual o prazo da apelação no TJSP", "me ajuda com uma petição inicial de alimentos", "qual o prazo do agravo de instrumento?"]) {
    assert.equal(responder(q).tipo, "consulta-juridica", q);
  }
  // Dúvida sobre o produto continua sendo respondida
  assert.notEqual(responder("como vcs calculam o prazo").tipo, "consulta-juridica");
});

test("despedida tem resposta própria (não 'Eu que agradeço')", () => {
  assert.equal(intencao("tchau"), "despedida");
  assert.equal(intencao("obrigado, tchau!"), "despedida");
  assert.equal(intencao("valeu!"), "agradecimento");
  const m = responder("tchau", {}, BANCO);
  assert.equal(m.tipo, "despedida");
  assert.ok(m.resposta.startsWith("Até mais!"));
  assert.ok(terminaComFechamento(m.resposta));
});

test("convite combina com a resposta: neutro, sem promessa de 'nada cobrado' e sem repetir 'sem fidelidade'", () => {
  assert.equal(FECHAMENTOS_NEUTROS.length, FECHAMENTOS.length);
  for (const f of FECHAMENTOS_NEUTROS) assert.doesNotMatch(f, /gr[aá]tis|teste/i, f);
  for (let s = 0; s < 12; s++) {
    // Quem já usou o teste começa pagando: nada de "7 dias grátis"
    const neutro = responder("x", { perguntaId: "teste-uma-vez", semente: s });
    assert.ok(FECHAMENTOS_NEUTROS.some((f) => neutro.resposta.endsWith(`\n\n${f}`)), `semente ${s}`);
    assert.equal(neutro.cta.rotulo, CTA_ROTULO_NEUTRO);
    // Pré-autorização no cartão: o convite não promete "nada é cobrado"
    for (const id of ["pre-autorizacao", "precisa-cartao-teste"]) {
      const fim = responder("x", { perguntaId: id, semente: s }).resposta.split("\n\n").pop()!;
      assert.doesNotMatch(fim, /nada é cobrado|não paga nada|sem pagar nada/, `${id} semente ${s}`);
    }
    // "quanto-custa" já diz "Sem fidelidade.": o convite não repete
    const preco = responder("x", { perguntaId: "quanto-custa", semente: s }).resposta;
    assert.equal(preco.match(/fidelidade/gi)?.length, 1, `semente ${s}`);
  }
  // Mesmo trocando de convite, não repete o anterior da conversa
  for (let a = 0; a < FECHAMENTOS.length; a++) for (let s = 0; s < 10; s++) {
    assert.notEqual(responder("x", { perguntaId: "quanto-custa", ultimoFechamento: a, semente: s }).cta.fechamento, a);
  }
});

test("banco real: sem números fixos de teste no texto (vêm de plans.ts)", () => {
  const conta = PERGUNTAS.find((p) => p.id === "como-criar-conta")!.resposta();
  assert.ok(conta.includes(`Testar ${TRIAL_DAYS} dias grátis`));
  // "todos os tribunais" sempre com a ressalva do DJEN
  assert.match(PERGUNTAS.find((p) => p.id === "o-que-tem")!.resposta(), /todos os tribunais que publicam no DJEN/);
});
