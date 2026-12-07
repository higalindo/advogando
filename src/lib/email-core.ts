/**
 * Envio de e-mail transacional pela API REST do Resend (sem SDK). Funções puras e testáveis:
 * o fetch, a chave e o registro de avisos são injetados (ver src/lib/email.ts, que lê o ambiente no servidor).
 * Testadas em tests/email.test.ts.
 *
 * Regras:
 *  - sem chave (RESEND_API_KEY vazia): não envia, registra um aviso e devolve { enviado: false } (nunca lança);
 *  - prazo curto (padrão 8 s), sem novas tentativas: o fluxo que chamou segue de qualquer jeito;
 *  - nunca registra o conteúdo nem o e-mail completo do destinatário (só mascarado).
 */

export const RESEND_URL = "https://api.resend.com/emails";
export const REMETENTE_PADRAO = "Advogando <nao-responda@advogando.io>";
export const EMAIL_TIMEOUT_MS = 8_000;

export type EmailMensagem = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Categoria (aparece no painel do Resend): boas-vindas, verificacao, seguranca. */
  tag?: string;
  /** Chave de idempotência do Resend: o mesmo envio repetido em 24 h não sai duas vezes. */
  idempotencyKey?: string;
  replyTo?: string;
};

export type EmailResultado = { enviado: boolean; id?: string; motivo?: "sem-chave" | "invalido" | "erro" | "timeout" };

type Log = (nivel: "warn" | "error", texto: string) => void;

// eslint-disable-next-line no-control-regex
const semQuebra = (v: string) => v.replace(/[\r\n\u0000-\u001F\u007F]/g, " ").trim();

/** "maria.souza@gmail.com" → "ma***@gm***.com" (para logs). */
export function mascararEmail(email: string | null | undefined): string {
  const e = String(email ?? "").trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return "***";
  const local = e.slice(0, at);
  const dominio = e.slice(at + 1);
  const ponto = dominio.lastIndexOf(".");
  const nome = ponto > 0 ? dominio.slice(0, ponto) : dominio;
  const tld = ponto > 0 ? dominio.slice(ponto) : "";
  return `${local.slice(0, 2)}***@${nome.slice(0, 2)}***${tld}`;
}

/** Remetente: EMAIL_FROM ou o padrão. Sem quebras de linha (evita cabeçalho injetado). */
export const remetente = (from?: string | null) => semQuebra(from || "") || REMETENTE_PADRAO;

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

/** Monta o pedido HTTP para o Resend (URL, cabeçalhos e corpo JSON). */
export function montarPedidoResend(msg: EmailMensagem, opts: { apiKey: string; from?: string | null }) {
  const body: Record<string, unknown> = {
    from: remetente(opts.from),
    to: [semQuebra(msg.to)],
    subject: semQuebra(msg.subject).slice(0, 200),
    html: msg.html,
    text: msg.text,
  };
  if (msg.replyTo) body.reply_to = semQuebra(msg.replyTo);
  if (msg.tag && /^[A-Za-z0-9_-]{1,64}$/.test(msg.tag)) body.tags = [{ name: "categoria", value: msg.tag }];
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.apiKey}`,
    "Content-Type": "application/json",
  };
  if (msg.idempotencyKey) headers["Idempotency-Key"] = semQuebra(msg.idempotencyKey).slice(0, 256);
  return { url: RESEND_URL, init: { method: "POST" as const, headers, body: JSON.stringify(body) } };
}

/** Envia pelo Resend. Nunca lança: devolve { enviado: false, motivo } em qualquer falha. */
export async function enviarViaResend(msg: EmailMensagem, opts: {
  apiKey?: string | null;
  from?: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: Log;
}): Promise<EmailResultado> {
  const log: Log = opts.log ?? ((nivel, texto) => (nivel === "error" ? console.error(texto) : console.warn(texto)));
  const destino = mascararEmail(msg.to);
  if (!opts.apiKey) {
    log("warn", `[email] RESEND_API_KEY ausente: "${msg.tag ?? "e-mail"}" para ${destino} não foi enviado.`);
    return { enviado: false, motivo: "sem-chave" };
  }
  if (!EMAIL_RE.test(String(msg.to ?? "").trim())) {
    log("warn", `[email] destinatário inválido (${destino}).`);
    return { enviado: false, motivo: "invalido" };
  }
  const f = opts.fetch ?? fetch;
  const { url, init } = montarPedidoResend(msg, { apiKey: opts.apiKey, from: opts.from });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? EMAIL_TIMEOUT_MS);
  try {
    const r = await f(url, { ...init, signal: ctrl.signal });
    if (!r.ok) {
      log("error", `[email] Resend respondeu ${r.status} para "${msg.tag ?? "e-mail"}" (${destino}).`);
      return { enviado: false, motivo: "erro" };
    }
    const j = (await r.json().catch(() => ({}))) as { id?: unknown };
    return { enviado: true, id: typeof j.id === "string" ? j.id : undefined };
  } catch (e) {
    const timeout = (e as { name?: string })?.name === "AbortError";
    log("error", `[email] falha ao enviar "${msg.tag ?? "e-mail"}" (${destino}): ${timeout ? "tempo esgotado" : "erro de rede"}.`);
    return { enviado: false, motivo: timeout ? "timeout" : "erro" };
  } finally {
    clearTimeout(timer);
  }
}
