"use server";
/**
 * "Explicar ao cliente" (feature 5.1).
 *  1. gerarExplicacao: a IA sugere um texto simples (ou, sem IA, um modelo para completar). Nada é gravado.
 *  2. aprovarExplicacao: a pessoa revisou e aprova o texto final → registro em client_explanations
 *     (quem aprovou, quando, texto final, o que a IA sugeriu).
 *  3. registrarEnvio: marca por onde saiu (WhatsApp, e-mail ou copiado). O envio em si é feito pela pessoa
 *     (o WhatsApp/e-mail abre com o texto pronto); nada sai do Advogando sozinho.
 * Permissão: cliente.whatsapp (a mesma do "Avisar o cliente"); publicação exige também pub.ver.
 * Consentimento: canais bloqueados pelo titular e "não contatar" não aparecem (canalLiberado).
 * Sem a migração 20261215000400_1 tudo funciona, mas o histórico não é gravado (a tela avisa).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { requireOffice, logActivity, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { rateLimitKey } from "@/lib/security";
import { sugerirExplicacao, type MaterialExplicacao } from "@/lib/ai-explicar-cliente";
import {
  modeloExplicacao, montarExplicacao, telefoneWhatsApp, textoAprovavel,
  type CanalEnvio, type ContatoExplicacao,
} from "@/lib/explicar-cliente";
import { readAiSettings } from "@/app/app/(shell)/escritorio/lib";
import { canalLiberado } from "@/app/app/(shell)/clientes/regras";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const uuid = z.string().uuid();
const BLOQUEADO = "Seu escritório está em modo leitura. Assine um plano para continuar.";
type DbErr = { code?: string; message?: string } | null | undefined;
const faltaNoBanco = (e: DbErr) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204" || /does not exist|could not find/i.test(e.message ?? ""));

export type AlvoExplicacao = { publicationId?: string | null; processId?: string | null };

export type Rascunho = {
  ok: true;
  /** Texto completo para editar (saudação + corpo + fecho). */
  texto: string;
  origem: "ia" | "modelo";
  /** Por que veio o modelo (IA desligada, sem orçamento, falhou) — para a tela. */
  aviso: string | null;
  contato: ContatoExplicacao;
};

export type Aprovada = {
  ok: true;
  id: string | null;
  /** false = histórico indisponível (migração pendente); o texto pode ser enviado mesmo assim. */
  registrado: boolean;
  aprovadoEm: string;
  contato: ContatoExplicacao;
};

type ClienteRow = { id: string; name: string; phone: string | null; email: string | null; preferred_channel?: string | null; canais_bloqueados?: unknown };

type Dados = {
  publicationId: string | null;
  processId: string | null;
  clientId: string | null;
  cliente: ClienteRow | null;
  numero: string | null;
  material: MaterialExplicacao;
  modelo: { oQue: string | null; data: string | null; temPrazo: boolean };
};

const nomesDe = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? String((x as { nome?: unknown }).nome ?? "") : "")).filter(Boolean);

async function lerCliente(ctx: Ctx, clientId: string): Promise<ClienteRow | null> {
  const base = () => ctx.supabase.from("clients").select("id, name, phone, email, preferred_channel").eq("id", clientId).eq("office_id", ctx.office.id).maybeSingle();
  // canais_bloqueados é de 20261210000600_1; sem a coluna, só o canal preferido
  const r = await ctx.supabase.from("clients").select("id, name, phone, email, preferred_channel, canais_bloqueados").eq("id", clientId).eq("office_id", ctx.office.id).maybeSingle();
  if (!r.error) return (r.data as ClienteRow | null) ?? null;
  const r2 = await base();
  return (r2.data as ClienteRow | null) ?? null;
}

/** Contato que a tela pode oferecer, já respeitando o consentimento (canais bloqueados e "não contatar"). */
function contatoDe(clientId: string | null, cliente: ClienteRow | null, verCliente: boolean): ContatoExplicacao {
  const vazio: ContatoExplicacao = {
    temCliente: !!clientId, verCliente, clienteId: verCliente ? clientId : null, clienteNome: null,
    whatsapp: null, email: null, naoContatar: false, whatsappBloqueado: false, emailBloqueado: false,
  };
  if (!clientId || !verCliente || !cliente) return vazio;
  const naoContatar = cliente.preferred_channel === "nenhum";
  const zapOk = canalLiberado("whatsapp", cliente);
  const mailOk = canalLiberado("email", cliente);
  const email = typeof cliente.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cliente.email.trim()) ? cliente.email.trim() : null;
  return {
    ...vazio, clienteNome: cliente.name,
    whatsapp: zapOk ? telefoneWhatsApp(cliente.phone) : null,
    email: mailOk ? email : null,
    naoContatar,
    whatsappBloqueado: !naoContatar && !zapOk,
    emailBloqueado: !naoContatar && !mailOk,
  };
}

