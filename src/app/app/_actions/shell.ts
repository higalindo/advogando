"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { requireOffice, logActivity } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { onlyDigits, normalizeBusca } from "@/lib/doc";
import { setOnboardingStep } from "@/lib/onboarding";
import { sendPush } from "@/lib/push";
import { can } from "@/lib/permissions";
import { ANEXO_MAX_ARQUIVOS, ANEXO_MAX_BYTES, ANEXO_MIMES, type Anexo } from "@/app/app/(shell)/ajuda/suporte/status";

/*
 * Ações do shell: preferências de interface, notificações, aparelhos com push,
 * busca do Ctrl K e central de suporte. Retornam { ok } e nunca lançam.
 * Preferências e suporte funcionam mesmo em modo leitura (não mexem em dados do escritório).
 */

type Fail = { ok: false; error: string; field?: string };
type R = { ok: true } | Fail;
const fail = (error: string, field?: string): Fail => (field ? { ok: false, error, field } : { ok: false, error });
const uuid = z.string().uuid();
type Ctx = Awaited<ReturnType<typeof requireOffice>>;

/* ---------- Preferências de interface (profiles.prefs) ---------- */

type Prefs = {
  tips?: Record<string, boolean>;
  tour_done?: boolean;
  passos_ocultos?: boolean;
  densidade?: "conforto" | "compacta";
};

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function currentPrefs(ctx: Ctx): Prefs {
  return asObj((ctx.profile as { prefs?: unknown } | null)?.prefs) as Prefs;
}

/**
 * Grava só as chaves pedidas em profiles.prefs, sem apagar as outras (a tela Escritório também grava ali).
 * Usa a função atômica profile_prefs_merge; sem ela (migração pendente), lê e grava.
 */
async function writePrefs(ctx: Ctx, patch: Partial<Prefs>, tip?: string): Promise<R> {
  const erro = fail("Não foi possível salvar a preferência agora.");
  try {
    const { error } = await ctx.supabase.rpc("profile_prefs_merge", { p_patch: patch, p_tip: tip ?? null });
    if (!error) return { ok: true };
    const { data: cur, error: e1 } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
    if (e1) return erro;
    const base = asObj((cur as { prefs?: unknown } | null)?.prefs);
    const next: Record<string, unknown> = { ...base, ...patch };
    if (tip) next.tips = { ...asObj(base.tips), ...asObj(patch.tips), [tip]: true };
    const { error: e2 } = await ctx.supabase.from("profiles").update({ prefs: next }).eq("id", ctx.user.id);
    return e2 ? erro : { ok: true };
  } catch {
    return erro;
  }
}

const TIP_KEY = /^[a-z][a-z0-9_-]{1,29}$/;

/** Marca a dica de uma tela como vista. */
export async function dismissTip(key: string): Promise<R> {
  if (!TIP_KEY.test(String(key ?? ""))) return fail("Dica inválida.");
  const ctx = await requireOffice();
  const tips = currentPrefs(ctx).tips ?? {};
  if (tips[key]) return { ok: true };
  if (Object.keys(tips).length >= 40) return { ok: true };
  return writePrefs(ctx, {}, key);
}

/** "Mostrar dicas de novo". */
export async function resetTipsAction(): Promise<R> {
  const ctx = await requireOffice();
  const r = await writePrefs(ctx, { tips: {} });
  if (r.ok) revalidatePath("/app", "layout");
  return r;
}

export async function setTourDone(done: boolean): Promise<R> {
  const ctx = await requireOffice();
  return writePrefs(ctx, { tour_done: !!done });
}

export async function setStepsHidden(hidden: boolean): Promise<R> {
  const ctx = await requireOffice();
  const r = await writePrefs(ctx, { passos_ocultos: !!hidden });
  if (r.ok) revalidatePath("/app", "layout");
  return r;
}

export async function setDensity(d: "conforto" | "compacta"): Promise<R> {
  if (d !== "conforto" && d !== "compacta") return fail("Opção inválida.");
  const ctx = await requireOffice();
  return writePrefs(ctx, { densidade: d });
}

/** Passos de "Primeiros passos" que se completam só por visitar uma tela. */
export async function markStepSeen(step: "ver_prazo" | "ficha"): Promise<R> {
  if (step !== "ver_prazo" && step !== "ficha") return fail("Passo inválido.");
  const ctx = await requireOffice();
  const steps = ((ctx.office.onboarding as { steps?: Record<string, boolean> } | null)?.steps) ?? {};
  if (steps[step]) return { ok: true };
  try {
    await setOnboardingStep(ctx.office.id, step);
  } catch {
    return fail("Não foi possível registrar o passo.");
  }
  revalidatePath("/app", "layout");
  return { ok: true };
}

