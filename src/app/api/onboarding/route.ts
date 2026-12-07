import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { clientIp, isUserBlocked, rateLimit, rateLimitKey, sameOrigin, sha256 } from "@/lib/security";
import { validarOab, type OabCheck } from "@/lib/oab";
import {
  OAB_TESTE_USADO, OAB_CORRIDA_MSG, encerrarTesteECobrarAgora, liberarTesteOab, officeEmTeste,
  oabTesteUsadoEmOutro, reservarTesteOab,
} from "@/lib/teste-oab";
import { logActivity, officeHasAccess, vinculoAtual } from "@/lib/auth";
import { UFS, PLANS, normalizePlan, parseCycle, planTotalCents, allowsExtraOabs, brl, cycleSuffix } from "@/lib/plans";
import { ACEITE_VERSAO, filtrarUtm, telefoneOk } from "@/lib/cadastro";
import { conferirOabsDoCadastro, limiteOabsDoPlano, type OabNormalizada } from "@/lib/cadastro-etapas";
import { etapaDoEscritorio, marcarConcluido, type OfficeCadastro } from "@/lib/cadastro-etapas-servidor";
import { validarCidadeIbge } from "@/lib/ibge";
import { META_DIAS_PADRAO, META_DIAS_PADRAO_ANTIGO } from "@/lib/meta-interna";
import { enviarBoasVindasUmaVez, lerEmailVerificado, origemDosLinks } from "@/lib/conta-avisos";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;

/** Uma trava por escritório: evita concluir duas vezes em pedidos simultâneos. Trava esquecida expira sozinha. */
const LOCK_STALE_MS = 6 * 60_000;

const texto = (msg: string) => ({ required_error: msg, invalid_type_error: msg });

const schema = z.object({
  // Quem está criando a conta (não precisa ser o titular da OAB).
  fullName: z.string(texto("Informe seu nome.")).trim().min(2, "Informe seu nome.").max(120, "O nome pode ter até 120 caracteres."),
  phone: z.string(texto("Informe o celular com DDD.")).max(30).refine(telefoneOk, "Informe o celular com DDD, ex.: (11) 91234-5678."),
  roleType: z.enum(["advogado", "escritorio", "nao_advogado"], { errorMap: () => ({ message: "Conte se você é advogado(a)." }) }),
  officeName: z.string(texto("Informe o nome do escritório."))
    .trim().min(2, "Informe o nome do escritório (pelo menos 2 letras).").max(120, "O nome do escritório pode ter até 120 caracteres."),
  uf: z.enum(UFS, { errorMap: () => ({ message: "Escolha a UF do escritório." }) }),
  city: z.string(texto("Informe a cidade.")).trim().min(2, "Informe a cidade (pelo menos 2 letras).").max(80, "A cidade pode ter até 80 caracteres."),
  oabs: z.array(z.object({ uf: z.string().max(2), numero: z.string().max(16) }), texto("Informe a OAB."))
    .min(1, "Informe pelo menos 1 OAB.").max(100, "OABs demais."),
  marketing: z.boolean().optional().default(false),
  // Aceite dos termos: marcado aqui ou em /comecar neste navegador (data enviada pelo formulário).
  acceptTerms: z.boolean().optional().default(false),
  aceiteEm: z.string().datetime().optional(),
  utm: z.record(z.string().max(200)).optional(),
  // A pessoa concordou em começar a assinatura hoje (alguma OAB já teve o teste em outra conta): cobrança na hora.
  cobrarAgora: z.boolean().optional().default(false),
});

type Campo = "pessoa" | "office" | "oab" | "termos";
const FIELD_OF: Record<string, Campo> = {
  fullName: "pessoa", phone: "pessoa", roleType: "pessoa",
  officeName: "office", city: "office", uf: "office",
  oabs: "oab", acceptTerms: "termos",
};

type Admin = ReturnType<typeof createAdminClient>;
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status });

/** Trava em trial_registry (chave primária = exclusão mútua, sem depender de migração nova). */
async function acquireLock(sb: Admin, key: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    const { error } = await sb.from("trial_registry").insert({ key });
    if (!error) return true;
    if (error.code !== "23505") return false;
    const { data } = await sb.from("trial_registry").select("created_at").eq("key", key).maybeSingle();
    if (!data || Date.now() - new Date(data.created_at as string).getTime() < LOCK_STALE_MS) return false;
    await sb.from("trial_registry").delete().eq("key", key).eq("created_at", data.created_at);
  }
  return false;
}

/** Data ISO válida e não futura (aceite gravado na criação da conta). */
const dataAceite = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t <= Date.now() + 60_000 ? new Date(t).toISOString() : null;
};