/** Carrega o que a explicação precisa: alvo do escritório, cliente (pelo processo) e o material para a IA. */
async function carregar(ctx: Ctx, alvo: AlvoExplicacao, opts: { material: boolean; verPubs: boolean }): Promise<{ ok: true; dados: Dados } | Fail> {
  const pubId = alvo.publicationId && uuid.safeParse(alvo.publicationId).success ? alvo.publicationId : null;
  let procId = !pubId && alvo.processId && uuid.safeParse(alvo.processId).success ? alvo.processId : null;
  if (!pubId && !procId) return fail("Não encontramos o que explicar.");

  const contexto: string[] = [];
  const terceiros: string[] = [];
  let texto = "";
  let numero: string | null = null;
  let oQue: string | null = null;
  let data: string | null = null;
  let temPrazo = false;

  if (pubId) {
    if (!opts.verPubs) return fail("Sua função não permite ver publicações. Fale com um(a) sócio(a).");
    const { data: p, error } = await ctx.supabase.from("publications")
      .select("id, process_id, numero_processo_mask, tribunal, tipo_comunicacao, tipo_documento, data_disponibilizacao, ai_title, ai_summary, ai_ato, texto, destinatarios, ai_json")
      .eq("id", pubId).eq("office_id", ctx.office.id).maybeSingle();
    if (error || !p) return fail("Publicação não encontrada.");
    procId = (p.process_id as string | null) ?? null;
    numero = (p.numero_processo_mask as string | null) ?? null;
    data = typeof p.data_disponibilizacao === "string" ? p.data_disponibilizacao : null;
    oQue = (p.ai_title as string | null) ?? (p.ai_ato as string | null) ?? (p.tipo_comunicacao as string | null) ?? null;
    if (opts.material) {
      contexto.push(`Tipo: ${[p.tipo_comunicacao, p.tipo_documento].filter(Boolean).join(" · ") || "Comunicação"}`);
      if (p.tribunal) contexto.push(`Tribunal: ${p.tribunal}`);
      if (data) contexto.push(`Data: ${data.slice(0, 10).split("-").reverse().join("/")}`);
      if (p.ai_summary) contexto.push(`Resumo interno: ${String(p.ai_summary).slice(0, 600)}`);
      texto = String(p.texto ?? "");
      terceiros.push(...nomesDe(p.destinatarios), ...nomesDe((p.ai_json as { partes?: unknown } | null)?.partes));
      const { data: dls } = await ctx.supabase.from("deadlines").select("id").eq("office_id", ctx.office.id).eq("publication_id", pubId)
        .in("status", ["sugerido", "confirmado"]).limit(1);
      temPrazo = !!dls?.length;
    }
  }

  let clientId: string | null = null;
  if (procId) {
    const { data: pr } = await ctx.supabase.from("processes").select("id, numero_mask, client_id, tribunal, classe").eq("id", procId).eq("office_id", ctx.office.id).maybeSingle();
    if (!pr) {
      if (!pubId) return fail("Processo não encontrado.");
      procId = null;
    } else {
      clientId = (pr.client_id as string | null) ?? null;
      numero = numero ?? (pr.numero_mask as string | null) ?? null;
      if (opts.material) {
        const { data: partes } = await ctx.supabase.from("process_parties").select("nome, client_id").eq("office_id", ctx.office.id).eq("process_id", procId).limit(200);
        for (const x of (partes ?? []) as { nome: string; client_id: string | null }[]) if (!x.client_id || x.client_id !== clientId) terceiros.push(x.nome);
        if (!pubId) {
          // Processo: os últimos acontecimentos (resumos das publicações e andamentos do DataJud)
          if (pr.classe) contexto.push(`Classe: ${pr.classe}`);
          if (pr.tribunal) contexto.push(`Tribunal: ${pr.tribunal}`);
          const [pubs, movs, dls] = await Promise.all([
            opts.verPubs
              ? ctx.supabase.from("publications").select("ai_title, ai_summary, tipo_comunicacao, data_disponibilizacao, destinatarios")
                .eq("office_id", ctx.office.id).eq("process_id", procId).order("data_disponibilizacao", { ascending: false }).limit(3)
              : Promise.resolve({ data: [] as never[], error: null }),
            ctx.supabase.from("process_movements").select("nome, data_hora").eq("office_id", ctx.office.id).eq("process_id", procId)
              .order("data_hora", { ascending: false }).limit(5),
            ctx.supabase.from("deadlines").select("id").eq("office_id", ctx.office.id).eq("process_id", procId).in("status", ["sugerido", "confirmado"]).limit(1),
          ]);
          const linhas: string[] = [];
          for (const x of (pubs.error ? [] : pubs.data ?? []) as { ai_title: string | null; ai_summary: string | null; tipo_comunicacao: string | null; data_disponibilizacao: string; destinatarios: unknown }[]) {
            const d = String(x.data_disponibilizacao ?? "").slice(0, 10).split("-").reverse().join("/");
            linhas.push(`Publicação de ${d}: ${x.ai_title ?? x.tipo_comunicacao ?? "Comunicação"}. ${x.ai_summary ?? ""}`.trim());
            terceiros.push(...nomesDe(x.destinatarios));
            if (!oQue) { oQue = x.ai_title ?? x.tipo_comunicacao ?? null; data = x.data_disponibilizacao ?? null; }
          }
          for (const m of (movs.error ? [] : movs.data ?? []) as { nome: string; data_hora: string }[]) {
            linhas.push(`Andamento de ${String(m.data_hora ?? "").slice(0, 10).split("-").reverse().join("/")}: ${m.nome}`);
            if (!oQue) { oQue = m.nome; data = m.data_hora ?? null; }
          }
          texto = linhas.join("\n");
          temPrazo = !!dls.data?.length;
        }
      }
    }
  }

  const verCliente = await can(ctx, "cliente.ver");
  const cliente = clientId && verCliente ? await lerCliente(ctx, clientId) : null;
  return {
    ok: true,
    dados: {
      publicationId: pubId, processId: procId, clientId, cliente, numero,
      material: { contexto, texto, terceiros, cliente: cliente?.name ?? null },
      modelo: { oQue, data, temPrazo },
    },
  };
}

