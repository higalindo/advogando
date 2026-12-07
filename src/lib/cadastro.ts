/**
 * Regras puras do cadastro e do login (sem servidor e sem navegador): usadas em /comecar, /entrar,
 * /auth/callback, /app/onboarding e /api/onboarding. Testadas em tests/cadastro.test.ts.
 *
 * Só dois jeitos de criar conta e entrar: e-mail + senha, ou conta do Google.
 * O cadastro não exige confirmar o e-mail (Confirm email desligado no Supabase): a pessoa digita o e-mail duas vezes
 * e vai direto ao primeiro acesso, que pede escritório, cidade, celular e OAB. A posse do e-mail é verificada depois,
 * sem bloquear nada (src/lib/verificacao-email.ts).
 */
import { safeNext } from "../app/entrar/safe-next.ts";
import { validarSenha } from "./senha.ts";

/** Versão dos documentos aceitos no cadastro (mesmas datas mostradas em /termos e /privacidade). */
export const ACEITE_VERSAO = "termos 07/12/2026; privacidade 07/12/2026";

/**
 * Guardados no navegador (localStorage: vale entre abas, ex.: cadastro pelo Google ou link aberto em outra aba) entre /comecar e o
 * primeiro acesso. Só valem neste navegador: o servidor não confia em aceite ou origem gravados na conta no cadastro.
 */
export const ACEITE_KEY = "adv-aceite";
export const UTM_KEY = "adv-utm";
/** "Lead" do cadastro pelo Google: marcado em /comecar e disparado no primeiro acesso (conta nova). */
export const LEAD_GOOGLE_KEY = "adv-lead-google";

/** Primeira tela depois de criar a conta. */
export const DESTINO_CADASTRO = "/app/onboarding";
/** Tela que define a nova senha (link de recuperação ou convite). */
export const NOVA_SENHA_PATH = "/entrar/nova-senha";

/**
 * Tipos de link de e-mail (token_hash) aceitos no /auth/callback. Login por código/link mágico não entra.
 * "signup"/"email" só aparecem se o Confirm email ainda estiver ligado no painel (transição) ou no reenvio de contas
 * antigas não confirmadas: o link apenas confirma e marca o e-mail como verificado.
 */
export const TIPOS_LINK = ["signup", "email", "recovery", "email_change", "invite"] as const;
export type TipoLink = (typeof TIPOS_LINK)[number];
export const tipoLinkValido = (v: unknown): v is TipoLink => typeof v === "string" && (TIPOS_LINK as readonly string[]).includes(v);

/** Links que abrem a tela de definir senha (recuperação e convite de equipe). */
export const linkDefineSenha = (tipo: TipoLink) => tipo === "recovery" || tipo === "invite";

/** Origem do retorno: "email" marca os links de e-mail (nova senha, troca de e-mail, convite); sem marca é o Google. */
export type ViaRetorno = "email";

/**
 * Caminho do retorno de e-mail/OAuth com destino seguro: "/auth/callback?next=/app/onboarding".
 * Com via="email", acrescenta "&via=email" para o /auth/callback escolher a mensagem certa em caso de erro.
 */
export function caminhoDeRetorno(next: string | null | undefined, fallback = DESTINO_CADASTRO, via?: ViaRetorno): string {
  const destino = safeNext(next, "https://x.invalid", fallback);
  return `/auth/callback?next=${encodeURIComponent(destino)}${via === "email" ? "&via=email" : ""}`;
}

/**
 * Erro mostrado em /entrar quando o retorno falha: "link" para links de e-mail (marcados com via=email,
 * com token_hash ou indo para a nova senha); "oauth" para o Google (inclusive quando a pessoa cancela).
 */
export function erroDoRetorno(p: { via?: string | null; tokenHash?: string | null; destinoPath?: string | null }): "link" | "oauth" {
  return p.via === "email" || !!p.tokenHash || p.destinoPath === NOVA_SENHA_PATH ? "link" : "oauth";
}

/** Marcador do pedido de "Esqueci a senha" neste navegador (link no modelo padrão, com ?code). */
export const ESQUECI_COOKIE = "adv_esq";

/** Aceite dos termos guardado no navegador em /comecar: vale por 7 dias e não pode estar no futuro. */
export const ACEITE_VALIDADE_MS = 7 * 24 * 3600_000;
export function aceiteGuardadoValido(registro: unknown, agora: number): string | null {
  const em = registro && typeof registro === "object" ? (registro as { em?: unknown }).em : null;
  if (typeof em !== "string") return null;
  const t = Date.parse(em);
  if (!Number.isFinite(t) || t > agora + 60_000 || agora - t > ACEITE_VALIDADE_MS) return null;
  return new Date(t).toISOString();
}