/** validarOab com no máximo `n` consultas ao mesmo tempo (as consultas ao CNA são pagas e lentas). */
async function validarTodas(oabs: OabNormalizada[], n = 4): Promise<OabCheck[]> {
  const out: OabCheck[] = new Array(oabs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, oabs.length) }, async () => {
    while (i < oabs.length) {
      const k = i++;
      out[k] = await validarOab(oabs[k].uf, oabs[k].numero);
    }
  }));
  return out;
}

/** Aviso quando alguma OAB já teve o teste em outra conta: usar outra OAB ou assinar hoje (com o valor e o cartão). */
async function avisoOabTestada(sb: Admin, office: { id: string; plan: string; extra_oabs: number | null }, usadas: { uf: string; digitos: string }[]) {
  const { data } = await sb.from("subscriptions").select("plan, extra_oabs, billing_cycle, card_last4")
    .eq("office_id", office.id).eq("status", "trialing").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const s = data as { plan: string; extra_oabs: number | null; billing_cycle: string | null; card_last4: string | null } | null;
  const plano = normalizePlan(s?.plan ?? office.plan);
  const ciclo = parseCycle(s?.billing_cycle);
  const valor = `${brl(planTotalCents(plano, allowsExtraOabs(plano) ? (s?.extra_oabs ?? office.extra_oabs ?? 0) : 0, ciclo))}${cycleSuffix(ciclo)}`;
  const nomes = usadas.map((o) => `OAB/${o.uf} ${o.digitos}`).join(", ");
  const intro = usadas.length > 1
    ? `As OABs ${nomes} já tiveram o teste grátis de 7 dias em outra conta do Advogando.`
    : `A ${nomes} já teve o teste grátis de 7 dias em outra conta do Advogando.`;
  const cartao = s?.card_last4 ? `no cartão final ${s.card_last4}` : "no cartão cadastrado";
  return `${intro} Cada OAB tem um teste só. Use outra OAB ou comece a assinatura hoje: o teste deste escritório termina e `
    + `${ciclo === "annual" ? "a anuidade" : "a mensalidade"} do plano ${PLANS[plano].name} (${valor}) é cobrada agora ${cartao}.`;
}

/**
 * Cadastro em etapas, etapa 3 (Escritório) — a última. Só depois do cartão (ou de cortesia/assinatura ativa).
 * Grava os dados reais do escritório (nome, cidade conferida no IBGE), as OABs conferidas (até o limite do plano),
 * o perfil (nome, celular, se é advogado(a), novidades, aceite dos termos), o registro em signup_leads (origem da
 * visita e indicação), marca o cadastro como concluído (com selo do servidor) e começa a busca no DJEN.
 * OAB que já teve o teste grátis em outra conta: a pessoa usa outra OAB ou concorda em começar a assinatura hoje
 * (o teste deste escritório termina e a cobrança é feita na hora no cartão cadastrado).
 */