async function contexto() {
  const ctx = await requireOffice();
  const [whats, verPubs, verCliente] = await Promise.all([can(ctx, "cliente.whatsapp"), can(ctx, "pub.ver"), can(ctx, "cliente.ver")]);
  return { ctx, whats, verPubs, verCliente, bloqueado: !officeHasAccess(ctx.office) };
}

/** Rascunho da explicação: IA quando possível; senão, modelo para completar. Não grava nada. */
export async function gerarExplicacao(alvo: AlvoExplicacao): Promise<Rascunho | Fail> {
  try {
    const { ctx, whats, verPubs, verCliente, bloqueado } = await contexto();
    if (!whats) return fail("Sua função não permite avisar o cliente. Fale com um(a) sócio(a).");
    if (bloqueado) return fail(ctx.preview ? PREVIEW_BLOCKED_MSG : BLOQUEADO);
    const r = await carregar(ctx, alvo, { material: true, verPubs });
    if (!r.ok) return r;
    const d = r.dados;
    const contato = contatoDe(d.clientId, d.cliente, verCliente);
    const nome = verCliente ? d.cliente?.name ?? null : null;
    const modelo = () => montarExplicacao(modeloExplicacao({ numero: d.numero, oQue: d.modelo.oQue, data: d.modelo.data, temPrazo: d.modelo.temPrazo }), nome);

    if (!readAiSettings(ctx.office).resumo_publicacao) {
      return { ok: true, texto: modelo(), origem: "modelo", aviso: "A IA está desligada no escritório. Começamos com um modelo para você completar.", contato };
    }
    if (!d.material.texto.trim() && !d.material.contexto.length) {
      return { ok: true, texto: modelo(), origem: "modelo", aviso: "Ainda não há publicações ou andamentos para a IA ler. Começamos com um modelo.", contato };
    }
    if (!(await rateLimitKey("explicar-cliente", ctx.office.id, 60, 3600))) {
      return { ok: true, texto: modelo(), origem: "modelo", aviso: "Muitas explicações com IA nesta hora. Começamos com um modelo para você completar.", contato };
    }
    try {
      const corpo = await sugerirExplicacao({ material: d.material, officeId: ctx.office.id, userId: ctx.user.id });
      return { ok: true, texto: montarExplicacao(corpo, nome), origem: "ia", aviso: null, contato };
    } catch (e) {
      // Só a mensagem do erro (nunca o texto da publicação nem a resposta da IA)
      const msg = (e as Error)?.message ?? "";
      console.error("explicar-cliente.ia", msg.slice(0, 120));
      const aviso = /orçamento/i.test(msg)
        ? "O limite mensal de IA foi atingido. Começamos com um modelo para você completar."
        : "A IA não respondeu agora. Começamos com um modelo para você completar.";
      return { ok: true, texto: modelo(), origem: "modelo", aviso, contato };
    }
  } catch (e) {
    console.error("explicar-cliente.gerar", (e as Error)?.message?.slice(0, 120));
    return fail("Não foi possível preparar o texto agora. Tente de novo.");
  }
}

