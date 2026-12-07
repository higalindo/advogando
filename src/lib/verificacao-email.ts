import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verificação de e-mail NÃO bloqueante (o cadastro não exige confirmar o e-mail; ver README › Auth).
 * Funções puras, testadas em tests/verificacao-email.test.ts.
 *
 *  - Selo do link "confirme que este e-mail é seu": `${userId}.${expira}.${assinatura}`, com HMAC-SHA256 sobre
 *    usuário + validade + e-mail atual (o e-mail não aparece no link). Vale 7 dias e só para o e-mail em que foi
 *    enviado: se a pessoa trocar o e-mail, o link antigo deixa de valer. Mesmo segredo do servidor do selo de
 *    nova senha (src/lib/recuperacao.ts), com outra chave derivada.
 *  - Decisão do login pelo Google numa conta ainda não verificada (pré-cadastro com o e-mail de outra pessoa):
 *    o dono real provou o e-mail pelo Google, então a senha antiga e as identidades alheias são descartadas.
 */

export const VERIFICACAO_VALIDADE_MS = 7 * 24 * 3600_000;
export const VERIFICACAO_PATH = "/auth/verificar-email";

const chave = (segredo: string) => createHash("sha256").update(`advogando:verificacao-email:v1:${segredo}`).digest();
const normalizar = (email: string) => email.trim().toLowerCase();
const UID_RE = /^[0-9a-fA-F-]{8,64}$/;

const assinatura = (uid: string, exp: string, email: string, segredo: string) =>
  createHmac("sha256", chave(segredo)).update(`${uid}.${exp}.${normalizar(email)}`).digest();

/** Gera o selo do link de verificação (para o e-mail atual da conta). */
export function assinarVerificacao(userId: string, email: string, agora: number, segredo: string): string {
  const exp = String(agora + VERIFICACAO_VALIDADE_MS);
  return `${userId}.${exp}.${assinatura(userId, exp, email, segredo).toString("base64url")}`;
}

/** Usuário indicado no selo (sem conferir a assinatura): só para buscar a conta e depois conferir. */
export function usuarioDoSelo(valor: string | null | undefined): string | null {
  if (!valor || valor.length > 300) return null;
  const partes = valor.split(".");
  if (partes.length !== 3 || !UID_RE.test(partes[0])) return null;
  return partes[0];
}

