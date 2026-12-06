"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { PLANS, UFS, preco as brl, EXTRA_OAB_CENTS, TRIAL_RULE, normalizePlan, allowsExtraOabs, planTotalCents, EXTRA_OAB_PLAN, type PlanCode } from "@/lib/plans";
import { OabTitular } from "@/components/oab-titular";
import { track } from "@/components/tracking";
import { SITE } from "@/lib/site";

/** Traduz mensagens técnicas (em inglês) que a API possa devolver. */
function traduzErro(msg: string | undefined): string {
  if (!msg) return "Algo deu errado. Tente de novo.";
  if (/origem inv[aá]lida/i.test(msg)) return "Não conseguimos enviar por este endereço. Recarregue a página e tente de novo.";
  if (/invalid email/i.test(msg)) return "Confira o e-mail digitado.";
  if (/string must contain at least/i.test(msg)) return "Algum campo ficou curto demais. Confira nome, celular e OAB.";
  if (/string must contain at most/i.test(msg)) return "Algum campo passou do tamanho permitido.";
  if (/\brequired\b|\bexpected\b/i.test(msg)) return "Preencha todos os campos obrigatórios.";
  if (/\b(invalid|forbidden|failed)\b/i.test(msg)) return "Não conseguimos validar os dados. Confira e tente de novo.";
  return msg;
}

const DOMINIOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmail.com.br": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com", "gmail.co": "gmail.com",
  "hotmal.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmail.co": "hotmail.com", "outlok.com": "outlook.com", "outlook.co": "outlook.com",
  "yaho.com": "yahoo.com", "yahoo.com.b": "yahoo.com.br", "uol.com": "uol.com.br", "bol.com": "bol.com.br",
};

/** Sugere correção de domínio digitado errado ("você quis dizer ...?"). */
function sugestaoEmail(email: string): string | null {
  const m = email.trim().toLowerCase().match(/^([^@\s]+)@([^@\s]+)$/);
  if (!m) return null;
  const fix = DOMINIOS[m[2]];
  return fix ? `${m[1]}@${fix}` : null;
}

const isUf = (v: string) => (UFS as readonly string[]).includes(v);

/** Aceita colar "SP 123456", "SP-123456" ou "123456/SP": separa a UF do número. */
function parseOab(value: string): { uf?: string; number: string } {
  const raw = value.toUpperCase();
  let rest = raw;
  let uf: string | undefined;
  const pre = raw.match(/^\s*([A-Z]{2})[\s\-/:]*(?=\d)/);
  if (pre && isUf(pre[1])) { uf = pre[1]; rest = raw.slice(pre[0].length); }
  else {
    const suf = raw.match(/[\s\-/]+([A-Z]{2})\s*$/);
    if (suf && isUf(suf[1]) && suf.index !== undefined) { uf = suf[1]; rest = raw.slice(0, suf.index); }
  }
  return { uf, number: rest.replace(/[^0-9ABENP]/g, "").slice(0, 10) };
}

