"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { SITE } from "@/lib/site";
import { ESQUECI_COOKIE, emailOk, mensagemDaUrl } from "@/lib/cadastro";
import { Altcha, type AltchaControle } from "@/components/altcha";
import { safeNext, DEFAULT_NEXT } from "./safe-next";
import { Turnstile, TURNSTILE_SITE_KEY } from "./turnstile";
import { GoogleIcon, Ou, comPrazo, gravarCookie, retornoPara } from "./auth-ui";
import { entrarComSenha, pedirNovaSenha as pedirNovaSenhaServidor, reenviarConfirmacao as reenviarServidor } from "./auth-actions";

type Mode = "login" | "esqueci";
type Pending = null | "google" | "password" | "reset" | "resend";
type Msg = { type: "error" | "info"; text: string } | null;

const SLOW_MS = 8_000;
const RESEND_SECONDS = 60;

/**
 * Entrar: só conta do Google ou e-mail e senha (Supabase Auth). Sem login por código.
 * E-mail e senha, "Esqueci a senha" e o reenvio do link vão por server actions (./auth-actions.ts), que conferem o
 * captcha ALTCHA e os limites por e-mail e IP antes de falar com o Supabase; a sessão volta gravada nos cookies.
 * O Google continua no navegador (signInWithOAuth). O Turnstile, se configurado, segue como camada extra.
 */