const AprovarSchema = z.object({
  publicationId: z.string().uuid().nullish(),
  processId: z.string().uuid().nullish(),
  texto: z.string().max(5000),
  sugerido: z.string().max(5000).nullish(),
  origem: z.enum(["ia", "modelo"]),
});

/** A pessoa revisou e aprovou: grava quem, quando e o texto final. */
export async function aprovarExplicacao(input: z.infer<typeof AprovarSchema>): Promise<Aprovada | Fail> {
  const parsed = AprovarSchema.safeParse(input);
  if (!parsed.success) return fail("Dados inválidos. Feche e tente de novo.");
  const v = textoAprovavel(parsed.data.texto);
  if (!v.ok) return fail(v.erro);
  try {
    const { ctx, whats, verPubs, verCliente, bloqueado } = await contexto();
    if (!whats) return fail("Sua função não permite avisar o cliente. Fale com um(a) sócio(a).");
    if (bloqueado) return fail(ctx.preview ? PREVIEW_BLOCKED_MSG : BLOQUEADO);
    const r = await carregar(ctx, { publicationId: parsed.data.publicationId, processId: parsed.data.processId }, { material: false, verPubs });
    if (!r.ok) return r;
    const d = r.dados;
    const sugerido = parsed.data.sugerido?.replace(/\r/g, "").trim().slice(0, 4000) || null;
    const editado = !sugerido || sugerido.replace(/\s+/g, " ") !== v.texto.replace(/\s+/g, " ");
    const agora = new Date().toISOString();
    const { data, error } = await ctx.supabase.from("client_explanations").insert({
      office_id: ctx.office.id, client_id: d.clientId, process_id: d.processId, publication_id: d.publicationId,
      origem: parsed.data.origem, texto_sugerido: sugerido, texto_final: v.texto, editado, approved_by: ctx.user.id, approved_at: agora,
    }).select("id, approved_at").maybeSingle();
    if (error && !faltaNoBanco(error)) {
      console.error("explicar-cliente.aprovar", error.code, error.message?.slice(0, 120));
      return fail("Não foi possível registrar a aprovação. Tente de novo.");
    }
    const id = (data?.id as string | undefined) ?? null;
    // Trilha de auditoria sem o texto (o texto fica só no histórico, com RLS)
    await logActivity(ctx.office.id, ctx.user.id, "client.explanation_approved", "client_explanation", id ?? undefined,
      { process_id: d.processId, publication_id: d.publicationId, client_id: d.clientId, origem: parsed.data.origem, editado, registrado: !!id }).catch(() => null);
    if (d.processId) revalidatePath(`/app/processos/${d.processId}`);
    if (d.clientId) revalidatePath(`/app/clientes/${d.clientId}`);
    return { ok: true, id, registrado: !!id, aprovadoEm: (data?.approved_at as string | undefined) ?? agora, contato: contatoDe(d.clientId, d.cliente, verCliente) };
  } catch (e) {
    console.error("explicar-cliente.aprovar", (e as Error)?.message?.slice(0, 120));
    return fail("Não foi possível registrar a aprovação. Tente de novo.");
  }
}

const COLUNA: Record<CanalEnvio, string> = { whatsapp: "enviado_whatsapp_em", email: "enviado_email_em", copiado: "copiado_em" };

/** Marca por onde o texto aprovado saiu. Só a primeira vez de cada canal conta. */
export async function registrarEnvio(id: string, canal: CanalEnvio): Promise<{ ok: true } | Fail> {
  if (!uuid.safeParse(id).success || !(canal in COLUNA)) return fail("Dados inválidos.");
  try {
    const ctx = await requireOffice();
    if (!(await can(ctx, "cliente.whatsapp"))) return fail("Sua função não permite avisar o cliente.");
    if (!officeHasAccess(ctx.office)) return { ok: true };
    const col = COLUNA[canal];
    const { data, error } = await ctx.supabase.from("client_explanations").update({ [col]: new Date().toISOString() })
      .eq("id", id).eq("office_id", ctx.office.id).is(col, null).select("process_id, client_id").maybeSingle();
    if (error && !faltaNoBanco(error)) return fail("Não foi possível registrar o envio.");
    if (data?.process_id) revalidatePath(`/app/processos/${data.process_id}`);
    if (data?.client_id) revalidatePath(`/app/clientes/${data.client_id}`);
    return { ok: true };
  } catch {
    return fail("Não foi possível registrar o envio.");
  }
}
