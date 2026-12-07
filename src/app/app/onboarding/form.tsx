"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { CidadeUf, type CidadeUfValor } from "@/components/cidade-uf";
import { carregarMunicipios } from "@/lib/municipios";
import { PLANS, UFS, EXTRA_OAB_CENTS, EXTRA_OAB_PLAN, allowsExtraOabs, planTotalCents, preco as brl, type PlanCode } from "@/lib/plans";
import { ACEITE_KEY, LEAD_GOOGLE_KEY, UTM_KEY, aceiteGuardadoValido, filtrarUtm, mascaraTelefone, separarOab, telefoneOk } from "@/lib/cadastro";
import { track } from "@/components/tracking";
import { OabTitular } from "@/components/oab-titular";
import { SITE } from "@/lib/site";

type Defaults = { fullName: string; phone: string; roleType: string; plan: PlanCode };
type Campo = "pessoa" | "office" | "oab" | "plano" | "termos";

/** Lê o aceite e a origem da visita guardados em /comecar (mesmo navegador; o aceite vale por 7 dias). */
function lerGuardado(): { aceiteEm: string | null; utm: Record<string, string> } {
  let aceiteEm: string | null = null;
  let utm: Record<string, string> = {};
  try { aceiteEm = aceiteGuardadoValido(JSON.parse(localStorage.getItem(ACEITE_KEY) ?? "null"), Date.now()); } catch { /* ok */ }
  try { utm = filtrarUtm(JSON.parse(localStorage.getItem(UTM_KEY) ?? "{}")); } catch { /* ok */ }
  return { aceiteEm, utm };
}