export async function POST(req: Request) {
  if (!(await sameOrigin())) return fail("Origem inválida. Recarregue a página e tente de novo.", 403);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return fail("Sua sessão expirou. Entre novamente.", 401);
  if (await isUserBlocked(user.id)) return fail("Acesso bloqueado. Fale com o suporte.", 403, { blocked: true });
  if (!user.email_confirmed_at) return fail("Confirme seu e-mail pelo link que enviamos para continuar.", 403);

  // Conta também as tentativas com OAB recusada (422), que podem gerar consultas pagas.
  if (!(await rateLimit("onboarding", 15, 3600)) || !(await rateLimitKey("onboarding-user", user.id, 12, 3600, { failClosed: true }))) {
    return fail("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429);
  }

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    const issue = p.error.issues[0];
    const campo = String(issue?.path[0] ?? "");
    return fail(issue?.message ?? "Confira os dados e tente de novo.", 400, {
      field: FIELD_OF[campo] ?? "office", ...(campo === "oabs" && typeof issue?.path[1] === "number" ? { indice: issue.path[1] } : {}),
    });
  }
  const d = p.data;
  // Aceite: só o deste navegador (marcado agora ou em /comecar). Dados gravados na conta no signUp (user_metadata)
  // não valem: quem cria a conta com o e-mail de outra pessoa poderia preenchê-los.
  const aceiteEm = d.acceptTerms ? dataAceite(d.aceiteEm) ?? new Date().toISOString() : null;
  if (!aceiteEm) return fail("Para continuar, aceite os termos de uso e a política de privacidade.", 400, { field: "termos" });

  const vinculo = await vinculoAtual(supabase, user.id);
  if (!vinculo) return fail("Escolha o plano antes de continuar.", 409, { code: "etapa" });
  if (vinculo.role !== "owner") return fail("Só o titular do escritório conclui o cadastro.", 403);
  const officeId = (vinculo.offices as OfficeCadastro).id;
  const sb = createAdminClient();

  const lockKey = `lock:onboarding-fim:${officeId}`;
  if (!(await acquireLock(sb, lockKey))) return fail("Já estamos concluindo o cadastro. Aguarde alguns segundos e recarregue a página.", 409);

  let reservadas: { uf: string; numero: string }[] = [];
  let inseridas: string[] = [];
  try {
    // Estado de agora (fora da trava, outro pedido pode ter concluído ou mudado o plano).
    const { data: offRow, error: offErr } = await sb.from("offices")
      .select("id, status, trial_ends_at, plan, extra_oabs, onboarding, created_at").eq("id", officeId).maybeSingle();
    if (offErr || !offRow) return fail("Não foi possível conferir o escritório agora. Tente de novo.", 500);
    const office = offRow as OfficeCadastro & { plan: string; extra_oabs: number | null };
    const etapa = await etapaDoEscritorio(office, vinculo.role, sb);
    if (etapa === "concluido") return NextResponse.json({ ok: true, jaConcluido: true });
    if (etapa !== "escritorio") return fail("Cadastre o cartão antes de informar o escritório.", 409, { code: "etapa" });

    // OABs: até o limite do plano (com as adicionais escolhidas), sem repetição.
    const conf = conferirOabsDoCadastro(d.oabs, office.plan, office.extra_oabs ?? 0);
    if (!conf.ok) return fail(conf.erro, 400, { field: "oab", ...(conf.indice !== undefined ? { indice: conf.indice } : {}) });
    // As que o escritório já tem (pedido anterior que parou no meio, ou incluídas direto pela API do banco depois do
    // cartão) contam no limite do plano e passam pela regra do teste por OAB junto com as informadas agora.
    const { data: existentesRows, error: exErr } = await sb.from("oabs").select("uf, number").eq("office_id", office.id);
    if (exErr) return fail("Não foi possível conferir as OABs agora. Tente de novo.", 500);
    const existentes = ((existentesRows ?? []) as { uf: string; number: string }[])
      .map((x) => ({ uf: String(x.uf).toUpperCase(), digitos: String(x.number).replace(/\D/g, "").replace(/^0+/, "") }))
      .filter((x) => !!x.digitos);
    const ja = new Set(existentes.map((x) => `${x.uf}:${x.digitos}`));
    const limite = limiteOabsDoPlano(office.plan, office.extra_oabs ?? 0);
    const total = new Set([...ja, ...conf.oabs.map((o) => `${o.uf}:${o.digitos}`)]).size;
    if (total > limite) {
      return fail(`O escritório já tem ${ja.size} ${ja.size === 1 ? "OAB cadastrada" : "OABs cadastradas"} e o plano monitora até ${limite}. Informe no máximo ${Math.max(0, limite - ja.size)} nova(s) ou fale com o suporte.`, 400, { field: "oab" });
    }

    // Cidade: na lista oficial do IBGE da UF (IBGE fora do ar: aceita a digitada, marcada como não confirmada).
    const cidade = await validarCidadeIbge(d.uf, d.city);
    if (!cidade.ok) return fail(cidade.erro, 400, { field: "office" });

    // Cada OAB conferida (formato, CNA quando configurado, DJEN). Não precisa estar no nome de quem cadastra.
    const checks = await validarTodas(conf.oabs);
    const ruim = checks.findIndex((c) => !c.ok);
    if (ruim >= 0) {
      const o = conf.oabs[ruim];
      return fail(`OAB/${o.uf} ${o.digitos}: ${checks[ruim].message}`, 422, { field: "oab", indice: d.oabs.findIndex((x) => String(x.uf).toUpperCase() === o.uf && String(x.numero).replace(/\D/g, "").replace(/^0+/, "") === o.digitos) });
    }
    const oabs = conf.oabs.map((o, i) => ({ ...o, uf: checks[i].uf ?? o.uf, check: checks[i] }));

    // Teste grátis por OAB: cada inscrição tem um teste só. Só importa com o teste correndo (com cartão).
    const emTeste = officeEmTeste(office) && !!office.trial_ends_at;
    let cobrou = false;
    // Todas as OABs com que o escritório fica (as informadas agora e as que ele já tinha).
    const todas = [
      ...oabs.map((o) => ({ uf: o.uf, digitos: o.digitos })),
      ...existentes.filter((x) => !oabs.some((o) => o.uf === x.uf && o.digitos === x.digitos)),
    ];
    if (emTeste) {
      const usadas: { uf: string; digitos: string }[] = [];
      for (const o of todas) if (await oabTesteUsadoEmOutro(sb, o.uf, o.digitos, office.id)) usadas.push(o);
      if (usadas.length) {
        if (!d.cobrarAgora) {
          return fail(await avisoOabTestada(sb, office, usadas), 409, {
            field: "oab", code: OAB_TESTE_USADO, usadas: usadas.map((o) => ({ uf: o.uf, numero: o.digitos })),
          });
        }
        // Concordou: termina o teste e cobra agora no cartão do teste. Recusa/3DS/falha: nada muda e nada é cobrado.
        const r = await encerrarTesteECobrarAgora(sb, office.id);
        if (!r.ok) {
          // O banco pediu a confirmação extra (3DS) ou recusou: aqui, no servidor, não dá para fazer o 3DS. A tela
          // abre o formulário do cartão (assinar agora: POST /api/checkout sem teste, com o 3DS na própria tela, que
          // substitui o teste quando o pagamento confirma). Depois, a pessoa conclui o cadastro.
          if (r.motivo === "action" || r.motivo === "declined") {
            return fail(r.motivo === "action"
              ? "O banco pediu uma confirmação extra do cartão. Nada foi cobrado e o cadastro não foi concluído. Assine abaixo: o banco confirma o cartão nesta tela e, em seguida, você conclui o cadastro."
              : "O cartão foi recusado. Nada foi cobrado e o cadastro não foi concluído. Assine abaixo com outro cartão (ou com o mesmo, se o banco liberar) e, em seguida, conclua o cadastro.",
              402, { field: "oab", code: "cobrar_no_navegador" });
          }
          return fail(r.error.replace("a OAB não foi incluída", "o cadastro não foi concluído"), 402, { field: "oab" });
        }
        cobrou = true;
        await logActivity(office.id, user.id, "cadastro.teste_encerrado_oab", "office", office.id, { modo: r.modo, oabs: usadas.map((o) => `${o.uf}:${o.digitos}`) }).catch(() => null);
      } else {
        // Registra o teste de cada OAB neste escritório (corrida com outra conta: nada é gravado).
        for (const o of todas) {
          const res = await reservarTesteOab(sb, o.uf, o.digitos, office.id);
          if (res.r === "outro") return fail(OAB_CORRIDA_MSG, 409, { field: "oab" });
          if (res.inserida) reservadas.push({ uf: o.uf, numero: o.digitos });
        }
      }
    }

    // OABs do escritório (sem repetir as que já existam, se um pedido anterior parou no meio).
    const novas = oabs.filter((o) => !ja.has(`${o.uf}:${o.digitos}`)).map((o) => ({
      office_id: office.id, uf: o.uf, number: o.numero,
      holder_name: o.check.holderName, verified: o.check.verified, verified_source: o.check.source,
    }));
    if (novas.length) {
      const { data: ins, error: insErr } = await sb.from("oabs").insert(novas).select("id");
      if (insErr) throw new Error(`oabs: ${insErr.message}`);
      inseridas = ((ins ?? []) as { id: string }[]).map((r) => r.id);
    }

    const plan = normalizePlan(office.plan);
    const fullName = d.fullName.replace(/\s+/g, " ").trim();
    const officeName = d.officeName.replace(/\s+/g, " ").trim();
    const { error: upErr } = await sb.from("offices").update({ name: officeName, city: `${cidade.cidade}/${cidade.uf}` }).eq("id", office.id);
    if (upErr) throw new Error(`office: ${upErr.message}`);
    // Rascunho criado antes do padrão novo da meta interna (nasceu com o default antigo da coluna, sem escolha de
    // ninguém): todo escritório novo conclui o cadastro com o padrão atual. Só troca o valor antigo de fábrica; sem a
    // coluna (migração pendente) ou com falha, segue sem travar o cadastro.
    await sb.from("offices").update({ meta_dias: META_DIAS_PADRAO }).eq("id", office.id).eq("meta_dias", META_DIAS_PADRAO_ANTIGO).then(() => null, () => null);
    const steps = ((office.onboarding ?? {}) as { steps?: Record<string, boolean> }).steps ?? {};
    await marcarConcluido(office.id, { steps: { ...steps, oab: true }, cidade_confirmada: cidade.confirmada }, sb);

    // A partir daqui o cadastro está concluído: falhas abaixo não desfazem nada.
    reservadas = [];
    inseridas = [];

    const phone = d.phone.replace(/\D/g, "");
    // Perfil: dados informados agora. O aceite (data e versão) só é gravado se a migração 20261213000100_1 rodou.
    const perfil = { full_name: fullName, phone, role_type: d.roleType, marketing_opt_in: d.marketing };
    const { error: perfilErr } = await sb.from("profiles").update({ ...perfil, accepted_terms_at: aceiteEm, terms_version: ACEITE_VERSAO }).eq("id", user.id);
    if (perfilErr) await sb.from("profiles").update(perfil).eq("id", user.id);

    // Registro do cadastro (já consumido): origem da visita para o painel admin e para o programa de indicação.
    const email = user.email.trim().toLowerCase();
    const utm = filtrarUtm(d.utm ?? {});
    const primeira = oabs[0];
    const { data: lead } = await sb.from("signup_leads").insert({
      name: fullName, email, phone, role_type: d.roleType,
      plan, extra_oabs: office.extra_oabs ?? 0, oab_uf: primeira.uf, oab_number: primeira.numero, oab_verified: primeira.check.verified,
      oab_holder_name: primeira.check.holderName, office_name: officeName, accepted_terms_at: aceiteEm, marketing_opt_in: d.marketing,
      utm, ip_hash: sha256(await clientIp()).slice(0, 32), step: 3, consumed_at: new Date().toISOString(),
    }).select("id").maybeSingle().then((r) => r, () => ({ data: null }));

    // "office.created": mesmo registro do cadastro antigo (painel admin, indicação e regra de cadastro concluído: é
    // ele que mantém o cadastro concluído se o selo deixar de valer, ex.: troca do segredo). Tenta de novo uma vez.
    const registro = {
      office_id: office.id, user_id: user.id, action: "office.created", entity: "office", entity_id: office.id,
      meta: {
        trialEligible: emTeste && !cobrou, oabs: oabs.length, oabsVerificadas: oabs.filter((o) => o.check.verified).length,
        cidadeConfirmada: cidade.confirmada, leadId: lead?.id ?? null, termos: ACEITE_VERSAO, ...(cobrou ? { oabTesteUsado: true } : {}),
      },
    };
    for (let i = 0; i < 2; i++) {
      const { error: logErr } = await sb.from("activity_log").insert(registro);
      if (!logErr) break;
      console.error("onboarding: registro office.created", logErr.message);
    }

    // Boas-vindas (uma vez por conta), depois da resposta. Sem e-mail verificado, leva também o link de verificação.
    const origem = await origemDosLinks();
    after(async () => {
      try {
        const verificado = await lerEmailVerificado(user.id);
        await enviarBoasVindasUmaVez({ userId: user.id, email, nome: fullName, verificar: verificado === null, origem });
      } catch (e) {
        console.error("onboarding: boas-vindas", (e as Error)?.message);
      }
    });

    // Busca inicial no DJEN (últimos 30 dias das OABs + resumos por IA), depois da resposta.
    const { data: agora } = await sb.from("offices").select("status, trial_ends_at").eq("id", office.id).maybeSingle();
    if (agora && officeHasAccess(agora as { status: string; trial_ends_at: string | null })) {
      const { data: ativas } = await sb.from("oabs").select("id").eq("office_id", office.id).eq("active", true).limit(10);
      after(async () => {
        const { syncDjen, processAiQueue } = await import("@/lib/sync");
        for (const o of (ativas ?? []) as { id: string }[]) await syncDjen("onboarding", { oabId: o.id }).catch(() => {});
        await processAiQueue(30).catch(() => {});
      });
    } else if (agora && agora.status === "trialing" && !agora.trial_ends_at) {
      after(async () => {
        const { buscaInicialAposCadastro } = await import("@/lib/djen-inicial");
        await buscaInicialAposCadastro(office.id);
      });
    }

    return NextResponse.json({
      ok: true, plan, planName: PLANS[plan].name, trial: emTeste && !cobrou, cobrado: cobrou,
      oabsVerificadas: oabs.filter((o) => o.check.verified).length, cidadeConfirmada: cidade.confirmada,
    });
  } catch (e) {
    console.error("onboarding: concluir", (e as Error).message);
    return fail("Não foi possível concluir o cadastro. Tente de novo.", 500);
  } finally {
    // Desfaz o que ficou pela metade (OABs inseridas e testes de OAB registrados por este pedido).
    if (inseridas.length) await sb.from("oabs").delete().in("id", inseridas).then(() => {}, () => {});
    for (const o of reservadas) await liberarTesteOab(sb, o.uf, o.numero, officeId).catch(() => {});
    await sb.from("trial_registry").delete().eq("key", lockKey).then(() => {}, () => {});
  }
}