/* ---------- Notificações ---------- */

export async function markNotificationRead(id: string): Promise<R> {
  if (!uuid.safeParse(id).success) return fail("Aviso inválido.");
  const ctx = await requireOffice();
  const { error } = await ctx.supabase.from("notifications").update({ read_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", ctx.user.id).is("read_at", null);
  if (error) return fail("Não foi possível marcar como lido.");
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function markAllNotificationsRead(): Promise<R> {
  const ctx = await requireOffice();
  const { error } = await ctx.supabase.from("notifications").update({ read_at: new Date().toISOString() })
    .eq("user_id", ctx.user.id).is("read_at", null);
  if (error) return fail("Não foi possível marcar como lidos.");
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Apaga os avisos já lidos do próprio usuário. */
export async function clearReadNotifications(): Promise<R> {
  const ctx = await requireOffice();
  const { error } = await ctx.supabase.from("notifications").delete().eq("user_id", ctx.user.id).not("read_at", "is", null);
  if (error) return fail("Não foi possível limpar os avisos lidos.");
  revalidatePath("/app", "layout");
  return { ok: true };
}

const notifPrefsSchema = z.object({
  reminders_enabled: z.boolean(),
  digest_enabled: z.boolean(),
  digest_hour: z.number().int().min(5).max(11),
  notify_publications: z.boolean(),
  notify_tasks: z.boolean(),
});
export type NotificationPrefs = z.infer<typeof notifPrefsSchema>;

/** Preferências de aviso do usuário. Se a migração das colunas novas não rodou, salva só os lembretes. */
export async function saveNotificationPrefs(input: NotificationPrefs): Promise<{ ok: true; parcial?: boolean } | Fail> {
  const p = notifPrefsSchema.safeParse(input);
  if (!p.success) return fail("Confira as opções.");
  const ctx = await requireOffice();
  const { error } = await ctx.supabase.from("profiles").update(p.data).eq("id", ctx.user.id);
  if (!error) {
    revalidatePath("/app/notificacoes");
    return { ok: true };
  }
  const { error: e2 } = await ctx.supabase.from("profiles").update({ reminders_enabled: p.data.reminders_enabled }).eq("id", ctx.user.id);
  if (e2) return fail("Não foi possível salvar as preferências.");
  revalidatePath("/app/notificacoes");
  return { ok: true, parcial: true };
}

/* ---------- Aparelhos com push ---------- */

const pushSchema = z.object({
  endpoint: z.string().url().max(1000).startsWith("https://"),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
});

/** Registra o aparelho atual para receber push, com um nome legível ("Chrome no Android"). */
export async function savePushDevice(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, label?: string): Promise<R> {
  const p = pushSchema.safeParse(sub);
  if (!p.success) return fail("Assinatura de push inválida.");
  const device_label = String(label ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 80) || null;
  const ctx = await requireOffice();
  const base = { user_id: ctx.user.id, endpoint: p.data.endpoint, p256dh: p.data.keys.p256dh, auth: p.data.keys.auth };
  let { error } = await ctx.supabase.from("push_subscriptions")
    .upsert({ ...base, device_label, last_seen_at: new Date().toISOString() }, { onConflict: "endpoint" });
  if (error) ({ error } = await ctx.supabase.from("push_subscriptions").upsert(base, { onConflict: "endpoint" }));
  if (error) return fail("Não foi possível ativar os avisos neste aparelho.");
  try { await setOnboardingStep(ctx.office.id, "celular"); } catch { /* não impede */ }
  revalidatePath("/app/notificacoes");
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Manda um aviso de teste para os aparelhos do próprio usuário (no máximo 3 a cada 10 minutos). */
export async function sendTestPush(): Promise<{ ok: true; aparelhos: number } | Fail> {
  const ctx = await requireOffice();
  const admin = createAdminClient();
  try {
    const { data: allowed } = await admin.rpc("hit_rate_limit", { p_bucket: `push-test:${ctx.user.id}`, p_max: 3, p_window_seconds: 600 });
    if (allowed === false) return fail("Aguarde alguns minutos para testar de novo.");
  } catch { /* segue */ }
  const { count } = await ctx.supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", ctx.user.id);
  if (!count) return fail("Nenhum aparelho ativo. Ative os avisos neste aparelho primeiro.");
  try {
    await sendPush([ctx.user.id], { title: "Aviso de teste", body: "Os avisos do Advogando estão chegando neste aparelho.", url: "/app/notificacoes" }, { ttl: 300 });
  } catch {
    return fail("Não foi possível enviar o teste agora.");
  }
  return { ok: true, aparelhos: count };
}

export async function removePushDevice(id: string): Promise<R> {
  if (!uuid.safeParse(id).success) return fail("Aparelho inválido.");
  const ctx = await requireOffice();
  const { error } = await ctx.supabase.from("push_subscriptions").delete().eq("id", id).eq("user_id", ctx.user.id);
  if (error) return fail("Não foi possível remover o aparelho.");
  revalidatePath("/app/notificacoes");
  return { ok: true };
}

/* ---------- Busca do Ctrl K ---------- */

export type PaletteItem = { type: "Processo" | "Cliente" | "Publicação"; label: string; sub: string; href: string };

/** Mesmo formato de clients.search_text: sem acento; documento e telefone só com caracteres. */
function clientNeedle(term: string) {
  const digits = onlyDigits(term);
  const letters = term.replace(/[\d\s().\-/+]/g, "");
  if (digits.length >= 3 && letters.length === 0) return digits;
  if (!/\s|@/.test(term) && /[./-]/.test(term) && digits.length >= 3) return normalizeBusca(term).replace(/[^0-9a-z]/g, "");
  return normalizeBusca(term).replace(/\s+/g, " ").trim();
}

/**
 * Busca global: processos (CNJ parcial, classe, órgão ou cliente), clientes (nome sem acento,
 * CPF/CNPJ e telefone parciais; sem a coluna search_text cai para o nome) e publicações (número ou trecho).
 */
export async function paletteSearch(q: string): Promise<PaletteItem[]> {
  try {
    const ctx = await requireOffice();
    // Tira caracteres que têm significado nos filtros do PostgREST.
    const term = String(q ?? "").trim().slice(0, 60).replace(/[%_,()\\"*:]/g, " ").replace(/\s+/g, " ").trim();
    if (term.length < 2) return [];
    const digits = onlyDigits(term);
    const soNumero = digits.length >= 4 && term.replace(/[\d\s.\-/]/g, "").length === 0;
    const oid = ctx.office.id;
    const sb = ctx.supabase;
    // cliente.ver / pub.ver: sem a permissão, a busca não traz clientes (documento, telefone) nem publicações.
    const [verClientes, verPubs] = await Promise.all([can(ctx, "cliente.ver"), can(ctx, "pub.ver")]);

    // Clientes
    const needle = clientNeedle(term);
    let cli = verClientes && needle.length >= 2
      ? await sb.from("clients").select("id, name, document, phone").eq("office_id", oid).ilike("search_text", `%${needle}%`).order("name").limit(6)
      : { data: [] as { id: string; name: string; document: string | null; phone: string | null }[], error: null };
    if (cli.error && verClientes) {
      const nome = term.replace(/\./g, " ").trim();
      cli = await sb.from("clients").select("id, name, document, phone").eq("office_id", oid).ilike("name", `%${nome}%`).order("name").limit(6);
    }
    const clients = (cli.data ?? []) as { id: string; name: string; document: string | null; phone: string | null }[];

    // Processos: CNJ parcial; ou texto (partes, cliente, classe, órgão) em processes.search_text.
    // Sem a coluna (migração de Processos pendente), cai para classe/órgão.
    // Sem cliente.ver: search_text inclui o nome do cliente (daria para achar os processos de um cliente pelo nome),
    // então a busca usa só as colunas do próprio processo (número, tribunal, classe, órgão).
    const pcols = "id, numero_mask, classe, tribunal, client_id";
    const procsQ = async () => {
      if (soNumero) return await sb.from("processes").select(pcols).eq("office_id", oid).ilike("numero", `%${digits}%`).limit(6);
      if (!verClientes) {
        return await sb.from("processes").select(pcols).eq("office_id", oid)
          .or(`numero_mask.ilike.%${term}%,tribunal.ilike.%${term}%,classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(6);
      }
      const r = await sb.from("processes").select(pcols).eq("office_id", oid).ilike("search_text", `%${normalizeBusca(term)}%`).limit(6);
      if (!r.error) return r;
      return await sb.from("processes").select(pcols).eq("office_id", oid).or(`classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(5);
    };

    const [procsRes, procsDoCliente, pubsRes] = await Promise.all([
      procsQ(),
      clients.length
        ? sb.from("processes").select("id, numero_mask, classe, tribunal, client_id").eq("office_id", oid).in("client_id", clients.map((c) => c.id)).limit(6)
        : Promise.resolve({ data: [] as { id: string; numero_mask: string | null; classe: string | null; tribunal: string | null; client_id: string | null }[] }),
      verPubs && soNumero && digits.length >= 7
        ? sb.from("publications").select("id, ai_title, numero_processo_mask, tribunal, data_disponibilizacao").eq("office_id", oid).ilike("numero_processo", `%${digits}%`).order("data_disponibilizacao", { ascending: false }).limit(5)
        : verPubs && term.length >= 3
          ? sb.from("publications").select("id, ai_title, numero_processo_mask, tribunal, data_disponibilizacao").eq("office_id", oid).ilike("texto", `%${term}%`).order("data_disponibilizacao", { ascending: false }).limit(5)
          : Promise.resolve({ data: [] as { id: string; ai_title: string | null; numero_processo_mask: string | null; tribunal: string | null; data_disponibilizacao: string }[] }),
    ]);

    const nomeCliente = new Map(clients.map((c) => [c.id, c.name]));
    const seen = new Set<string>();
    const out: PaletteItem[] = [];
    type P = { id: string; numero_mask: string | null; classe: string | null; tribunal: string | null; client_id?: string | null };
    for (const p of [...((procsRes.data ?? []) as P[]), ...((procsDoCliente.data ?? []) as P[])]) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const cliente = p.client_id ? nomeCliente.get(p.client_id) : undefined;
      out.push({ type: "Processo", label: p.numero_mask ?? "Processo sem número", sub: [cliente, p.tribunal, p.classe].filter(Boolean).join(" · "), href: `/app/processos/${p.id}` });
    }
    for (const c of clients) out.push({ type: "Cliente", label: c.name, sub: "", href: `/app/clientes/${c.id}` });
    type Pub = { id: string; ai_title: string | null; numero_processo_mask: string | null; tribunal: string | null; data_disponibilizacao: string };
    for (const p of (pubsRes.data ?? []) as Pub[]) {
      const data = String(p.data_disponibilizacao ?? "").slice(0, 10).split("-").reverse().join("/");
      out.push({ type: "Publicação", label: p.ai_title || p.numero_processo_mask || "Publicação", sub: [p.tribunal, data].filter(Boolean).join(" · "), href: `/app/publicacoes/${p.id}` });
    }
    return out.slice(0, 18);
  } catch {
    return [];
  }
}

/* ---------- Central de suporte ---------- */

// As 5 atuais (ajuda/suporte/status.ts) + as antigas, aceitas por compatibilidade (migração 20261210000900_1).
const CATEGORIAS = ["publicacoes", "processos", "agenda", "cobranca", "outro", "duvida", "prazo", "captura", "sugestao", "erro"] as const;
const ticketSchema = z.object({
  subject: z.string().trim().min(3, "Escreva um assunto (mínimo 3 letras).").max(140, "Assunto muito longo."),
  category: z.enum(CATEGORIAS, { errorMap: () => ({ message: "Escolha uma categoria." }) }),
  body: z.string().trim().min(10, "Conte um pouco mais (mínimo 10 caracteres).").max(5000, "Mensagem muito longa (máx. 5.000 caracteres)."),
  ref: z.string().max(60).optional(),
  page: z.string().max(200).optional(),
});

const REF_RE = /^(publicacao|prazo|processo|cliente):([0-9a-f-]{36})$/i;
const REF_TABLE = { publicacao: "publications", prazo: "deadlines", processo: "processes", cliente: "clients" } as const;

/** Abre um chamado com a primeira mensagem. Anexa contexto (tela, item, plano) para o suporte não precisar perguntar. */
export async function createTicket(form: FormData): Promise<{ ok: true; id: string } | Fail> {
  const raw = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const p = ticketSchema.safeParse({ ...raw, ref: raw.ref || undefined, page: raw.page || undefined });
  if (!p.success) {
    const issue = p.error.issues[0];
    return fail(issue?.message || "Confira os campos.", issue?.path?.[0] != null ? String(issue.path[0]) : undefined);
  }
  const ctx = await requireOffice();
  const admin = createAdminClient();

  try {
    const { data: allowed } = await admin.rpc("hit_rate_limit", { p_bucket: `ticket:${ctx.user.id}`, p_max: 6, p_window_seconds: 3600 });
    if (allowed === false) return fail("Muitos chamados em pouco tempo. Tente de novo em uma hora ou responda um chamado aberto.");
  } catch { /* sem rate limit não bloqueia o suporte */ }

  const context: Record<string, string> = { plano: String(ctx.office.plan ?? ""), situacao: String(ctx.office.status ?? ""), papel: ctx.role };
  if (p.data.page && /^\/app\/[\w\-/?=&.%]*$/.test(p.data.page)) context.tela = p.data.page;
  if (p.data.ref) {
    const m = REF_RE.exec(p.data.ref);
    if (m) {
      const kind = m[1].toLowerCase() as keyof typeof REF_TABLE;
      const { data } = await ctx.supabase.from(REF_TABLE[kind]).select("id").eq("id", m[2]).eq("office_id", ctx.office.id).maybeSingle();
      if (data) context.ref = `${kind}:${m[2]}`;
    }
  }

  const { data: t, error } = await ctx.supabase.from("support_tickets")
    .insert({ office_id: ctx.office.id, user_id: ctx.user.id, subject: p.data.subject, category: p.data.category, context })
    .select("id").single();
  if (error || !t) return fail("Não foi possível abrir o chamado. Escreva para o e-mail do suporte.");
  const { error: e2 } = await ctx.supabase.from("support_messages").insert({ ticket_id: t.id, author_id: ctx.user.id, from_staff: false, body: p.data.body });
  if (e2) {
    await admin.from("support_tickets").delete().eq("id", t.id);
    return fail("Não foi possível enviar a mensagem. Tente de novo.");
  }
  await logActivity(ctx.office.id, ctx.user.id, "support.ticket_created", "support_ticket", t.id, { category: p.data.category });
  revalidatePath("/app/ajuda");
  return { ok: true, id: t.id };
}

async function visibleTicket(ctx: Ctx, id: string) {
  if (!uuid.safeParse(id).success) return null;
  const { data } = await ctx.supabase.from("support_tickets").select("id, user_id, status").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  return data as { id: string; user_id: string; status: string } | null;
}

/**
 * Confere os anexos devolvidos pelo envio (/app/ajuda/suporte/anexo): só arquivos da pasta deste chamado,
 * tipos e tamanhos permitidos. Devolve null se algum estiver fora da regra.
 */
function cleanAnexos(officeId: string, ticketId: string, list: unknown): Anexo[] | null {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > ANEXO_MAX_ARQUIVOS) return null;
  const prefix = `${officeId}/${ticketId}/`;
  const out: Anexo[] = [];
  for (const a of list) {
    const x = asObj(a);
    const path = String(x.path ?? "");
    const mime = String(x.mime ?? "");
    const size = Number(x.size);
    if (!path.startsWith(prefix) || !/^[\w.-]{1,80}$/.test(path.slice(prefix.length))) return null;
    if (!(ANEXO_MIMES as readonly string[]).includes(mime) || !Number.isFinite(size) || size <= 0 || size > ANEXO_MAX_BYTES) return null;
    const name = String(x.name ?? "").replace(/[^\p{L}\p{N}._ ()-]/gu, "").trim().slice(0, 100) || "arquivo";
    out.push({ path, name, size: Math.round(size), mime });
  }
  return out;
}

export async function replyTicket(id: string, body: string, anexos?: Anexo[]): Promise<R> {
  const ctx = await requireOffice();
  const t = await visibleTicket(ctx, id);
  if (!t) return fail("Chamado não encontrado.");
  const files = cleanAnexos(ctx.office.id, t.id, anexos);
  if (!files) return fail("Anexo inválido. Envie de novo.");
  let text = String(body ?? "").trim();
  if (!text && files.length) text = files.length === 1 ? "Arquivo anexado." : "Arquivos anexados.";
  if (text.length < 1) return fail("Escreva a mensagem.", "body");
  if (text.length > 5000) return fail("Mensagem muito longa (máx. 5.000 caracteres).", "body");
  const row = { ticket_id: t.id, author_id: ctx.user.id, from_staff: false, body: text };
  const payload: Record<string, unknown> = files.length ? { ...row, attachments: files } : row;
  let { error } = await ctx.supabase.from("support_messages").insert(payload);
  // Coluna de anexos ausente (migração antiga): manda o texto e avisa.
  if (error && files.length) {
    ({ error } = await ctx.supabase.from("support_messages").insert(row));
    if (!error) {
      revalidatePath(`/app/ajuda/suporte/${t.id}`);
      return fail("A mensagem foi enviada, mas os anexos ainda não são aceitos. Descreva o que aparece na tela.");
    }
  }
  if (error) return fail("Não foi possível enviar. Tente de novo.");
  revalidatePath(`/app/ajuda/suporte/${t.id}`);
  revalidatePath("/app/ajuda/suporte");
  return { ok: true };
}

/** Anexa arquivos à primeira mensagem de um chamado recém-aberto por quem chama (até 30 minutos depois). */
export async function addTicketAttachments(id: string, anexos: Anexo[]): Promise<R> {
  const ctx = await requireOffice();
  const t = await visibleTicket(ctx, id);
  if (!t || t.user_id !== ctx.user.id) return fail("Chamado não encontrado.");
  const files = cleanAnexos(ctx.office.id, t.id, anexos);
  if (!files) return fail("Anexo inválido. Envie de novo.");
  if (!files.length) return { ok: true };
  const admin = createAdminClient();
  const { data: first } = await admin.from("support_messages").select("id, author_id, created_at, attachments")
    .eq("ticket_id", t.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
  const m = first as { id: string; author_id: string | null; created_at: string; attachments?: unknown } | null;
  if (!m || m.author_id !== ctx.user.id || Date.now() - new Date(m.created_at).getTime() > 30 * 60_000) {
    return fail("Não foi possível anexar. Responda o chamado com os arquivos.");
  }
  const atuais = Array.isArray(m.attachments) ? m.attachments : [];
  if (atuais.length + files.length > ANEXO_MAX_ARQUIVOS) return fail(`No máximo ${ANEXO_MAX_ARQUIVOS} arquivos por mensagem.`);
  const { error } = await admin.from("support_messages").update({ attachments: [...atuais, ...files] }).eq("id", m.id);
  if (error) return fail("Não foi possível anexar. Responda o chamado com os arquivos.");
  revalidatePath(`/app/ajuda/suporte/${t.id}`);
  return { ok: true };
}

/**
 * Quem abriu leu a resposta: apaga a marca "não visto" e atualiza a lateral.
 * A página do chamado já apaga no servidor, mas o layout não é refeito em navegação no cliente;
 * esta ação (chamada pela página ao abrir) revalida o layout para o número da Ajuda sumir na hora.
 */
export async function markTicketSeen(id: string): Promise<R> {
  const ctx = await requireOffice();
  const t = await visibleTicket(ctx, id);
  if (!t || t.user_id !== ctx.user.id) return fail("Chamado não encontrado.");
  const { error } = await createAdminClient().from("support_tickets").update({ user_unread: false })
    .eq("id", t.id).eq("office_id", ctx.office.id).eq("user_id", ctx.user.id);
  if (error) return fail("Não foi possível atualizar o chamado.");
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Encerrar (ou reabrir) o chamado: quem abriu ou um(a) sócio(a). */
export async function setTicketResolved(id: string, resolved: boolean): Promise<R> {
  const ctx = await requireOffice();
  const t = await visibleTicket(ctx, id);
  if (!t) return fail("Chamado não encontrado.");
  const socio = ctx.role === "owner" || ctx.role === "admin";
  if (t.user_id !== ctx.user.id && !socio) return fail("Só quem abriu o chamado ou um(a) sócio(a) pode encerrá-lo.");
  const { error } = await createAdminClient().from("support_tickets")
    .update({ status: resolved ? "resolvido" : "aberto" }).eq("id", t.id).eq("office_id", ctx.office.id);
  if (error) return fail("Não foi possível atualizar o chamado.");
  revalidatePath(`/app/ajuda/suporte/${t.id}`);
  revalidatePath("/app/ajuda/suporte");
  return { ok: true };
}

/* ---------- Trocar de escritório ---------- */

/**
 * Escolhe o escritório aberto no app (para quem participa de mais de um).
 * Grava o cookie "adv_office"; requireOffice (src/lib/auth.ts) usa esse vínculo quando ele existe.
 */
export async function switchOffice(officeId: string): Promise<R> {
  if (!uuid.safeParse(officeId).success) return fail("Escritório inválido.");
  const ctx = await requireOffice();
  const { data } = await ctx.supabase.from("office_members").select("office_id").eq("user_id", ctx.user.id).eq("office_id", officeId).maybeSingle();
  if (!data) return fail("Você não participa desse escritório.");
  (await cookies()).set("adv_office", officeId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/app", "layout");
  return { ok: true };
}