/** Primeiro acesso em uma tela. Depois segue para o cartão do teste em Escritório › Plano. */
export function OnboardingForm({ defaults }: { email: string; defaults: Defaults }) {
  const router = useRouter();
  const [fullName, setFullName] = useState(defaults.fullName);
  const [phone, setPhone] = useState(mascaraTelefone(defaults.phone));
  const [roleType, setRoleType] = useState(defaults.roleType);
  const [officeName, setOfficeName] = useState("");
  const [cid, setCid] = useState<CidadeUfValor>({ cidade: "", uf: "", confirmado: false });
  const [oabUf, setOabUf] = useState("");
  const [oabNumber, setOabNumber] = useState("");
  const [oabPronta, setOabPronta] = useState(false);
  const [plan, setPlan] = useState<PlanCode>(defaults.plan);
  const [extraOabs, setExtraOabs] = useState(0);
  const [marketing, setMarketing] = useState(false);
  const [aceite, setAceite] = useState(false);
  const guardado = useRef<{ aceiteEm: string | null; utm: Record<string, string> }>({ aceiteEm: null, utm: {} });
  const [aceiteGuardado, setAceiteGuardado] = useState(false);
  // OAB que já teve o teste grátis em outra conta: aviso do servidor e concordância com a cobrança na hora.
  const [avisoTeste, setAvisoTeste] = useState<string | null>(null);
  const [aceitaCobranca, setAceitaCobranca] = useState(false);
  useEffect(() => { setAvisoTeste(null); setAceitaCobranca(false); }, [oabUf, oabNumber, plan, extraOabs]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; campo?: Campo } | null>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    guardado.current = lerGuardado();
    setAceiteGuardado(!!guardado.current.aceiteEm);
    // Conta nova criada pelo Google em /comecar: o "Lead" sai aqui (quem já tinha escritório não chega a esta tela).
    try {
      if (localStorage.getItem(LEAD_GOOGLE_KEY)) { localStorage.removeItem(LEAD_GOOGLE_KEY); track("Lead", { method: "google" }); }
    } catch { /* ok */ }
  }, []);
  useEffect(() => { if (err) erroRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [err]);

  // Aceite marcado em /comecar neste navegador; senão (ex.: criou a conta em outro aparelho ou navegador), marca aqui.
  const precisaAceite = !aceiteGuardado;

  async function cidadeFinal(): Promise<string | null> {
    const c = cid.cidade.trim();
    if (c.length < 2) return null;
    if (cid.confirmado && cid.uf) return `${c}/${cid.uf}`;
    // Sem a lista do IBGE (falhou ao carregar) não dá para confirmar: aceita a cidade com a UF escolhida.
    const lista = await carregarMunicipios().catch(() => []);
    if (lista.length || !cid.uf) return null;
    return `${c}/${cid.uf}`;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const nome = fullName.replace(/\s+/g, " ").trim();
    if (nome.length < 2) return setErr({ text: "Informe seu nome.", campo: "pessoa" });
    if (!telefoneOk(phone)) return setErr({ text: "Informe o celular com DDD, ex.: (11) 91234-5678.", campo: "pessoa" });
    if (!roleType) return setErr({ text: "Conte se você é advogado(a).", campo: "pessoa" });
    if (officeName.trim().length < 2) return setErr({ text: "Informe o nome do escritório (pelo menos 2 letras).", campo: "office" });
    const city = await cidadeFinal();
    if (!city) return setErr({ text: "Escolha a cidade na lista para confirmar o estado.", campo: "office" });
    if (!oabUf) return setErr({ text: "Escolha a UF da OAB.", campo: "oab" });
    if (!oabNumber.trim()) return setErr({ text: "Informe o número da OAB.", campo: "oab" });
    if (!oabPronta) return setErr({ text: "Confira a OAB: marque que o nome do titular mostrado é o certo (ou aguarde a conferência terminar).", campo: "oab" });
    if (avisoTeste && !aceitaCobranca) return setErr({ text: "Esta OAB já teve o teste grátis. Para continuar com ela, marque que concorda com a cobrança na hora.", campo: "oab" });
    if (precisaAceite && !aceite) return setErr({ text: "Para continuar, aceite os termos de uso e a política de privacidade.", campo: "termos" });

    setBusy(true); setErr(null);
    let ok = false;
    try {
      const r = await fetch("/api/onboarding", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: nome, phone, roleType, officeName: officeName.trim(), city, oabUf, oabNumber: oabNumber.trim(),
          plan, extraOabs: allowsExtraOabs(plan) ? extraOabs : 0, marketing,
          acceptTerms: precisaAceite ? aceite : !!guardado.current.aceiteEm,
          ...(guardado.current.aceiteEm ? { aceiteEm: guardado.current.aceiteEm } : {}),
          utm: guardado.current.utm, cobrarAgora: !!avisoTeste && aceitaCobranca,
        }),
      });
      const j = await r.json().catch(() => ({})) as { error?: string; code?: string; field?: Campo; trialEligible?: boolean; blocked?: boolean };
      if (r.status === 401) { setErr({ text: "Sua sessão expirou. Entre novamente." }); router.replace("/entrar?next=/app/onboarding"); return; }
      if (j.blocked) { router.replace("/entrar?bloqueado=1"); return; }
      if (r.status === 409 && j.code === "oab_teste_usado" && j.error) { setAvisoTeste(j.error); setAceitaCobranca(false); return; }
      if (!r.ok) return setErr({ text: j.error ?? "Não foi possível concluir. Tente de novo.", campo: j.field });
      ok = true;
      try { localStorage.removeItem(ACEITE_KEY); localStorage.removeItem(UTM_KEY); } catch { /* ok */ }
      track("CompleteRegistration", { plan, trial: j.trialEligible });
      // Com teste: os 7 dias só começam quando o cartão é cadastrado em Escritório › Plano.
      router.replace(j.trialEligible === false ? "/app/escritorio?parte=plano&semteste=1" : "/app/escritorio?parte=plano#trocar-plano");
    } catch {
      setErr({ text: "Sem conexão. Confira sua internet e tente de novo." });
    } finally {
      if (!ok) setBusy(false); // em caso de sucesso, mantém o botão travado até a próxima tela abrir
    }
  }

  const erroEm = (c: Campo) => err?.campo === c ? <p ref={erroRef} role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err.text}</p> : null;

  return (
    <form onSubmit={submit} noValidate className="card mt-6 space-y-7 p-6 sm:p-7">
      <fieldset className="space-y-4">
        <legend className="mb-1 text-heading text-ink">Sobre você</legend>
        <div>
          <label className="label" htmlFor="fullName">Seu nome</label>
          <input id="fullName" className="input" required autoComplete="name" maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ex.: Maria Souza" />
        </div>
        <div>
          <label className="label" htmlFor="phone">Celular com DDD</label>
          <input id="phone" className="input" required inputMode="tel" autoComplete="tel" maxLength={15} aria-describedby="phone-h" placeholder="(11) 91234-5678" value={phone} onChange={(e) => setPhone(mascaraTelefone(e.target.value))} />
          <p id="phone-h" className="hint">Usamos só para ajudar no começo, se você precisar.</p>
        </div>
        <div role="radiogroup" aria-labelledby="role-l">
          <p id="role-l" className="label">Você é advogado(a)?</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {([["advogado", "Sim"], ["escritorio", "Trabalho num escritório"], ["nao_advogado", "Não"]] as const).map(([v, l]) => (
              <label key={v} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-ui transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${roleType === v ? "border-brand bg-brand-50" : "border-line-strong/50 bg-sheet hover:bg-sunken"}`}>
                <input type="radio" name="roleType" checked={roleType === v} onChange={() => setRoleType(v)} className="accent-[var(--color-brand-600)]" />{l}
              </label>
            ))}
          </div>
          {roleType === "nao_advogado" && (
            <p className="mt-2 rounded-lg border border-info/20 bg-info-50 p-3 text-small text-ink-2">
              O {SITE.name} acompanha publicações pela OAB: informe abaixo a OAB do advogado do escritório. Se quer só calcular um prazo, use a <Link href="/calculadora-de-prazo-processual" className="font-semibold underline">calculadora grátis</Link>.
            </p>
          )}
        </div>
        {erroEm("pessoa")}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-heading text-ink">Escritório</legend>
        <div>
          <label className="label" htmlFor="office">Nome do escritório</label>
          <input id="office" className="input" aria-describedby="office-h" required autoComplete="organization" minLength={2} maxLength={120} value={officeName} onChange={(e) => setOfficeName(e.target.value)} placeholder="Ex.: Souza Advocacia" />
          <p id="office-h" className="hint">Se atua sozinho, pode usar o seu nome.</p>
        </div>
        <CidadeUf id="city" label="Cidade do escritório" required onChange={setCid} />
        {erroEm("office")}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-heading text-ink">OAB que vamos monitorar</legend>
        <p className="text-sm text-ink-2">Buscamos as publicações dela no DJEN. Pode ser a OAB de outro advogado do escritório: mostramos o titular para você confirmar.</p>
        <div className="grid grid-cols-[110px_1fr] gap-3">
          <div>
            <label className="label" htmlFor="uf">UF</label>
            <select id="uf" className="input" required value={oabUf} onChange={(e) => setOabUf(e.target.value)}>
              <option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="num">Número da OAB</label>
            <input id="num" className="input mono" required inputMode="numeric" maxLength={16} value={oabNumber} placeholder="123456"
              onChange={(e) => { const { uf, number } = separarOab(e.target.value); if (uf) setOabUf(uf); setOabNumber(number); }} />
          </div>
        </div>
        <OabTitular uf={oabUf} numero={oabNumber} onChange={setOabPronta} />
        {avisoTeste && (
          <div role="alert" className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
            <p>{avisoTeste}</p>
            <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={aceitaCobranca} onChange={(e) => setAceitaCobranca(e.target.checked)} />
              <span>Concordo em começar sem o teste grátis, com o plano cobrado na hora no cartão de crédito.</span>
            </label>
          </div>
        )}
        {erroEm("oab")}
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-heading text-ink">Plano</legend>
        <p className="mb-3 text-sm text-ink-2">Nada é cobrado agora. No próximo passo você cadastra o cartão: a primeira cobrança é só no 8º dia. Dá para trocar de plano depois.</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {Object.values(PLANS).map((p) => (
            <label key={p.code} className={`relative cursor-pointer rounded-[14px] border p-4 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${plan === p.code ? "border-ink bg-sheet ring-1 ring-ink" : "border-line-strong/50 bg-sheet hover:bg-sunken"}`}>
              <input type="radio" name="plan" className="sr-only" checked={plan === p.code} onChange={() => setPlan(p.code)} />
              {plan === p.code && <span aria-hidden className="absolute right-3 top-3 grid size-6 place-items-center rounded-full bg-ink text-sheet"><Check className="size-3.5" /></span>}
              <span className="flex items-center gap-2 pr-8 text-ui font-semibold text-ink">{p.name}{p.recommended && <span className="badge border-brand/30 bg-brand-50 font-sans text-brand-700">Recomendado</span>}</span>
              <span className="mt-1 block font-display text-2xl font-semibold tabular-nums text-ink">{brl(p.priceCents)}<span className="ml-0.5 font-sans text-caption font-normal text-muted">/mês</span></span>
              <span className="mt-0.5 block text-caption text-muted">{p.oabs === 1 ? "1 OAB monitorada" : `Até ${p.oabs} OABs monitoradas`}. Usuários ilimitados.</span>
            </label>
          ))}
        </div>
        {allowsExtraOabs(plan) && (
          <div className="mt-3 rounded-[12px] border border-line p-4">
            <label className="label" htmlFor="extra">OABs além das 10 do plano {PLANS[EXTRA_OAB_PLAN].name}</label>
            <input id="extra" type="number" min={0} max={90} inputMode="numeric" className="input tabular" value={extraOabs} onChange={(e) => setExtraOabs(Math.max(0, Math.min(90, Number(e.target.value) || 0)))} />
            <p className="hint">{brl(EXTRA_OAB_CENTS)}/mês cada. Deixe 0 se não precisar. Total a partir do 8º dia: {brl(planTotalCents(plan, extraOabs))}/mês.</p>
          </div>
        )}
        <div className="mt-3">{erroEm("plano")}</div>
      </fieldset>

      <div className="space-y-3 text-small text-ink-2">
        <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
          <span>Quero receber novidades do {SITE.name} por e-mail e WhatsApp. <span className="text-muted">Opcional; dá para sair quando quiser.</span></span></label>
        {precisaAceite && (
          <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
            <span>Li e aceito os <Link href="/termos" target="_blank" rel="noopener" className="font-semibold underline">termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="font-semibold underline">política de privacidade</Link>.</span></label>
        )}
        {erroEm("termos")}
      </div>

      {err && !err.campo && <p ref={erroRef} role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err.text}</p>}
      <button className="btn-brand w-full py-3" disabled={busy} aria-busy={busy}>{busy ? "Conferindo a OAB…" : avisoTeste ? "Concordo e continuar" : "Continuar para o cartão"}</button>
      {!avisoTeste && <p className="text-center text-caption text-muted">Você não paga nada hoje. Cancele em 1 clique antes do 8º dia e nada é cobrado.</p>}
    </form>
  );
}
