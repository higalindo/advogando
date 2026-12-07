"use client";
import { useEffect, useRef, useState } from "react";
import Link from "@/components/link";
import { useSearchParams } from "next/navigation";
import { Check, Circle, Eye, EyeOff, Loader2, MailCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/components/tracking";
import { parsePlan } from "@/lib/plans";
import { regrasSenha, SENHA_MAX } from "@/lib/senha";
import {
  ACEITE_KEY, ACEITE_VERSAO, DESTINO_CADASTRO, LEAD_GOOGLE_KEY, UTM_KEY, conferirEmails, emailOk, filtrarUtm,
  normalizarEmail, sugestaoEmail, validarSenhaCadastro,
} from "@/lib/cadastro";
import { Altcha, type AltchaControle } from "@/components/altcha";
import { safeNext } from "@/app/entrar/safe-next";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/app/entrar/turnstile";
import { GoogleIcon, Ou, comPrazo, retornoPara } from "@/app/entrar/auth-ui";
import { reenviarConfirmacao } from "@/app/entrar/auth-actions";
import { criarConta } from "./actions";

type Pending = null | "google" | "senha" | "resend";
const RESEND_SECONDS = 60;

/**
 * Criar conta: conta do Google OU e-mail + senha. Aceite dos termos obrigatório nos dois.
 * O e-mail não precisa ser confirmado para seguir (Confirm email desligado no Supabase): a pessoa digita o e-mail duas
 * vezes, o signUp já devolve a sessão e ela vai direto ao cadastro em etapas (/app/onboarding): plano, cartão e
 * escritório (nome, cidade, OABs). A posse do e-mail é verificada depois, sem bloquear (link enviado por e-mail).
 * Sem sessão na volta (Confirm email ainda ligado, ou e-mail que já tem conta), a mensagem é neutra.
 * O cadastro por e-mail e o reenvio do link vão por server actions (./actions.ts e ../entrar/auth-actions.ts), que
 * repetem as regras, conferem o captcha ALTCHA e os limites e gravam a sessão nos cookies. O Google segue no navegador.
 */
export function CriarConta() {
  const sb = createClient();
  const sp = useSearchParams();
  const [destino, setDestino] = useState(DESTINO_CADASTRO);
  const [email, setEmail] = useState("");
  const [email2, setEmail2] = useState("");
  const [senha, setSenha] = useState("");
  const [ver, setVer] = useState(false);
  const [aceite, setAceite] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot anti-robô
  const [pending, setPending] = useState<Pending>(null);
  const [erro, setErro] = useState<{ text: string; field?: "email" | "email2" | "senha" } | null>(null);
  const [enviado, setEnviado] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const altcha = useRef<AltchaControle | null>(null);
  const pegarAltcha = () => altcha.current?.pegar() ?? Promise.resolve(null);

  const busy = pending !== null;
  const needCaptcha = !!TURNSTILE_SITE_KEY;
  const captchaOk = !needCaptcha || !!captcha;
  const cleanEmail = normalizarEmail(email);
  const emailFix = sugestaoEmail(email);
  const regras = regrasSenha(senha);
  const email2Diferente = !!email2 && normalizarEmail(email2).length >= cleanEmail.length && !!conferirEmails(email, email2);
  // Erro de um campo: aparece junto dele (id próprio) e entra no aria-describedby; o alerta do topo repete o texto.
  type Campo = "email" | "email2" | "senha";
  const erroId = (c: Campo) => `${c}-erro`;
  const descrito = (c: Campo, dica: string) => (erro?.field === c ? `${erroId(c)} ${dica}` : dica);
  const erroCampo = (c: Campo) => erro?.field === c ? <p id={erroId(c)} className="mt-1 text-small text-danger">{erro.text}</p> : null;

  useEffect(() => {
    // Destino depois da conta: convite (?next=/convite/...) ou o cadastro em etapas, levando o plano (e o ciclo
    // anual) escolhidos no site: a etapa do plano já abre com eles marcados.
    const plano = parsePlan(sp.get("plano"));
    const anual = sp.get("ciclo") === "anual" || sp.get("ciclo") === "annual";
    const qs = new URLSearchParams({ ...(plano ? { plano } : {}), ...(anual ? { ciclo: "anual" } : {}) }).toString();
    const padrao = qs ? `${DESTINO_CADASTRO}?${qs}` : DESTINO_CADASTRO;
    setDestino(safeNext(sp.get("next"), window.location.origin, padrao));
    // Origem da visita (campanha e indicação): fica neste navegador e vai junto no primeiro acesso.
    const daUrl = filtrarUtm(sp.entries());
    try { if (Object.keys(daUrl).length) localStorage.setItem(UTM_KEY, JSON.stringify(daUrl)); } catch { /* ok */ }
  }, [sp]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setPending(null); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  function takeCaptcha() {
    const t = captcha ?? undefined;
    if (needCaptcha) setCaptchaReset((n) => n + 1);
    return t;
  }
  function guardarAceite() {
    const registro = { em: new Date().toISOString(), versao: ACEITE_VERSAO };
    try { localStorage.setItem(ACEITE_KEY, JSON.stringify(registro)); } catch { /* ok */ }
    return registro;
  }

  async function google() {
    setErro(null);
    if (!aceite) return setErro({ text: "Para criar a conta, aceite os termos de uso e a política de privacidade." });
    setPending("google");
    guardarAceite();
    // O "Lead" do Google sai no primeiro acesso (/app/onboarding), que só abre para conta nova sem escritório.
    // Quem já tinha conta e usou este botão para entrar vai direto ao app e não conta como lead.
    try { localStorage.setItem(LEAD_GOOGLE_KEY, "1"); } catch { /* ok */ }
    try {
      const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: retornoPara(destino) } });
      if (error) { setErro({ text: "Não foi possível abrir o Google. Tente de novo." }); setPending(null); }
    } catch {
      setErro({ text: "Sem conexão. Confira sua internet e tente de novo." }); setPending(null);
    }
  }

  async function comSenha(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErro(null);
    if (!emailOk(cleanEmail)) return setErro({ text: "Confira o e-mail digitado.", field: "email" });
    const difere = conferirEmails(email, email2);
    if (difere) return setErro({ text: difere, field: "email2" });
    const v = validarSenhaCadastro(senha, cleanEmail);
    if (v) return setErro({ text: v, field: "senha" });
    if (!aceite) return setErro({ text: "Para criar a conta, aceite os termos de uso e a política de privacidade." });
    if (!captchaOk) return setErro({ text: "Confirme a verificação anti-robô." });
    if (website) { setEnviado(cleanEmail); return; } // robô: finge que deu certo
    setPending("senha");
    guardarAceite();
    try {
      // Aceite e origem da visita ficam neste navegador e vão no primeiro acesso: o servidor não confia em dados
      // gravados na conta no cadastro, que qualquer pessoa poderia preencher com o e-mail de outra.
      // `destino` só é usado no link de e-mail, se o Confirm email ainda estiver ligado no painel (transição).
      const r = await comPrazo((async () => criarConta({
        email, email2, senha, aceite, website, destino,
        altcha: await pegarAltcha(), captchaToken: takeCaptcha() ?? null,
      }))());
      if (!r.ok) { setPending(null); return setErro(r.campo ? { text: r.error, field: r.campo } : { text: r.error }); }
      // E-mail já cadastrado volta sem erro e sem identidades (resposta neutra): não conta como lead.
      if (r.novo) track("Lead", { method: "email" });
      // Confirm email desligado no Supabase: já volta com sessão e segue para o primeiro acesso (ou o convite).
      if (r.sessao) { window.location.assign(destino); return; }
      // Sem sessão: e-mail que já tem conta (resposta neutra) ou Confirm email ainda ligado. Mensagem serve aos dois.
      setPending(null); setSenha(""); setEnviado(cleanEmail); setCooldown(RESEND_SECONDS);
    } catch {
      setPending(null);
      setErro({ text: "A conexão está lenta. Tente de novo em instantes." });
    }
  }

  async function reenviar() {
    if (!enviado || busy || cooldown > 0) return;
    if (!captchaOk) return setErro({ text: "Confirme a verificação anti-robô." });
    setErro(null); setPending("resend");
    try {
      const r = await comPrazo((async () => reenviarConfirmacao({ email: enviado, next: destino, altcha: await pegarAltcha(), captchaToken: takeCaptcha() ?? null }))());
      if (!r.ok) { setPending(null); return setErro({ text: r.error }); }
    } catch { /* resposta neutra */ }
    setPending(null); setCooldown(RESEND_SECONDS);
  }

  const convite = destino.startsWith("/convite/");
  const spin = <Loader2 className="size-4 animate-spin" aria-hidden />;
  const entrar = destino.startsWith(DESTINO_CADASTRO) ? "/entrar" : `/entrar?next=${encodeURIComponent(destino)}`;
  const captchaBox = (
    <>
      <Altcha controle={altcha} />
      {needCaptcha && <Turnstile onToken={setCaptcha} resetKey={captchaReset} onError={() => setErro({ text: "A verificação anti-robô não carregou. Recarregue a página." })} />}
    </>
  );

  if (enviado) {
    return (
      <div className="space-y-5">
        <MailCheck className="size-10 text-brand-700" aria-hidden />
        <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.03em] text-ink">Quase lá</h1>
        <p role="status" className="text-body text-ink-2">Se <strong>{enviado}</strong> já tem conta no Advogando, <Link href={entrar} className="font-semibold underline">entre com a sua senha</Link> ou use “Esqueci a senha”. Se o cadastro é novo, confira o seu e-mail: pode ter chegado um link para continuar.</p>
        <p className="text-small text-muted">Não chegou em alguns minutos? Confira o spam ou peça o link de novo.</p>
        {erro && <p role="alert" className="rounded-lg border border-danger/25 bg-danger-50 px-4 py-3 text-small text-danger">{erro.text}</p>}
        {captchaBox}
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={reenviar} disabled={busy || cooldown > 0 || !captchaOk} className="btn-ghost px-5 py-3">
            {pending === "resend" ? <>{spin} Enviando…</> : cooldown > 0 ? `Reenviar em ${cooldown}s` : "Enviar o link de novo"}
          </button>
          <button type="button" onClick={() => { setEnviado(null); setErro(null); }} className="btn-link">Usar outro e-mail</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.03em] text-ink sm:text-[2.75rem]">Crie sua conta</h1>
      <p className="mt-3 text-body text-ink-2">{convite ? "Use o e-mail que recebeu o convite (conta do Google ou e-mail e senha). Depois você entra direto na equipe: sem plano e sem cartão." : "Use a conta do Google ou e-mail e senha. Depois você escolhe o plano, cadastra o cartão (nada é cobrado hoje) e informa o escritório e a OAB."}</p>

      {erro && <p role="alert" className="mt-5 rounded-lg border border-danger/25 bg-danger-50 px-4 py-3 text-small text-danger">{erro.text}</p>}

      <label className="mt-6 flex items-start gap-3 rounded-lg border border-line-strong/50 bg-sheet p-4 text-small text-ink-2">
        <input type="checkbox" className="mt-1" checked={aceite} onChange={(e) => { setAceite(e.target.checked); setErro(null); }} />
        <span>Li e aceito os <Link href="/termos" target="_blank" rel="noopener" className="font-semibold underline">termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="font-semibold underline">política de privacidade</Link>.</span>
      </label>

      <div className="mt-5 space-y-4">
        <button type="button" onClick={google} disabled={busy} aria-busy={pending === "google"} className="btn-primary w-full py-3.5 text-base">
          {pending === "google" ? spin : <GoogleIcon />}{pending === "google" ? "Abrindo o Google…" : "Continuar com o Google"}
        </button>
        <Ou />
        <form onSubmit={comSenha} className="space-y-4" noValidate>
          <div>
            <label className="label" htmlFor="email">E-mail</label>
            <input id="email" type="email" autoComplete="email" aria-describedby={descrito("email", "email-dica")} aria-invalid={erro?.field === "email"} className="input" value={email} disabled={busy} onChange={(e) => { setEmail(e.target.value); setErro(null); }} />
            {erroCampo("email")}
            <p id="email-dica" className="hint" aria-live="polite">
              {emailFix
                ? <>Você quis dizer <button type="button" className="font-semibold text-ink underline" onClick={() => setEmail(emailFix)}>{emailFix}</button>?</>
                : "Use um e-mail que você acessa: é por ele que você recupera a senha."}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="email2">Confirme o e-mail</label>
            <input id="email2" type="email" autoComplete="off" aria-describedby={descrito("email2", "email2-dica")} aria-invalid={erro?.field === "email2" || email2Diferente} className="input" value={email2} disabled={busy} onChange={(e) => { setEmail2(e.target.value); setErro(null); }} />
            {erroCampo("email2")}
            <p id="email2-dica" className={`hint ${email2Diferente ? "text-danger" : ""}`} aria-live="polite">
              {email2Diferente ? "Os dois e-mails ainda não são iguais." : "Digite o mesmo e-mail de novo, para evitar erro de digitação."}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="senha">Crie uma senha</label>
            <div className="relative">
              <input id="senha" type={ver ? "text" : "password"} autoComplete="new-password" maxLength={SENHA_MAX} aria-describedby={descrito("senha", "senha-regras")} aria-invalid={erro?.field === "senha"} className="input pr-11" value={senha} disabled={busy} onChange={(e) => setSenha(e.target.value)} />
              <button type="button" onClick={() => setVer((x) => !x)} className="absolute right-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink" aria-label={ver ? "Esconder senha" : "Mostrar senha"} aria-pressed={ver}>
                {ver ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </button>
            </div>
            {erroCampo("senha")}
            <ul id="senha-regras" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small" aria-label="Requisitos da senha">
              {regras.map((r) => (
                <li key={r.id} className={`inline-flex items-center gap-1.5 ${r.ok ? "text-brand-700" : "text-muted"}`}>
                  {r.ok ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />}{r.texto}<span className="sr-only">{r.ok ? " (ok)" : " (falta)"}</span>
                </li>
              ))}
            </ul>
          </div>
          <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
          {captchaBox}
          <button disabled={busy || !captchaOk} aria-busy={pending === "senha"} className="btn-ghost w-full py-3.5 text-base">{pending === "senha" ? <>{spin} Criando a conta…</> : "Criar conta com e-mail"}</button>
        </form>
      </div>
      <p className="mt-6 text-center text-small text-muted">Já tem conta? <Link href={entrar} className="font-semibold text-ink underline">Entrar</Link></p>
    </div>
  );
}
