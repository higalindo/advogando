"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { SITE } from "@/lib/site";
import { safeNext, DEFAULT_NEXT } from "./safe-next";
import { Turnstile, TURNSTILE_SITE_KEY } from "./turnstile";

type Mode = "email" | "code" | "password";
type Pending = null | "google" | "send" | "verify" | "password";
type Msg = { type: "error" | "info"; text: string } | null;

const RESEND_SECONDS = 60;
const SLOW_MS = 8_000;
const TIMEOUT_MS = 25_000;

function initialMsg(sp: URLSearchParams): Msg {
  if (sp.get("bloqueado")) return { type: "error", text: "Acesso bloqueado. Fale com o suporte." };
  const erro = sp.get("erro");
  if (erro === "oauth") return { type: "error", text: "Não foi possível entrar com o Google. Tente de novo ou receba um código por e-mail." };
  if (erro) return { type: "error", text: "Não foi possível entrar. Tente de novo." };
  return null;
}

/** Corta pedidos que ficam pendurados (rede ruim) para o botão não ficar preso. */
function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), TIMEOUT_MS))]);
}

/** Limite do app (por e-mail e IP), conferido no servidor antes de falar com o Supabase. */
async function gate(action: "send" | "verify" | "password", email: string): Promise<string | null> {
  try {
    const r = await fetch("/auth/otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, email }) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "Não foi possível continuar. Tente de novo.";
  } catch {
    return "Sem conexão. Confira sua internet e tente de novo.";
  }
}

/** Login sem Clerk: Supabase Auth com Google, código de 6 dígitos por e-mail ou senha. */
export function LoginForm() {
  const sb = createClient();
  const sp = useSearchParams();
  // Destino validado no navegador (mesma origem, sem caracteres de controle). Até lá, o padrão.
  const [next, setNext] = useState(DEFAULT_NEXT);
  const isNew = sp.get("novo") === "1";

  const [mode, setMode] = useState<Mode>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [slow, setSlow] = useState(false);
  const [msg, setMsg] = useState<Msg>(() => initialMsg(sp));
  const [cooldown, setCooldown] = useState(0);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const busy = pending !== null;
  const needCaptcha = !!TURNSTILE_SITE_KEY;
  const captchaOk = !needCaptcha || !!captcha;
  const cleanEmail = email.trim().toLowerCase();

  useEffect(() => {
    setNext(safeNext(sp.get("next"), window.location.origin));
    try { const e = sessionStorage.getItem("adv-login-email"); if (e) setEmail(e); } catch { /* ok */ }
  }, [sp]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => () => { if (slowTimer.current) clearTimeout(slowTimer.current); }, []);

  // Voltar do navegador depois do login pode restaurar a página do cache (bfcache) ainda em "Entrando…":
  // libera os botões de novo.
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
  /** Token do captcha é de uso único: pede outro depois de cada envio. */
  function takeCaptcha() {
    const t = captcha ?? undefined;
    if (needCaptcha) setCaptchaReset((n) => n + 1);
    return t;
  }
  function goNext() {
    // Mantém o botão em "Entrando…" até a próxima tela abrir. Navegação completa (não router.replace +
    // refresh): o cookie de sessão recém-gravado vai no pedido e não depende da transição do App Router,
    // que podia ficar presa por dezenas de segundos esperando o RSC da próxima tela.
    try { sessionStorage.removeItem("adv-login-email"); } catch { /* ok */ }
    window.location.assign(next);
  }

  async function google() {
    start("google");
    try {
      const { error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next)}`, queryParams: { login_hint: cleanEmail } },
      });
      if (error) { setMsg({ type: "error", text: "Não foi possível abrir o Google. Tente de novo." }); stop(); }
    } catch {
      setMsg({ type: "error", text: "Sem conexão. Confira sua internet e tente de novo." }); stop();
    }
  }

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || cooldown > 0) return;
    if (!cleanEmail.includes("@")) return setMsg({ type: "error", text: "Informe o e-mail do cadastro." });
    if (!captchaOk) return setMsg({ type: "error", text: "Confirme a verificação anti-robô." });
    start("send");
    const blocked = await gate("send", cleanEmail);
    if (blocked) { stop(); return setMsg({ type: "error", text: blocked }); }
    try {
      const { error } = await withTimeout(sb.auth.signInWithOtp({ email: cleanEmail, options: { shouldCreateUser: true, captchaToken: takeCaptcha() } }));
      stop();
      if (error) {
        return setMsg({ type: "error", text: error.status === 429 ? "Muitos pedidos de código. Aguarde alguns minutos e tente de novo." : /captcha/i.test(error.message) ? "Confirme a verificação anti-robô e tente de novo." : "Não foi possível enviar o código. Tente de novo." });
      }
      setMode("code"); setCode(""); setCooldown(RESEND_SECONDS);
      setMsg({ type: "info", text: `Enviamos um código de 6 dígitos para ${cleanEmail}. Confira também a caixa de spam. O código expira em poucos minutos.` });
    } catch {
      stop();
      setMsg({ type: "error", text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    start("verify");
    const blocked = await gate("verify", cleanEmail);
    if (blocked) { stop(); return setMsg({ type: "error", text: blocked }); }
    try {
      const { error } = await withTimeout(sb.auth.verifyOtp({ email: cleanEmail, token: code.trim(), type: "email" }));
      if (error) { stop(); return setMsg({ type: "error", text: error.status === 429 ? "Muitas tentativas. Aguarde alguns minutos e peça um código novo." : "Código inválido ou expirado." }); }
      goNext();
    } catch {
      stop();
      setMsg({ type: "error", text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  async function withPassword(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!cleanEmail.includes("@") || !password) return setMsg({ type: "error", text: "Informe o e-mail e a senha." });
    if (!captchaOk) return setMsg({ type: "error", text: "Confirme a verificação anti-robô." });
    start("password");
    const blocked = await gate("password", cleanEmail);
    if (blocked) { stop(); return setMsg({ type: "error", text: blocked }); }
    try {
      const { error } = await withTimeout(sb.auth.signInWithPassword({ email: cleanEmail, password, options: { captchaToken: takeCaptcha() } }));
      if (error) {
        stop();
        return setMsg({ type: "error", text: error.status === 429 ? "Muitas tentativas. Aguarde alguns minutos." : /captcha/i.test(error.message) ? "Confirme a verificação anti-robô e tente de novo." : "E-mail ou senha incorretos." });
      }
      goNext();
    } catch {
      stop();
      setMsg({ type: "error", text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  const spin = <Loader2 className="h-4 w-4 animate-spin" aria-hidden />;

  return (
    <div className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-9">
      <p className="overline-rule text-overline text-muted">{isNew ? "Etapa 3 de 3 · Criar acesso" : "Bem-vindo de volta"}</p>
      <h1 className="mt-4 font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">{isNew ? "Falta criar o seu acesso." : `Entrar no ${SITE.name}`}</h1>
      {msg && <p role={msg.type === "error" ? "alert" : "status"} className={`mt-5 rounded-lg border px-3.5 py-2.5 text-small ${msg.type === "error" ? "border-danger/25 bg-danger-50 text-danger" : "border-brand/20 bg-brand-50 text-ink"}`}>{msg.text}</p>}
      {slow && <p role="status" className="mt-3 text-small text-muted">Ainda conectando… a conexão parece lenta, aguarde mais um pouco.</p>}

      {mode !== "code" && (
        <div className="mt-6">
          <label className="label" htmlFor="email">E-mail do cadastro</label>
          {/* form="login-form": o campo fica fora do <form> no layout, mas pertence a ele (Enter envia; gerenciador de senha associa) */}
          <input id="email" name="email" form="login-form" type="email" autoComplete="email" className="input" value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
        </div>
      )}

      {mode === "email" && (
        <form id="login-form" onSubmit={sendCode} className="mt-4 space-y-3">
          <button type="button" onClick={google} disabled={busy} aria-busy={pending === "google"} className="btn-primary w-full py-3">
            {pending === "google" ? spin : (
              <svg aria-hidden width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            )}
            {pending === "google" ? "Abrindo o Google…" : "Continuar com o Google"}
          </button>
          <p aria-hidden className="flex items-center gap-3 text-caption text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">ou</p>
          <button type="submit" disabled={busy || !cleanEmail.includes("@") || !captchaOk || cooldown > 0} aria-busy={pending === "send"} className="btn-ghost w-full py-3">
            {pending === "send" ? <>{spin} Enviando código…</> : cooldown > 0 ? `Aguarde ${cooldown}s para pedir outro código` : "Receber código por e-mail"}
          </button>
          <button type="button" onClick={() => { setMsg(null); setMode("password"); }} disabled={busy} className="btn-link w-full pt-1">Já tenho uma senha cadastrada</button>
          <p className="pt-2 text-center text-caption text-muted">
            Ao continuar, você concorda com os <Link href="/termos" target="_blank" rel="noopener" className="underline">Termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="underline">Política de privacidade</Link>.
          </p>
        </form>
      )}

      {mode === "code" && (
        <form onSubmit={verify} className="mt-5 space-y-3">
          <label className="label" htmlFor="code">Código de confirmação</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input mono text-center text-2xl! tracking-[0.5em]" value={code} disabled={pending === "verify"} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <button disabled={busy || code.length !== 6} aria-busy={pending === "verify"} className="btn-primary w-full py-3">{pending === "verify" ? <>{spin} Entrando…</> : "Confirmar e entrar"}</button>
          <div className="flex justify-between">
            <button type="button" disabled={busy} onClick={() => { setMsg(null); setMode("email"); }} className="btn-link">Trocar e-mail</button>
            <button type="button" disabled={busy || cooldown > 0 || !captchaOk} onClick={() => sendCode()} className="btn-link">
              {pending === "send" ? "Enviando…" : cooldown > 0 ? `Reenviar em ${cooldown}s` : "Reenviar código"}
            </button>
          </div>
        </form>
      )}

      {mode === "password" && (
        <form id="login-form" onSubmit={withPassword} className="mt-4 space-y-3">
          <label className="label" htmlFor="pw">Senha</label>
          <input id="pw" name="password" type="password" autoComplete="current-password" className="input" value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
          <button disabled={busy || !captchaOk} aria-busy={pending === "password"} className="btn-primary w-full py-3">{pending === "password" ? <>{spin} Entrando…</> : "Entrar"}</button>
          <p className="text-caption text-muted">Não tem senha ou esqueceu? Entre pelo código enviado ao e-mail (ou pelo Google) e crie uma nova no menu da conta, em Senha e acesso.</p>
          <button type="button" disabled={busy} onClick={() => { setMsg(null); setMode("email"); }} className="btn-link">← Outras formas de entrar</button>
        </form>
      )}

      {needCaptcha && <Turnstile onToken={setCaptcha} resetKey={captchaReset} onError={() => setMsg({ type: "error", text: "A verificação anti-robô não carregou. Recarregue a página." })} />}

      {!isNew && <p className="mt-6 border-t border-line pt-5 text-center text-small text-muted">Ainda não testou? <Link href="/comecar" className="font-semibold text-ink underline">Teste 7 dias grátis</Link></p>}
    </div>
  );
}