const hostLocal = (host: string) => {
  const nome = host.replace(/:\d+$/, "").toLowerCase();
  return nome === "localhost" || nome === "127.0.0.1" || nome === "[::1]" || nome.endsWith(".localhost") || nome.endsWith(".vercel.app");
};

/**
 * Origem para os links de retorno (recuperação de senha, troca de e-mail, verificação, Google).
 * Em produção é sempre o host do app (NEXT_PUBLIC_APP_URL, ex.: https://app.advogando.io).
 * Em desenvolvimento local e nos previews da Vercel, a própria origem da página.
 */
export function origemDoApp(origemAtual: string, appUrl?: string | null): string {
  let atual: URL;
  try { atual = new URL(origemAtual); } catch { return (appUrl ?? "").replace(/\/$/, ""); }
  if (!appUrl || hostLocal(atual.host)) return atual.origin;
  try { return new URL(appUrl).origin; } catch { return atual.origin; }
}

/** URL absoluta do retorno: origemDoApp + caminhoDeRetorno. */
export const urlDeRetorno = (origemAtual: string, appUrl: string | null | undefined, next: string | null | undefined, fallback = DESTINO_CADASTRO, via?: ViaRetorno) =>
  `${origemDoApp(origemAtual, appUrl)}${caminhoDeRetorno(next, fallback, via)}`;

/** Senha do cadastro: mesmas regras da troca de senha (8+ caracteres, letra e número, não comum, sem o e-mail). */
export const validarSenhaCadastro = (senha: string, email?: string | null) => validarSenha(senha, email);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const emailOk = (email: string) => email.length <= 160 && EMAIL_RE.test(email.trim());

/** E-mail para comparar e gravar: sem espaços (inclusive no meio) e em minúsculas. */
export const normalizarEmail = (email: string | null | undefined) => String(email ?? "").replace(/\s+/g, "").toLowerCase();

/**
 * Os dois campos de e-mail do cadastro ("E-mail" e "Confirme o e-mail") batem? Sem diferenciar maiúsculas e espaços.
 * Retorna a mensagem de erro, ou null quando batem.
 */
export function conferirEmails(email: string, confirmacao: string): string | null {
  const a = normalizarEmail(email);
  const b = normalizarEmail(confirmacao);
  if (!b) return "Digite o e-mail de novo no campo Confirme o e-mail.";
  if (a !== b) return "Os dois e-mails não são iguais. Confira o que foi digitado nos dois campos.";
  return null;
}

const DOMINIOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmail.com.br": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com", "gmail.co": "gmail.com",
  "hotmal.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmail.co": "hotmail.com", "outlok.com": "outlook.com", "outlook.co": "outlook.com",
  "yaho.com": "yahoo.com", "yahoo.com.b": "yahoo.com.br", "uol.com": "uol.com.br", "bol.com": "bol.com.br",
};

/** Sugere correção de domínio digitado errado ("você quis dizer ...?"). */
export function sugestaoEmail(email: string): string | null {
  const m = email.trim().toLowerCase().match(/^([^@\s]+)@([^@\s]+)$/);
  if (!m) return null;
  const fix = DOMINIOS[m[2]];
  return fix ? `${m[1]}@${fix}` : null;
}

/** Máscara de telefone: fixo (10 dígitos) "(11) 3234-5678"; celular (11 dígitos) "(11) 91234-5678". */
export function mascaraTelefone(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** DDD + celular (9 + 8 dígitos) ou fixo (8 dígitos começando de 2 a 8). Mesma regra no navegador e no servidor. */
export const telefoneOk = (v: string) => /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(String(v ?? "").replace(/\D/g, ""));

const UFS_OAB = new Set(["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"]);

/** Aceita colar "SP 123456", "SP-123456" ou "123456/SP": separa a UF do número. */
export function separarOab(value: string): { uf?: string; number: string } {
  const raw = value.toUpperCase();
  let rest = raw;
  let uf: string | undefined;
  const pre = raw.match(/^\s*([A-Z]{2})[\s\-/:]*(?=\d)/);
  if (pre && UFS_OAB.has(pre[1])) { uf = pre[1]; rest = raw.slice(pre[0].length); }
  else {
    const suf = raw.match(/[\s\-/]+([A-Z]{2})\s*$/);
    if (suf && UFS_OAB.has(suf[1]) && suf.index !== undefined) { uf = suf[1]; rest = raw.slice(0, suf.index); }
  }
  return { uf, number: rest.replace(/[^0-9ABENP]/g, "").slice(0, 10) };
}

/** Parâmetros de origem da visita que guardamos (campanha e indicação). */
const UTM_CHAVE = /^(utm_[a-z_]{1,30}|gclid|fbclid|parceiro)$/;

/** Filtra e limita os parâmetros de origem (até 12 chaves, valores de até 200 caracteres). */
export function filtrarUtm(entradas: Iterable<[string, unknown]> | Record<string, unknown> | null | undefined): Record<string, string> {
  if (!entradas || typeof entradas !== "object") return {};
  const lista: Iterable<[string, unknown]> = Symbol.iterator in entradas ? (entradas as Iterable<[string, unknown]>) : Object.entries(entradas);
  const out: Record<string, string> = {};
  for (const [k, v] of lista) {
    if (Object.keys(out).length >= 12) break;
    const chave = String(k).trim().toLowerCase();
    if (!UTM_CHAVE.test(chave) || typeof v !== "string") continue;
    // eslint-disable-next-line no-control-regex
    const valor = v.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 200);
    if (valor) out[chave] = valor;
  }
  return out;
}