/** Confere o selo: mesmo usuário, mesmo e-mail atual, dentro da validade e com a assinatura certa. */
export function conferirVerificacao(valor: string | null | undefined, userId: string, email: string | null | undefined, agora: number, segredo: string): boolean {
  if (!valor || !userId || !email || !segredo || valor.length > 300) return false;
  const partes = valor.split(".");
  if (partes.length !== 3) return false;
  const [uid, expStr, sig] = partes;
  if (uid !== userId || !/^\d{10,16}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (exp < agora || exp > agora + VERIFICACAO_VALIDADE_MS) return false;
  const esperado = assinatura(uid, expStr, email, segredo);
  let recebido: Buffer;
  try { recebido = Buffer.from(sig, "base64url"); } catch { return false; }
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

/** Link completo do e-mail de verificação. */
export const linkVerificacao = (origem: string, selo: string) => `${origem.replace(/\/$/, "")}${VERIFICACAO_PATH}?t=${encodeURIComponent(selo)}`;

/** E-mail mascarado para mostrar numa página aberta sem login (ex.: ma***@gmail.com). */
export function mascararEmail(email: string | null | undefined): string {
  const e = typeof email === "string" ? normalizar(email) : "";
  const arroba = e.lastIndexOf("@");
  if (arroba < 1) return "seu e-mail";
  const nome = e.slice(0, arroba);
  return `${nome.slice(0, Math.min(2, nome.length))}***${e.slice(arroba)}`;
}

/** Identidade de login vinda do Supabase Auth (user.identities). */
export type IdentidadeAuth = {
  id?: string | null;
  identity_id?: string | null;
  provider?: string | null;
  created_at?: string | null;
  email?: string | null;
  identity_data?: Record<string, unknown> | null;
};

/** Janela em que a identidade do Google conta como "acabou de ser vinculada" (este login). */
export const JANELA_GOOGLE_NOVO_MS = 10 * 60_000;
/** Fluxo antigo (Confirm email ligado): confirmação bem depois da criação = a pessoa abriu o link do e-mail. */
const CONFIRMACAO_POR_LINK_MS = 30_000;

export type DecisaoLoginGoogle = {
  /** Login com identidade do Google cujo e-mail é o da conta. */
  google: boolean;
  /** Tirar o acesso de quem criou a conta antes do dono (senha, identidades alheias, MFA, outras sessões). */
  proteger: boolean;
  /** Descartar a senha (trocar por uma aleatória). Só quando a conta tem senha. */
  redefinirSenha: boolean;
  /** Identidades que NÃO provam o e-mail da conta (outro Google, outro provedor com outro e-mail): remover. */
  identidadesAlheias: IdentidadeAuth[];
  /** Gravar profiles.email_verificado_em (o Google verificou o e-mail). */
  marcarVerificado: boolean;
};

const tempo = (v: string | null | undefined) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

const emailDaIdentidade = (i: IdentidadeAuth) => {
  const v = i.identity_data?.email ?? i.email;
  return typeof v === "string" ? normalizar(v) : "";
};

/**
 * Identidades de login que não provam o e-mail atual da conta: provedor externo (Google etc.) com outro e-mail.
 * A identidade "email" (senha) fica: ela acompanha o e-mail da conta, e a senha é tratada à parte.
 * Ex.: alguém cria a conta com o próprio Google, troca o e-mail para o da vítima e espera; quando a vítima entra
 * pelo Google, o Google do invasor continuaria vinculado se não fosse removido.
 */
export function identidadesAlheias(identidades: IdentidadeAuth[] | null | undefined, email: string | null | undefined): IdentidadeAuth[] {
  const alvo = typeof email === "string" ? normalizar(email) : "";
  if (!alvo || !Array.isArray(identidades)) return [];
  return identidades.filter((i) => i.provider !== "email" && i.provider !== "phone" && emailDaIdentidade(i) !== alvo);
}

/**
 * Decide o que fazer quando alguém entra pelo Google com o e-mail da conta (o Google provou a posse do e-mail).
 * Protege (tira o acesso de quem pré-cadastrou) quando:
 *  - o e-mail da conta ainda não foi verificado (profiles.email_verificado_em vazio). Enquanto continuar vazio, a
 *    proteção é refeita a cada login pelo Google: uma falha numa tentativa não deixa a conta "verificada" sem limpeza;
 *  - E há algo a tirar: senha (conferida no banco) ou identidade que não prova o e-mail.
 * Coluna ausente (migração não aplicada, `verificadoEm` undefined) = "não sei": conta confirmada por link no fluxo
 * antigo conta como verificada; nas demais, só protege no primeiro login pelo Google (identidade criada agora), para
 * não descartar a senha de quem já usa o Google há tempo.
 */
export function decidirLoginGoogle(p: {
  identidades: IdentidadeAuth[] | null | undefined;
  email: string | null | undefined;
  /** A conta tem senha (auth.users.encrypted_password; sem a migração, identidade "email" ou marca do cadastro). */
  temSenha: boolean;
  verificadoEm: string | null | undefined;
  /** user.email_confirmed_at e user.created_at: só usados quando a coluna não existe. */
  emailConfirmadoEm?: string | null;
  contaCriadaEm?: string | null;
  agora: number;
  janelaMs?: number;
}): DecisaoLoginGoogle {
  const nada: DecisaoLoginGoogle = { google: false, proteger: false, redefinirSenha: false, identidadesAlheias: [], marcarVerificado: false };
  const ids = Array.isArray(p.identidades) ? p.identidades : [];
  const email = typeof p.email === "string" ? normalizar(p.email) : "";
  if (!email) return nada;
  const google = ids.find((i) => i.provider === "google" && emailDaIdentidade(i) === email);
  if (!google) return nada;

  const colunaAusente = p.verificadoEm === undefined;
  let jaVerificado = typeof p.verificadoEm === "string" && p.verificadoEm.length > 0;
  if (colunaAusente) {
    const conf = tempo(p.emailConfirmadoEm);
    const criada = tempo(p.contaCriadaEm);
    jaVerificado = conf !== null && criada !== null && conf - criada > CONFIRMACAO_POR_LINK_MS;
  }
  const tGoogle = tempo(google.created_at);
  const recente = tGoogle !== null && p.agora - tGoogle >= -60_000 && p.agora - tGoogle <= (p.janelaMs ?? JANELA_GOOGLE_NOVO_MS);
  const alheias = identidadesAlheias(ids, email);
  const proteger = !jaVerificado && (!colunaAusente || recente) && (p.temSenha || alheias.length > 0);
  return {
    google: true,
    proteger,
    redefinirSenha: proteger && p.temSenha,
    identidadesAlheias: proteger ? alheias : [],
    marcarVerificado: !jaVerificado && !colunaAusente,
  };
}
