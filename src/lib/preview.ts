import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * "Ver o app como esta função" (Escritório › Funções).
 *
 * Um sócio liga a visualização de uma função: um cookie httpOnly assinado (HMAC derivado de um segredo do servidor)
 * guarda escritório, pessoa, função e validade (30 minutos). Enquanto vale, requireOffice (src/lib/auth.ts):
 *  - troca o papel do contexto pelo papel-base da função (sócio → "admin", demais → "member");
 *  - entrega um cliente Supabase que, só para a própria pessoa, lê o vínculo (office_members) com a função visualizada
 *    e sem exceções individuais (member_permissions). Assim `can()` / `permsFor()` resolvem as permissões da função.
 *    Como só titular e sócios ligam a visualização, e eles já podem tudo, o resultado é sempre a interseção
 *    "função ∩ permissões reais": a visualização só tira, nunca concede;
 *  - bloqueia escritas por esse cliente (insert/update/upsert/delete, RPCs fora da lista de leitura e escritas no
 *    storage devolvem erro amigável) e, em server actions e rotas de API, deixa o escritório em modo leitura
 *    (officeHasAccess = false), o que bloqueia as ações que gravam pela service role. Nas rotas de API o papel
 *    também cai para "member".
 */

export const PREVIEW_COOKIE = "adv_previa";
export const PREVIEW_TTL_S = 30 * 60;
export const PREVIEW_BLOCKED_MSG = "Você está vendo o app como outra função: nada é salvo. Saia da visualização para fazer mudanças.";
export const PREVIEW_KEY_RE = /^[a-z0-9_-]{2,40}$/;

export type PreviewPayload = { o: string; u: string; k: string; exp: number };

const b64url = (b: Buffer) => b.toString("base64url");

/** Chave do HMAC derivada de um segredo que já existe no servidor (nunca exposto ao navegador). */
function hmacKey(): Buffer | null {
  const s = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.CRON_SECRET;
  if (!s) return null;
  return createHmac("sha256", s).update("advogando:previa-funcao:v1").digest();
}