type ErroAuth = { status?: number; code?: string; message?: string } | null | undefined;

/**
 * Mensagem para erro do cadastro por e-mail e senha (supabase.auth.signUp).
 * E-mail já cadastrado NÃO vira erro: a tela mostra a mesma mensagem neutra do sucesso.
 * Retorna null quando o caso deve seguir como sucesso.
 */
export function mensagemErroCadastro(erro: ErroAuth): string | null {
  if (!erro) return null;
  const code = erro.code ?? "";
  const msg = erro.message ?? "";
  if (code === "user_already_exists" || code === "email_exists" || /already (registered|exists)/i.test(msg)) return null;
  if (/captcha/i.test(msg) || code.startsWith("captcha")) return "Confirme a verificação anti-robô e tente de novo.";
  if (code === "weak_password" || /weak|password should/i.test(msg)) return "Senha fraca. Use pelo menos 8 caracteres, com letras e números.";
  if (code === "email_address_invalid" || /invalid.*email|email.*invalid/i.test(msg)) return "Confira o e-mail digitado.";
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || erro.status === 429) return "Muitos pedidos agora. Aguarde alguns minutos e tente de novo.";
  if (code === "signup_disabled") return "O cadastro está fechado no momento. Fale com o suporte.";
  return "Não foi possível criar a conta agora. Tente de novo.";
}

/** Mensagem para erro do login com e-mail e senha. */
export function mensagemErroLogin(erro: ErroAuth): string {
  const code = erro?.code ?? "";
  const msg = erro?.message ?? "";
  if (code === "email_not_confirmed" || /email not confirmed/i.test(msg)) return "Confirme o seu e-mail pelo link que enviamos antes de entrar.";
  if (erro?.status === 429 || code.startsWith("over_")) return "Muitas tentativas. Aguarde alguns minutos.";
  if (/captcha/i.test(msg)) return "Confirme a verificação anti-robô e tente de novo.";
  return "E-mail ou senha incorretos.";
}

export const emailNaoConfirmado = (erro: ErroAuth) => erro?.code === "email_not_confirmed" || /email not confirmed/i.test(erro?.message ?? "");

/** Mensagens da tela de entrar vindas da URL (?erro=, ?bloqueado=, ?senha=). */
export function mensagemDaUrl(sp: { get(k: string): string | null }): { type: "error" | "info"; text: string } | null {
  if (sp.get("bloqueado")) return { type: "error", text: "Acesso bloqueado. Fale com o suporte." };
  if (sp.get("senha") === "ok") return { type: "info", text: "Senha salva. Entre com o seu e-mail e a nova senha." };
  if (sp.get("aviso") === "email-verificado") return { type: "info", text: "E-mail confirmado. Obrigado! Entre para continuar." };
  if (sp.get("aviso") === "verificacao-invalida") return { type: "error", text: "O link de confirmação do e-mail expirou ou não vale mais. Entre e peça outro em Senha e acesso." };
  if (sp.get("aviso") === "convite") return { type: "info", text: "Recebeu um convite? Entre com o Google ou use “Esqueci a senha” para criar a sua senha com o e-mail convidado." };
  if (sp.get("aviso") === "nao-fui-eu") return { type: "info", text: "Pronto: quem criou a conta com o seu e-mail perdeu o acesso (senha descartada e sessões encerradas). Se quiser usar o Advogando, entre com o Google ou use “Esqueci a senha”." };
  const erro = sp.get("erro");
  if (erro === "protecao") return { type: "error", text: "Por segurança, não foi possível concluir a entrada agora. Tente de novo em alguns minutos; se continuar, use “Esqueci a senha” ou fale com o suporte." };
  if (erro === "oauth") return { type: "error", text: "Não foi possível entrar com o Google. Tente de novo ou entre com e-mail e senha." };
  if (erro === "link") return { type: "error", text: "O link expirou ou já foi usado. Se você estava trocando ou confirmando o e-mail, entre com e-mail e senha (ou com o Google). Se pediu uma nova senha, peça outro link nesta tela." };
  if (erro) return { type: "error", text: "Não foi possível entrar. Tente de novo." };
  return null;
}