export function LoginForm() {
  const sb = createClient();
  const sp = useSearchParams();
  // Destino validado no navegador (mesma origem, sem caracteres de controle). Até lá, o padrão.
  const [next, setNext] = useState(DEFAULT_NEXT);
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ver, setVer] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [slow, setSlow] = useState(false);
  const [msg, setMsg] = useState<Msg>(() => mensagemDaUrl(sp));
  const [naoConfirmado, setNaoConfirmado] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const altcha = useRef<AltchaControle | null>(null);

  const busy = pending !== null;
  const needCaptcha = !!TURNSTILE_SITE_KEY;
  const captchaOk = !needCaptcha || !!captcha;
  const cleanEmail = email.trim().toLowerCase();

  useEffect(() => {
    setNext(safeNext(sp.get("next"), window.location.origin));
    if (sp.get("esqueci")) setMode("esqueci");
  }, [sp]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => () => { if (slowTimer.current) clearTimeout(slowTimer.current); }, []);

  // Voltar do navegador depois do login pode restaurar a página do cache (bfcache) ainda em "Entrando…": libera os botões.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { setPending(null); setSlow(false); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  function start(p: Exclude<Pending, null>) {
    setPending(p); setMsg(null); setSlow(false);
    if (slowTimer.current) clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setSlow(true), SLOW_MS);
  }
  function stop() {
    setPending(null); setSlow(false);
    if (slowTimer.current) clearTimeout(slowTimer.current);
  }
  /** Solução do ALTCHA (uso único; o componente já prepara a próxima). */
  const pegarAltcha = () => altcha.current?.pegar() ?? Promise.resolve(null);
  /** Token do captcha é de uso único: pede outro depois de cada envio. */
  function takeCaptcha() {
    const t = captcha ?? undefined;
    if (needCaptcha) setCaptchaReset((n) => n + 1);
    return t;
  }

  async function google() {
    start("google");
    try {
      const { error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: retornoPara(next, DEFAULT_NEXT), queryParams: cleanEmail ? { login_hint: cleanEmail } : undefined },
      });
      if (error) { setMsg({ type: "error", text: "Não foi possível abrir o Google. Tente de novo." }); stop(); }
    } catch {
      setMsg({ type: "error", text: "Sem conexão. Confira sua internet e tente de novo." }); stop();
    }
  }

  async function withPassword(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setNaoConfirmado(false);
    if (!emailOk(cleanEmail) || !password) return setMsg({ type: "error", text: "Informe o e-mail e a senha." });
    if (!captchaOk) return setMsg({ type: "error", text: "Confirme a verificação anti-robô." });
    start("password");
    try {
      const r = await comPrazo((async () => entrarComSenha({ email: cleanEmail, senha: password, altcha: await pegarAltcha(), captchaToken: takeCaptcha() ?? null }))());
      if (!r.ok) {
        stop();
        if (r.naoConfirmado) setNaoConfirmado(true);
        return setMsg({ type: "error", text: r.error });
      }
      // Navegação completa (não router.replace): o cookie de sessão recém-gravado vai no pedido.
      window.location.assign(next);
    } catch {
      stop();
      setMsg({ type: "error", text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  async function reenviarConfirmacao() {
    if (busy || cooldown > 0) return;
    if (!captchaOk) return setMsg({ type: "error", text: "Confirme a verificação anti-robô." });
    start("resend");
    try {
      const r = await comPrazo((async () => reenviarServidor({ email: cleanEmail, next: next === DEFAULT_NEXT ? "/app/onboarding" : next, altcha: await pegarAltcha(), captchaToken: takeCaptcha() ?? null }))());
      if (!r.ok) { stop(); return setMsg({ type: "error", text: r.error }); }
    } catch { /* resposta neutra */ }
    stop(); setCooldown(RESEND_SECONDS);
    setMsg({ type: "info", text: `Se o cadastro de ${cleanEmail} ainda não foi confirmado, enviamos um novo link. Confira também o spam.` });
  }

  async function pedirNovaSenha(e: React.FormEvent) {
    e.preventDefault();
    if (busy || cooldown > 0) return;
    if (!emailOk(cleanEmail)) return setMsg({ type: "error", text: "Informe o e-mail da sua conta." });
    if (!captchaOk) return setMsg({ type: "error", text: "Confirme a verificação anti-robô." });
    start("reset");
    // Marca que o pedido saiu deste navegador: só assim o link no modelo padrão (?code) abre a tela de nova senha.
    gravarCookie(ESQUECI_COOKIE, "1", 3600);
    try {
      const r = await comPrazo((async () => pedirNovaSenhaServidor({ email: cleanEmail, altcha: await pegarAltcha(), captchaToken: takeCaptcha() ?? null }))());
      stop();
      if (!r.ok) return setMsg({ type: "error", text: r.error });
      // Resposta neutra: não revela se o e-mail tem conta.
      setCooldown(RESEND_SECONDS);
      setMsg({ type: "info", text: `Se houver uma conta com ${cleanEmail}, enviamos um link para criar uma nova senha. Confira também o spam. O link vale por pouco tempo.` });
    } catch {
      stop();
      setMsg({ type: "error", text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  const spin = <Loader2 className="h-4 w-4 animate-spin" aria-hidden />;
  const criarConta = `/comecar${next !== DEFAULT_NEXT ? `?next=${encodeURIComponent(next)}` : ""}`;

  return (
    <div className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-9">
      <p className="overline-rule text-overline text-muted">{mode === "esqueci" ? "Nova senha" : "Bem-vindo de volta"}</p>
      <h1 className="mt-4 font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">{mode === "esqueci" ? "Esqueceu a senha?" : `Entrar no ${SITE.name}`}</h1>
      {msg && <p role={msg.type === "error" ? "alert" : "status"} className={`mt-5 rounded-lg border px-3.5 py-2.5 text-small ${msg.type === "error" ? "border-danger/25 bg-danger-50 text-danger" : "border-brand/20 bg-brand-50 text-ink"}`}>{msg.text}</p>}
      {slow && <p role="status" className="mt-3 text-small text-muted">Ainda conectando… a conexão parece lenta, aguarde mais um pouco.</p>}

      {mode === "login" && (
        <div className="mt-6 space-y-4">
          <button type="button" onClick={google} disabled={busy} aria-busy={pending === "google"} className="btn-primary w-full py-3">
            {pending === "google" ? spin : <GoogleIcon />}
            {pending === "google" ? "Abrindo o Google…" : "Continuar com o Google"}
          </button>
          <Ou />
          <form onSubmit={withPassword} className="space-y-3">
            <div>
              <label className="label" htmlFor="email">E-mail</label>
              <input id="email" name="email" type="email" autoComplete="email" className="input" value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <label className="label" htmlFor="pw">Senha</label>
                <button type="button" disabled={busy} onClick={() => { setMsg(null); setNaoConfirmado(false); setMode("esqueci"); }} className="btn-link text-small">Esqueci a senha</button>
              </div>
              <div className="relative">
                <input id="pw" name="password" type={ver ? "text" : "password"} autoComplete="current-password" className="input pr-11" value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" onClick={() => setVer((v) => !v)} className="absolute right-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink" aria-label={ver ? "Esconder senha" : "Mostrar senha"} aria-pressed={ver}>
                  {ver ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </button>
              </div>
            </div>
            <button disabled={busy || !captchaOk} aria-busy={pending === "password"} className="btn-ghost w-full py-3">{pending === "password" ? <>{spin} Entrando…</> : "Entrar com e-mail e senha"}</button>
            {naoConfirmado && (
              <button type="button" disabled={busy || cooldown > 0 || !captchaOk} onClick={reenviarConfirmacao} className="btn-link w-full">
                {pending === "resend" ? "Enviando…" : cooldown > 0 ? `Reenviar o link em ${cooldown}s` : "Reenviar o link de confirmação"}
              </button>
            )}
          </form>
          <p className="text-caption text-muted">Entrava com código por e-mail? Esse jeito saiu. Use o Google (se o e-mail for Google) ou clique em <strong>Esqueci a senha</strong> para criar uma senha.</p>
        </div>
      )}

      {mode === "esqueci" && (
        <form onSubmit={pedirNovaSenha} className="mt-6 space-y-3">
          <p className="text-small text-ink-2">Informe o e-mail da conta. Enviamos um link para você criar uma nova senha.</p>
          <div>
            <label className="label" htmlFor="email-r">E-mail</label>
            <input id="email-r" name="email" type="email" autoComplete="email" className="input" value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button disabled={busy || !captchaOk || cooldown > 0} aria-busy={pending === "reset"} className="btn-primary w-full py-3">
            {pending === "reset" ? <>{spin} Enviando…</> : cooldown > 0 ? `Aguarde ${cooldown}s para pedir outro link` : "Enviar link de nova senha"}
          </button>
          <button type="button" disabled={busy} onClick={() => { setMsg(null); setMode("login"); }} className="btn-link">← Voltar para entrar</button>
        </form>
      )}

      <Altcha controle={altcha} className="mt-4 justify-center" />
      {needCaptcha && <Turnstile onToken={setCaptcha} resetKey={captchaReset} onError={() => setMsg({ type: "error", text: "A verificação anti-robô não carregou. Recarregue a página." })} />}

      <p className="mt-6 border-t border-line pt-5 text-center text-small text-muted">Ainda não tem conta? <Link href={criarConta} className="font-semibold text-ink underline">Criar conta</Link></p>
    </div>
  );
}
