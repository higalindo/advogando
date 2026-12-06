"use client";
import { useEffect, useState } from "react";
import { CidadeUf, type CidadeUfValor } from "@/components/cidade-uf";
import { carregarMunicipios } from "@/lib/municipios";
import { SenhaForm } from "@/components/app/senha-form";
import { useRouter } from "next/navigation";
import { UFS } from "@/lib/plans";
import { track } from "@/components/tracking";
import { OabTitular } from "@/components/oab-titular";

export function OnboardingForm({ defaults, needName = false, email = "", temSenha = false }: { defaults: { officeName: string; oabUf: string; oabNumber: string }; needName?: boolean; email?: string; temSenha?: boolean }) {
  const [destino, setDestino] = useState<string | null>(null);
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [officeName, setOfficeName] = useState(defaults.officeName);
  // Cidade inteira (com UF e se foi confirmada na lista): voltar ao passo 1 mostra a mesma cidade, já confirmada.
  const [cid, setCid] = useState<CidadeUfValor>({ cidade: "", uf: "", confirmado: false });
  const [cidadeLivre, setCidadeLivre] = useState(false);
  // Como o escritório guarda: "Cidade/UF".
  const city = cid.cidade.trim() ? (cid.uf && (cid.confirmado || cidadeLivre) ? `${cid.cidade.trim()}/${cid.uf}` : cid.cidade.trim()) : "";
  const [askName, setAskName] = useState(needName);
  const [fullName, setFullName] = useState("");
  const [worksAlone, setWorksAlone] = useState<boolean | null>(null);
  const [oabUf, setOabUf] = useState(defaults.oabUf);
  const [oabNumber, setOabNumber] = useState(defaults.oabNumber);
  const [oabPronta, setOabPronta] = useState(false);
  // OAB que já teve o teste grátis em outra conta: aviso do servidor e concordância com a cobrança na hora.
  const [avisoTeste, setAvisoTeste] = useState<string | null>(null);
  const [aceitaCobranca, setAceitaCobranca] = useState(false);
  useEffect(() => { setAvisoTeste(null); setAceitaCobranca(false); }, [oabUf, oabNumber]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function step1(e: React.FormEvent) {
    e.preventDefault();
    const n = officeName.trim(), c = cid.cidade.trim();
    if (n.length < 2) return setErr("Informe o nome do escritório (pelo menos 2 letras).");
    if (c.length < 2) return setErr("Informe a cidade (pelo menos 2 letras).");
    if (!cid.confirmado) {
      // Sem a lista do IBGE (falhou ao carregar) não dá para confirmar: aceita a cidade com a UF escolhida.
      const lista = await carregarMunicipios().catch(() => []);
      if (lista.length || !cid.uf) return setErr("Escolha a cidade na lista para confirmar o estado.");
      setCidadeLivre(true);
    }
    const f = fullName.replace(/\s+/g, " ").trim();
    if (askName && (f.length < 5 || !f.includes(" "))) return setErr("Informe seu nome completo.");
    setOfficeName(n); setFullName(f); setErr(null); setStep(2);
  }

  async function submit() {
    if (busy) return;
    if (!oabUf) return setErr("Escolha a UF da OAB.");
    if (!oabNumber.trim()) return setErr("Informe o número da OAB.");
    if (!oabPronta) return setErr("Confira a OAB: marque que o nome do titular mostrado é o certo (ou aguarde a conferência terminar).");
    if (avisoTeste && !aceitaCobranca) return setErr("Esta OAB já teve o teste grátis. Para continuar com ela, marque que concorda com a cobrança na hora.");
    setBusy(true); setErr(null);
    let ok = false;
    try {
      const r = await fetch("/api/onboarding", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ officeName: officeName.trim(), city: city.trim(), worksAlone: worksAlone ?? true, oabUf, oabNumber: oabNumber.trim(), cobrarAgora: !!avisoTeste && aceitaCobranca, ...(askName ? { fullName: fullName.trim() } : {}) }),
      });
      const j = await r.json().catch(() => ({})) as { error?: string; code?: string; field?: string; trialEligible?: boolean; blocked?: boolean };
      if (r.status === 401) { setErr("Sua sessão expirou. Entre novamente."); router.replace("/entrar?next=/app/onboarding"); return; }
      if (j.blocked) { router.replace("/entrar?bloqueado=1"); return; }
      if (r.status === 409 && j.code === "oab_teste_usado" && j.error) { setAvisoTeste(j.error); setAceitaCobranca(false); setStep(3); return; }
      if (!r.ok) {
        setErr(j.error ?? "Não foi possível concluir. Tente de novo.");
        if (j.field === "office") setStep(1); else if (j.field === "oab") setStep(3);
        return;
      }
      ok = true;
      track("CompleteRegistration", { trial: j.trialEligible });
      // Com teste: os 7 dias só começam quando o cartão é cadastrado em Escritório › Plano.
      const proximo = j.trialEligible === false ? "/app/escritorio?parte=plano&semteste=1" : "/app/escritorio?parte=plano#trocar-plano";
      // Antes do Plano: oferece criar uma senha (opcional). Quem já tem senha segue direto.
      if (temSenha || !email) router.replace(proximo); else { setDestino(proximo); setBusy(false); }
    } catch {
      setErr("Sem conexão. Confira sua internet e tente de novo.");
    } finally {
      if (!ok) setBusy(false); // em caso de sucesso, mantém o botão travado até a próxima tela abrir
    }
  }

  if (destino) {
    return (
      <div className="space-y-5">
        <div>
          <p className="eyebrow mb-2">Escritório criado</p>
          <h2 className="text-title-2 text-ink">Crie uma senha para entrar mais rápido</h2>
          <p className="mt-1 font-voice text-[1.0625rem] leading-6">Opcional. Sem senha, você continua entrando pelo código enviado ao e-mail ou pelo Google.</p>
        </div>
        <SenhaForm email={email} temSenha={false} textoBotao="Criar senha e continuar" onPronto={() => setTimeout(() => router.replace(destino), 900)} />
        <button type="button" className="btn-link" onClick={() => router.replace(destino)}>Pular por enquanto</button>
        <p className="text-small text-muted">Dá para criar ou trocar depois no menu da sua conta, em Senha e acesso.</p>
      </div>
    );
  }

  return (
    <div className="card mt-6 p-6 sm:p-7">
      <p className="eyebrow mb-2 tabular" aria-hidden>Passo {step} de 3</p>
      <ol className="mb-6 flex gap-2" aria-label={`Progresso: passo ${step} de 3`}>
        {[1, 2, 3].map((n) => <li key={n} className={`h-1.5 flex-1 rounded-full ${n <= step ? "bg-brand" : "bg-line"}`} aria-current={n === step ? "step" : undefined} />)}
      </ol>

      {step === 1 && (
        <form onSubmit={step1} noValidate className="space-y-4">
          <div>
            <label className="label" htmlFor="office">Nome do escritório</label>
            <input id="office" className="input" aria-describedby="office-h" required minLength={2} maxLength={120} value={officeName} onChange={(e) => setOfficeName(e.target.value)} placeholder="Ex.: Souza Advocacia" />
            <p id="office-h" className="hint">Se atua sozinho, pode usar o seu nome.</p>
          </div>
          <div>
            <CidadeUf id="city" label="Cidade do escritório" required defaultCidade={cid.cidade} defaultUf={cid.uf} onChange={setCid} />
          </div>
          {askName && (
            <div>
              <label className="label" htmlFor="fullName">Seu nome completo</label>
              <input id="fullName" className="input" aria-describedby="fullName-h" required autoComplete="name" maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ex.: Maria Souza" />
              <p id="fullName-h" className="hint">Aparece para a equipe. A OAB pode ser de outra pessoa do escritório.</p>
            </div>
          )}
          {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
          <button className="btn-primary w-full">Continuar</button>
        </form>
      )}

      {step === 2 && (
        <fieldset className="space-y-3">
          <legend className="mb-1 text-heading text-ink">Como você trabalha?</legend>
          {[{ v: true, t: "Sozinho", d: "Só eu uso o sistema." }, { v: false, t: "Com equipe", d: "Sócios, associados, estagiários ou secretária." }].map((o) => (
            <button key={o.t} type="button" onClick={() => { setWorksAlone(o.v); setStep(3); }}
              className={`card w-full p-4 text-left transition hover:border-brand ${worksAlone === o.v ? "border-brand ring-4 ring-brand/15" : ""}`}>
              <span className="font-semibold text-ink">{o.t}</span><span className="mt-0.5 block text-sm text-ink-2">{o.d}</span>
            </button>
          ))}
          <button type="button" className="btn-link" onClick={() => setStep(1)}>Voltar</button>
        </fieldset>
      )}

      {step === 3 && (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4">
          <div>
            <h2 className="text-heading text-ink">Qual OAB vamos monitorar?</h2>
            <p className="mt-1 text-sm text-ink-2">Buscamos as publicações dela no DJEN. Pode ser a OAB de outro advogado do escritório: mostramos o titular para você confirmar.</p>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-3">
            <div>
              <label className="label" htmlFor="uf">UF</label>
              <select id="uf" className="input" required value={oabUf} onChange={(e) => setOabUf(e.target.value)}>
                <option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="num">Número da OAB</label>
              <input id="num" className="input mono" required inputMode="numeric" maxLength={10} value={oabNumber} onChange={(e) => setOabNumber(e.target.value.replace(/[^0-9a-zA-Z]/g, ""))} placeholder="123456" />
            </div>
          </div>
          <OabTitular uf={oabUf} numero={oabNumber} onChange={setOabPronta} />
          {avisoTeste && (
            <div role="alert" className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
              <p>{avisoTeste}</p>
              <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
                <input type="checkbox" required className="mt-0.5 size-4 shrink-0" checked={aceitaCobranca} onChange={(e) => setAceitaCobranca(e.target.checked)} />
                <span>Concordo em começar sem o teste grátis, com a mensalidade cobrada na hora no cartão de crédito.</span>
              </label>
            </div>
          )}
          {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
          <button className="btn-brand w-full" disabled={busy} aria-busy={busy}>{busy ? "Conferindo a OAB…" : avisoTeste ? "Concordo e continuar" : "Começar a monitorar"}</button>
          <button type="button" className="btn-link" disabled={busy} onClick={() => { setErr(null); setStep(2); }}>Voltar</button>
        </form>
      )}
    </div>
  );
}