/** Máscara de telefone: fixo (10 dígitos) "(11) 3234-5678"; celular (11 dígitos) "(11) 91234-5678". */
const maskPhone = (v: string) => {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

/** Mesma regra do servidor: DDD + celular (9 + 8 dígitos) ou fixo (8 dígitos começando de 2 a 8). */
const phoneOk = (v: string) => /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(v.replace(/\D/g, ""));

export function SignupWizard() {
  const sp = useSearchParams();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const planoParam = sp.get("plano");
  const [form, setForm] = useState({
    name: "", email: "", phone: "", roleType: "" as "" | "advogado" | "escritorio" | "nao_advogado", website: "",
    plan: normalizePlan(planoParam) as PlanCode, // aceita ?plano= antigo (mesa, sala, andar, sede)
    extraOabs: 0, oabUf: "", oabNumber: "", officeName: "", acceptTerms: false, marketing: false,
  });
  const [result, setResult] = useState<{ trialEligible: boolean; oabTesteUsado: boolean; email: string } | null>(null);
  const [oabPronta, setOabPronta] = useState(false);
  // OAB que já teve o teste grátis em outra conta: aviso do servidor e concordância com a cobrança na hora.
  const [avisoTeste, setAvisoTeste] = useState<string | null>(null);
  const [aceitaCobranca, setAceitaCobranca] = useState(false);
  useEffect(() => { setAvisoTeste(null); setAceitaCobranca(false); }, [form.oabUf, form.oabNumber, form.plan, form.extraOabs]);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const emailFix = sugestaoEmail(form.email);

  async function submit(payload: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      let d: { error?: string; code?: string; trialEligible?: boolean; oabTesteUsado?: boolean; email?: string } = {};
      try { d = await r.json(); } catch { /* resposta sem JSON */ }
      if (r.status === 409 && d.code === "oab_teste_usado" && d.error) { setAvisoTeste(d.error); setAceitaCobranca(false); return null; }
      if (!r.ok) { setError(traduzErro(d.error)); return null; }
      return d;
    } catch { setError("Sem conexão. Confira sua internet e tente de novo."); return null; } finally { setBusy(false); }
  }

  async function next1(e: React.FormEvent) {
    e.preventDefault();
    if (!form.roleType) return setError("Conte se você é advogado(a).");
    if (!phoneOk(form.phone)) return setError("Informe o telefone com DDD, ex.: (11) 91234-5678.");
    const utm = Object.fromEntries([...sp.entries()].filter(([k]) => /^(utm_|gclid|fbclid|parceiro)/.test(k)));
    const d = await submit({ step: 1, name: form.name, email: form.email, phone: form.phone, roleType: form.roleType, website: form.website, utm });
    if (d) { track("Lead", { plan: form.plan }); setStep(2); }
  }

  async function next2(e: React.FormEvent) {
    e.preventDefault();
    if (!form.acceptTerms) return setError("Para continuar, aceite os termos de uso e a política de privacidade.");
    if (!oabPronta) return setError("Confira a OAB: marque que o nome do titular mostrado é o certo (ou aguarde a conferência terminar).");
    if (avisoTeste && !aceitaCobranca) return setError("Esta OAB já teve o teste grátis. Para continuar com ela, marque que concorda com a cobrança na hora.");
    const d = await submit({ step: 2, plan: form.plan, extraOabs: form.extraOabs, oabUf: form.oabUf, oabNumber: form.oabNumber, officeName: form.officeName, acceptTerms: true, marketing: form.marketing, cobrarAgora: !!avisoTeste && aceitaCobranca });
    if (d) {
      track("CompleteRegistration", { plan: form.plan });
      const email = d.email ?? form.email;
      try { sessionStorage.setItem("adv-login-email", email); } catch { /* ok */ }
      setResult({ trialEligible: !!d.trialEligible, oabTesteUsado: !!d.oabTesteUsado, email }); setStep(3);
    }
  }

  const steps = ["Seus dados", "Plano e OAB", "Criar acesso"];

  return (
    <div>
      <p className="overline-rule text-overline text-muted" aria-live="polite">Etapa {step} de 3</p>
      <ol aria-label="Etapas do cadastro" className="mt-4 flex flex-wrap gap-4 border-b border-line pb-5">
        {steps.map((s, i) => (
          <li key={s} aria-current={step === i + 1 ? "step" : undefined} className={`flex items-center gap-2 text-ui ${step === i + 1 ? "font-semibold text-ink" : "font-normal text-muted"}`}>
            <span aria-hidden className={`grid size-7 place-items-center rounded-full border text-caption font-semibold tabular ${step > i + 1 ? "border-brand-600 bg-brand-50 text-brand-700" : step === i + 1 ? "border-ink bg-ink text-sheet" : "border-line-strong/60"}`}>
              {step > i + 1 ? <Check className="size-3.5" /> : i + 1}
            </span>{s}
          </li>
        ))}
      </ol>

      {error && <p role="alert" className="mt-5 rounded-lg border border-danger/25 bg-danger-50 px-4 py-3 text-small text-danger">{error}</p>}

      {step === 1 && (
        <form onSubmit={next1} className="mt-8 space-y-5">
          <div>
            <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.03em] text-ink sm:text-[2.75rem]">Comece seus<br /><em className="font-serif font-medium italic text-brand-700">7 dias grátis.</em></h1>
            <p className="mt-3 text-body text-ink-2">{TRIAL_RULE} Você entra com o e-mail do cadastro.</p>
          </div>
          <div><label className="label" htmlFor="name">Seu nome *</label><input id="name" required minLength={2} autoComplete="name" className="input" value={form.name} onChange={(e) => set("name", e.target.value)} /></div>
          <div>
            <label className="label" htmlFor="email">E-mail *</label>
            <input id="email" type="email" required autoComplete="email" aria-describedby="email-dica" className="input" value={form.email} onChange={(e) => set("email", e.target.value)} />
            {emailFix ? (
              <p id="email-dica" className="hint" aria-live="polite">
                Você quis dizer{" "}
                <button type="button" className="font-semibold text-ink underline" onClick={() => set("email", emailFix)}>{emailFix}</button>?
              </p>
            ) : <p id="email-dica" className="hint">É com este e-mail que você vai entrar.</p>}
          </div>
          <div>
            <label className="label" htmlFor="phone">Celular ou telefone com DDD *</label>
            <input id="phone" required inputMode="tel" maxLength={15} autoComplete="tel" aria-describedby="phone-dica" placeholder="(11) 91234-5678" className="input" value={form.phone} onChange={(e) => set("phone", maskPhone(e.target.value))} />
            <p id="phone-dica" className="hint">Usamos só para ajudar no começo, se você precisar.</p>
          </div>
          {/* honeypot anti-robô */}
          <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={form.website} onChange={(e) => set("website", e.target.value)} name="website" />
          <fieldset>
            <legend className="label">Você é advogado(a)? *</legend>
            <div className="space-y-2">
              {([["advogado", "Sim, sou advogado(a)"], ["escritorio", "Trabalho num escritório de advocacia"], ["nao_advogado", "Não sou advogado(a)"]] as const).map(([v, l]) => (
                <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-ui transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${form.roleType === v ? "border-brand bg-brand-50" : "border-line-strong/50 bg-sheet hover:bg-sunken"}`}>
                  <input type="radio" name="roleType" checked={form.roleType === v} onChange={() => set("roleType", v)} className="accent-[var(--color-brand-600)]" />{l}
                </label>
              ))}
            </div>
            {form.roleType === "nao_advogado" && (
              <p className="mt-3 rounded-lg border border-info/20 bg-info-50 p-3.5 text-small text-ink-2">
                O {SITE.name} é feito para escritórios de advocacia: ele acompanha publicações pela OAB. Se você quer indicar a ferramenta para um advogado, compartilhe o endereço do site. Se quer só calcular um prazo, use a <Link href="/calculadora-de-prazo-processual" className="font-semibold underline">calculadora grátis</Link>.
              </p>
            )}
          </fieldset>
          <p className="text-caption text-muted">Veja como usamos seus dados na <Link href="/privacidade" className="underline" target="_blank" rel="noopener">Política de privacidade</Link> (abre em nova aba).</p>
          <button disabled={busy} className="btn-primary w-full py-3.5 text-base">{busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Enviando…</> : "Continuar"}</button>
          <p className="text-center text-small text-muted">Já tem conta? <Link href="/entrar" className="font-semibold text-ink underline">Entrar</Link></p>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={next2} className="mt-8 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-title text-ink">Escolha o plano e informe a OAB</h1>
              <p className="mt-2 text-body text-ink-2">Falta pouco. Nada é cobrado agora. O cartão é pedido no app, depois de criar o acesso; a primeira cobrança é só no 8º dia. Lá você escolhe pagar por mês ou por ano (2 meses grátis).</p>
              <p className="mt-2 text-caption text-muted">Seus dados: {form.name} · {form.email} · <span className="tabular">{form.phone}</span></p>
            </div>
            <button type="button" onClick={() => { setError(null); setStep(1); }} className="btn-link shrink-0">← Voltar</button>
          </div>

          <fieldset>
            <legend className="mb-3 text-heading text-ink">Escolha o plano</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.values(PLANS).map((p) => (
                <label key={p.code} className={`relative cursor-pointer rounded-[14px] border p-5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${form.plan === p.code ? "border-ink bg-sheet ring-1 ring-ink" : "border-line-strong/50 bg-sheet hover:bg-sunken"}`}>
                  <input type="radio" name="plan" className="sr-only" checked={form.plan === p.code} onChange={() => set("plan", p.code)} />
                  {form.plan === p.code && <span aria-hidden className="absolute right-3 top-3 grid size-6 place-items-center rounded-full bg-ink text-sheet"><Check className="size-3.5" /></span>}
                  <span className="flex items-center gap-2 pr-8 text-heading text-ink">{p.name}{p.recommended && <span className="badge border-brand/30 bg-brand-50 font-sans text-brand-700">Recomendado</span>}</span>
                  <span className="mt-2 block font-display text-3xl font-semibold tabular-nums text-ink">{brl(p.priceCents)}<span className="ml-0.5 font-sans text-caption font-normal text-muted">/mês</span></span>
                  <span className="mt-2 block text-ui text-ink">{p.oabs === 1 ? "1 OAB monitorada" : `Até ${p.oabs} OABs monitoradas`}</span>
                  <span className="mt-0.5 block text-caption text-muted">{p.tagline} Usuários ilimitados.</span>
                </label>
              ))}
            </div>
            {allowsExtraOabs(form.plan) && (
              <div className="card mt-3 p-4">
                <label className="label" htmlFor="extra">OABs além das 10 do plano {PLANS[EXTRA_OAB_PLAN].name}</label>
                <input id="extra" type="number" min={0} max={90} inputMode="numeric" className="input tabular" value={form.extraOabs} onChange={(e) => set("extraOabs", Math.max(0, Math.min(90, Number(e.target.value) || 0)))} />
                <p className="hint">{brl(EXTRA_OAB_CENTS)}/mês cada. Deixe 0 se não precisar. Total a partir do 8º dia: {brl(planTotalCents(form.plan, form.extraOabs))}/mês.</p>
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-3 text-heading text-ink">OAB que vamos acompanhar</legend>
            <div className="grid grid-cols-[110px_1fr] gap-3">
              <div>
                <label className="label" htmlFor="uf">UF *</label>
                <select id="uf" required className="input" value={form.oabUf} onChange={(e) => set("oabUf", e.target.value)}>
                  <option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="oab">Número *</label>
                <input
                  id="oab" required inputMode="numeric" maxLength={16} aria-describedby="oab-dica" className="input mono" value={form.oabNumber}
                  onChange={(e) => {
                    const { uf, number } = parseOab(e.target.value);
                    if (uf) set("oabUf", uf);
                    set("oabNumber", number);
                  }}
                />
              </div>
            </div>
            <p id="oab-dica" className="hint">É a OAB que vamos acompanhar no DJEN. Pode colar no formato &quot;SP 123456&quot;. Não precisa estar no seu nome: mostramos o titular para você confirmar.</p>
            <OabTitular uf={form.oabUf} numero={form.oabNumber} onChange={setOabPronta} className="mt-3" />
            {avisoTeste && (
              <div role="alert" className="mt-3 rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
                <p>{avisoTeste}</p>
                <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" required className="mt-0.5 size-4 shrink-0" checked={aceitaCobranca} onChange={(e) => setAceitaCobranca(e.target.checked)} />
                  <span>Concordo em começar sem o teste grátis, com o plano cobrado na hora no cartão de crédito.</span>
                </label>
              </div>
            )}
          </fieldset>

          <div><label className="label" htmlFor="office">Nome do escritório (opcional)</label><input id="office" autoComplete="organization" className="input" value={form.officeName} onChange={(e) => set("officeName", e.target.value)} /></div>

          <div className="card space-y-3 p-4 text-small text-ink-2">
            <label className="flex items-start gap-3"><input type="checkbox" required className="mt-1" checked={form.acceptTerms} onChange={(e) => set("acceptTerms", e.target.checked)} />
              <span>Li e aceito os <Link href="/termos" target="_blank" rel="noopener" className="font-semibold underline">termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="font-semibold underline">política de privacidade</Link>. *</span></label>
            <hr className="border-line" />
            <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={form.marketing} onChange={(e) => set("marketing", e.target.checked)} />
              <span>Quero receber novidades e ofertas do {SITE.name} por e-mail e WhatsApp.<span className="mt-0.5 block text-caption text-muted">Opcional. Você pode sair a qualquer momento.</span></span></label>
          </div>

          <button disabled={busy} className="btn-primary w-full py-3.5 text-base">{busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Conferindo a OAB…</> : avisoTeste ? "Concordo e continuar" : "Iniciar meu teste grátis"}</button>
          {!avisoTeste && <p className="text-center text-caption text-muted">Você não paga nada hoje. Cancele em 1 clique antes do 8º dia e nada é cobrado.</p>}
        </form>
      )}

      {step === 3 && result && (
        <div className="mt-10 space-y-5">
          {result.trialEligible ? (
            <>
              <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.03em] text-ink sm:text-[2.75rem]">Cadastro feito.</h1>
              <p className="text-body text-ink-2">Último passo: criar o seu acesso. Entre com o e-mail <strong>{result.email}</strong> pelo Google ou peça, na próxima tela, um código de 6 dígitos para esse e-mail. Faça isso neste mesmo navegador para aproveitar os dados que você já preencheu.</p>
              <p className="text-body text-ink-2">Depois de configurar o escritório, cadastre o cartão em Escritório › Plano: os 7 dias grátis começam nessa hora e a primeira cobrança é só no 8º dia. Logo em seguida, buscamos suas publicações dos últimos 30 dias.</p>
            </>
          ) : (
            <>
              <h1 className="text-title text-ink">{result.oabTesteUsado ? "Cadastro feito, sem teste grátis." : "Você já usou o teste grátis."}</h1>
              <p className="text-body text-ink-2">{result.oabTesteUsado
                ? <>Último passo: criar o seu acesso com o e-mail <strong>{result.email}</strong>. Depois de configurar o escritório, cadastre o cartão em Escritório › Plano: o plano é cobrado na hora e a captura das publicações começa em seguida.</>
                : "Este e-mail já teve um teste grátis. Entre no app para assinar em Escritório › Plano e reativar a captura das suas publicações."}</p>
            </>
          )}
          <div className="flex flex-wrap gap-3">
            <Link href="/entrar?novo=1" className="btn-primary px-6 py-3">Criar meu acesso</Link>
            <Link href="/" className="btn-ghost px-6 py-3">Voltar ao site</Link>
          </div>
        </div>
      )}
    </div>
  );
}
