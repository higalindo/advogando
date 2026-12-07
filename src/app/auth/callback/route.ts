import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNext, DEFAULT_NEXT } from "@/app/entrar/safe-next";
import { ESQUECI_COOKIE, NOVA_SENHA_PATH, erroDoRetorno, linkDefineSenha, tipoLinkValido, type TipoLink } from "@/lib/cadastro";
import { RECUPERACAO_COOKIE, RECUPERACAO_VALIDADE_MS, assinarRecuperacao, segredoRecuperacao } from "@/lib/recuperacao";
import { decidirLoginGoogle } from "@/lib/verificacao-email";
import {
  contaTemSenha, descartarSenha, enviarAvisoSeguranca, lerEmailVerificado, limparAcessoAlheio, marcarEmailVerificado,
  sincronizarEmailDoPerfil,
} from "@/lib/conta-avisos";
import { logActivity } from "@/lib/auth";
import { CONTA_ACESSO_PATH, VINCULO_COOKIE, conferirVinculo, motivoDoErro } from "@/lib/vinculo-google";

/**
 * Retorno do Google (OAuth) e dos links de e-mail do Supabase Auth. Redireciona só para caminhos internos.
 *  - ?code=...                       Google, ou link de e-mail no modelo padrão (PKCE: precisa ser o mesmo navegador);
 *  - ?token_hash=...&type=...        link de e-mail no modelo recomendado (funciona em qualquer navegador):
 *                                    recovery (nova senha), email_change (troca de e-mail), invite (convite) e,
 *                                    só se o Confirm email ainda estiver ligado no painel, signup/email.
 * Links de e-mail levam "&via=email" (ver caminhoDeRetorno) para a mensagem de erro não falar do Google.
 * Recuperação e convite vão para /entrar/nova-senha com um selo de curta duração (cookie httpOnly); a proteção da
 * conta e a verificação do e-mail acontecem quando a nova senha é salva (src/app/entrar/nova-senha/actions.ts).
 *
 * O cadastro não exige confirmar o e-mail. Login pelo Google numa conta ainda não verificada (alguém pode ter criado
 * a conta com o e-mail de outra pessoa): a senha é descartada, identidades que não provam o e-mail e fatores MFA são
 * removidos, as outras sessões são encerradas e o dono recebe um aviso. Se a proteção falhar, a entrada é recusada
 * (todas as sessões encerradas) e o e-mail NÃO fica verificado: a próxima tentativa refaz tudo.
 * Conectar o Google a uma conta existente (Senha e acesso): selo VINCULO_COOKIE + mesmo usuário já logado antes da
 * troca do código = vínculo, não login; não passa pela proteção (quem está logado provou a conta e o Google).
 * Aceite dos termos e origem da visita NÃO vêm daqui (nem do user_metadata): o primeiro acesso os recebe do navegador.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  // Só caminhos internos da mesma origem: bloqueia "//x", "/\x", tab/CR/LF e qualquer outra origem
  const next = safeNext(url.searchParams.get("next"), origin);
  const destinoPath = new URL(next, origin).pathname;
  // Erro na volta: /entrar mantém o destino (convite, página interna) para a próxima tentativa.
  const comNext = next !== DEFAULT_NEXT && destinoPath !== NOVA_SENHA_PATH ? `&next=${encodeURIComponent(next)}` : "";
  const sb = await createClient();
  const jar = await cookies();
  const https = origin.startsWith("https:");

  // Vínculo do Google iniciado de dentro da conta: quem estava logado antes da troca do código.
  const seloVinculo = jar.get(VINCULO_COOKIE)?.value ?? null;
  const antes = seloVinculo ? (await sb.auth.getUser()).data.user?.id ?? null : null;
  const vinculoValido = (uid: string | null | undefined) => !!seloVinculo && !!uid && uid === antes && conferirVinculo(seloVinculo, uid, Date.now(), segredoRecuperacao());
  const voltarConta = (motivo: string) => {
    const res = NextResponse.redirect(new URL(`${CONTA_ACESSO_PATH}?google=${motivo}#formas-t`, origin));
    res.cookies.delete(VINCULO_COOKIE);
    return res;
  };

  let tipo: TipoLink | null = null;
  let ok = false;
  if (tokenHash && tipoLinkValido(type)) {
    const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash.slice(0, 512), type });
    ok = !error;
    tipo = type;
  } else if (code) {
    const { error } = await sb.auth.exchangeCodeForSession(code);
    ok = !error;
  } else if (!url.searchParams.get("error")) {
    // Link sem código (ex.: convite no modelo antigo do e-mail, com o token no fragmento #): segue para entrar, com uma dica.
    return NextResponse.redirect(new URL(`/entrar?next=${encodeURIComponent(next)}&aviso=convite`, origin));
  }

  if (!ok && vinculoValido(antes)) {
    return voltarConta(motivoDoErro(url.searchParams.get("error"), url.searchParams.get("error_description"), url.searchParams.get("error_code")));
  }
  if (!ok) {
    const erro = erroDoRetorno({ via: url.searchParams.get("via"), tokenHash, destinoPath });
    return NextResponse.redirect(new URL(`/entrar?erro=${erro}${comNext}`, origin));
  }

  const { data: { user } } = await sb.auth.getUser();
  if (user && !tipo && vinculoValido(user.id)) {
    const g = (user.identities ?? []).find((i) => i.provider === "google");
    if (!g) return voltarConta("falhou");
    // Google com o mesmo e-mail da conta: o e-mail fica verificado (o Google comprovou a posse).
    const emailG = String((g.identity_data as Record<string, unknown> | undefined)?.email ?? "").trim().toLowerCase();
    if (user.email && emailG === user.email.trim().toLowerCase()) await marcarEmailVerificado(user.id).catch(() => null);
    await logActivity(null, user.id, "conta.google_conectado", "user", user.id).catch(() => null);
    return voltarConta("conectado");
  }
  if (user) {
    const resultado = await protegerConta(user, tipo, sb).catch((e) => {
      console.error("callback: proteger conta", (e as Error)?.message);
      return "bloquear" as const;
    });
    if (resultado === "bloquear") {
      // Não deu para tirar o acesso de terceiros: ninguém entra (todas as sessões caem) e nada fica verificado.
      await sb.auth.signOut({ scope: "global" }).catch(() => null);
      return NextResponse.redirect(new URL(`/entrar?erro=protecao${comNext}`, origin));
    }
  }

  const selar = (u: { id: string }, depois: string) => {
    const res = NextResponse.redirect(new URL(depois, origin));
    res.cookies.set(RECUPERACAO_COOKIE, assinarRecuperacao(u.id, Date.now(), segredoRecuperacao()), {
      httpOnly: true, secure: https, sameSite: "lax", path: "/", maxAge: Math.floor(RECUPERACAO_VALIDADE_MS / 1000),
    });
    res.cookies.delete(ESQUECI_COOKIE);
    return res;
  };

  // Nova senha: link de recuperação/convite (token_hash), ou recuperação no modelo padrão (?code com next=/entrar/nova-senha)
  // só se o pedido de "Esqueci a senha" saiu deste navegador (marcador). O login pelo Google nunca recebe o selo.
  const defineSenha = (tipo && linkDefineSenha(tipo)) || (!tipo && destinoPath === NOVA_SENHA_PATH && jar.get(ESQUECI_COOKIE)?.value === "1");
  if (defineSenha && user && segredoRecuperacao()) {
    const depois = destinoPath === NOVA_SENHA_PATH ? next : `${NOVA_SENHA_PATH}?next=${encodeURIComponent(next)}${tipo === "invite" ? "&convite=1" : ""}`;
    return selar(user, depois);
  }
  return NextResponse.redirect(new URL(destinoPath === NOVA_SENHA_PATH ? "/app/hoje" : next, origin));
}

type Sb = Awaited<ReturnType<typeof createClient>>;

/**
 * Verificação do e-mail e proteção do dono real. "bloquear" = a proteção era necessária e falhou.
 *  - email_change: só quando a troca terminou (sem new_email pendente) o perfil recebe o novo e-mail, verificado
 *    (o link do novo endereço foi aberto). Troca pela metade não mexe na verificação do e-mail atual.
 *  - signup/email (Confirm email ainda ligado): o link de confirmação prova o e-mail.
 *  - recovery/invite: nada aqui; a nova senha conclui (com a mesma limpeza).
 *  - ?code: só o Google com o mesmo e-mail prova a posse aqui. Link de e-mail no modelo PKCE não marca nada (não dá
 *    para saber de qual link se trata); a verificação fica para o link assinado do app.
 */