export function signPreview(p: PreviewPayload): string | null {
  const key = hmacKey();
  if (!key) return null;
  const body = b64url(Buffer.from(JSON.stringify(p), "utf8"));
  const sig = b64url(createHmac("sha256", key).update(body).digest());
  return `${body}.${sig}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Confere assinatura, formato e validade. Null se inválido ou vencido. */
export function verifyPreview(v: string | null | undefined, now = Date.now()): PreviewPayload | null {
  if (!v || v.length > 600) return null;
  const key = hmacKey();
  if (!key) return null;
  const [body, sig] = v.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", key).update(body).digest();
  let got: Buffer;
  try { got = Buffer.from(sig, "base64url"); } catch { return null; }
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<PreviewPayload>;
    if (typeof p.o !== "string" || !UUID.test(p.o) || typeof p.u !== "string" || !UUID.test(p.u)) return null;
    if (typeof p.k !== "string" || !PREVIEW_KEY_RE.test(p.k)) return null;
    if (typeof p.exp !== "number" || p.exp <= now || p.exp > now + PREVIEW_TTL_S * 1000 + 60_000) return null;
    return { o: p.o, u: p.u, k: p.k, exp: p.exp };
  } catch {
    return null;
  }
}

/* ---------------- Cliente Supabase da visualização ---------------- */

type Res = { data: unknown; error: unknown; count?: number | null; status?: number; statusText?: string };
type St = { table: string; eqs: Record<string, unknown> };

const BLOCKED_RES: Res = {
  data: null, count: null, status: 403, statusText: "Forbidden",
  error: { message: PREVIEW_BLOCKED_MSG, code: "PREVIEW", details: "", hint: "" },
};

/** Construtor "falso" para escritas: aceita qualquer encadeamento e resolve com erro amigável. */
function blockedBuilder(): unknown {
  const target = function () { /* alvo do Proxy */ };
  const p: unknown = new Proxy(target, {
    get(_t, prop) {
      if (prop === "then") return (onF?: (r: Res) => unknown, onR?: (e: unknown) => unknown) => Promise.resolve(BLOCKED_RES).then(onF, onR);
      if (prop === "catch") return (onR?: (e: unknown) => unknown) => Promise.resolve(BLOCKED_RES).catch(onR);
      if (prop === "finally") return (f?: () => void) => Promise.resolve(BLOCKED_RES).finally(f);
      return () => p;
    },
  });
  return p;
}

const WRITES = new Set(["insert", "update", "upsert", "delete"]);

function wrapBuilder(target: object, st: St, tx: (st: St, r: Res) => Res): unknown {
  const proxy: object = new Proxy(target, {
    get(t, prop) {
      if (prop === "then") {
        const orig = (t as { then?: (a: (r: Res) => unknown, b?: (e: unknown) => unknown) => unknown }).then;
        // Sem then (ex.: o QueryBuilder de from()): não finge ser thenable, senão um await nele quebraria.
        if (typeof orig !== "function") return undefined;
        return (onF?: (r: Res) => unknown, onR?: (e: unknown) => unknown) =>
          orig.call(t, (r: Res) => { const out = tx(st, r); return onF ? onF(out) : out; }, onR);
      }
      if (typeof prop === "string" && WRITES.has(prop)) return () => blockedBuilder();
      const v = Reflect.get(t, prop, t) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        if (prop === "eq" && typeof args[0] === "string") st.eqs[args[0]] = args[1];
        const r = (v as (...a: unknown[]) => unknown).apply(t, args);
        if (r === t) return proxy;
        if (r && typeof r === "object" && typeof (r as { then?: unknown }).then === "function") return wrapBuilder(r as object, st, tx);
        return r;
      };
    },
  });
  return proxy;
}

/**
 * Embrulha o cliente Supabase do usuário para a visualização. Só mexe em leituras da própria pessoa
 * em office_members (papel e função) e member_permissions (sem exceções). Escritas pelo cliente são bloqueadas.
 */
export function previewClient<T extends object>(client: T, opts: { userId: string; role: "admin" | "member"; functionKey: string }): T {
  const isMe = (row: Record<string, unknown>, st: St) => row.user_id === opts.userId || (!("user_id" in row) && st.eqs.user_id === opts.userId);
  const tx = (st: St, r: Res): Res => {
    if (!r || r.error || r.data == null) return r;
    if (st.table === "office_members") {
      const fix = (row: unknown) => {
        if (!row || typeof row !== "object") return row;
        const o = row as Record<string, unknown>;
        if (!isMe(o, st)) return row;
        const n = { ...o };
        if ("role" in n) n.role = opts.role;
        if ("function_key" in n) n.function_key = opts.functionKey;
        return n;
      };
      return { ...r, data: Array.isArray(r.data) ? r.data.map(fix) : fix(r.data) };
    }
    if (st.table === "member_permissions") {
      if (Array.isArray(r.data)) return { ...r, data: r.data.filter((row) => !(row && typeof row === "object" && isMe(row as Record<string, unknown>, st))) };
      if (typeof r.data === "object" && isMe(r.data as Record<string, unknown>, st)) return { ...r, data: null };
    }
    return r;
  };
  return new Proxy(client, {
    get(t, prop) {
      const v = Reflect.get(t, prop, t) as unknown;
      if (prop === "from" && typeof v === "function") {
        return (table: string) => {
          const qb = (v as (x: string) => object).call(t, table);
          return wrapBuilder(qb, { table, eqs: {} }, tx);
        };
      }
      // RPC: só as funções de leitura passam; qualquer outra (ex.: profile_prefs_merge) devolve o erro de bloqueio.
      if (prop === "rpc" && typeof v === "function") {
        return (fn: string, ...rest: unknown[]) =>
          PREVIEW_READ_RPCS.has(fn) ? (v as (...a: unknown[]) => unknown).call(t, fn, ...rest) : blockedBuilder();
      }
      // Storage: leitura (download, list, URLs assinadas de leitura) passa; envio, troca e remoção são bloqueados.
      if (prop === "storage" && v && typeof v === "object") return previewStorage(v as object);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

/** RPCs que só leem (podem rodar durante a visualização). Fora desta lista, a chamada é bloqueada. */
export const PREVIEW_READ_RPCS: ReadonlySet<string> = new Set([
  "ai_month_spend", "can_finance", "can_see_ticket", "fin_resumo", "fin_serie", "has_perm", "hit_rate_limit",
  "is_active_user", "is_end_user", "is_member", "is_office_admin", "is_platform_admin", "norm_busca", "oab_volume",
  "office_billing_ok", "office_has_access", "office_tribunais", "perm_preset", "process_counts",
  "pub_contagens", "pub_counts", "pub_orgaos", "pub_tribunais",
]);

const STORAGE_WRITES = new Set(["upload", "update", "remove", "move", "copy", "createSignedUploadUrl", "uploadToSignedUrl"]);

/** Bloqueia escritas no storage, mantendo as leituras. Também bloqueia criar/apagar/esvaziar buckets. */
function previewStorage(storage: object): object {
  return new Proxy(storage, {
    get(t, prop) {
      const v = Reflect.get(t, prop, t) as unknown;
      if (prop === "from" && typeof v === "function") {
        return (bucket: string) => {
          const api = (v as (b: string) => object).call(t, bucket);
          return new Proxy(api, {
            get(a, p) {
              if (typeof p === "string" && STORAGE_WRITES.has(p)) return () => Promise.resolve(BLOCKED_RES);
              const f = Reflect.get(a, p, a) as unknown;
              return typeof f === "function" ? (f as (...x: unknown[]) => unknown).bind(a) : f;
            },
          });
        };
      }
      if (typeof prop === "string" && /^(create|update|delete|empty)Bucket$/.test(prop)) return () => Promise.resolve(BLOCKED_RES);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}