async function protegerConta(user: User, tipo: TipoLink | null, sb: Sb): Promise<"ok" | "bloquear"> {
  if (tipo === "email_change") {
    if (user.email && !user.new_email) await sincronizarEmailDoPerfil(user.id, user.email, true);
    return "ok";
  }
  if (tipo === "signup" || tipo === "email") {
    await marcarEmailVerificado(user.id);
    return "ok";
  }
  if (tipo || !user.email) return "ok";

  const identidades = user.identities ?? [];
  if (!identidades.some((i) => i.provider === "google")) return "ok";
  const verificadoEm = await lerEmailVerificado(user.id);
  if (typeof verificadoEm === "string") return "ok";
  const decisao = decidirLoginGoogle({
    identidades,
    email: user.email,
    temSenha: await contaTemSenha(user),
    verificadoEm,
    emailConfirmadoEm: user.email_confirmed_at ?? null,
    contaCriadaEm: user.created_at ?? null,
    agora: Date.now(),
  });
  if (!decisao.google) return "ok";
  if (!decisao.proteger) {
    if (decisao.marcarVerificado) await marcarEmailVerificado(user.id);
    return "ok";
  }

  // 1. Senha de quem pré-cadastrou: trocada por uma aleatória (o dono cria outra em Senha e acesso, sem a "atual").
  if (decisao.redefinirSenha && !(await descartarSenha(user.id))) {
    console.error("callback: não foi possível descartar a senha antiga");
    return "bloquear";
  }
  // 2. Identidades que não provam o e-mail (ex.: o Google de quem criou a conta) e fatores MFA.
  const limpo = await limparAcessoAlheio({ userId: user.id, email: user.email, alheias: decisao.identidadesAlheias, sbDono: sb });
  if (!limpo) {
    console.error("callback: não foi possível remover identidades alheias");
    return "bloquear";
  }
  // 3. Outras sessões (a do invasor). Esta continua.
  const { error: sairErr } = await sb.auth.signOut({ scope: "others" }).catch((e: unknown) => ({ error: e }));
  if (sairErr) {
    console.error("callback: não foi possível encerrar as outras sessões");
    return "bloquear";
  }
  // 4. Só agora o e-mail conta como verificado.
  await marcarEmailVerificado(user.id);
  await enviarAvisoSeguranca({ to: user.email, motivo: "senha-redefinida-google" }).catch(() => null);
  await logActivity(null, user.id, "conta.protegida_google", "user", user.id).catch(() => null);
  return "ok";
}
