"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { UFS, trialDates, ddmm, type BillingCycle, type PlanCode } from "@/lib/plans";
import { ACEITE_KEY, UTM_KEY, aceiteGuardadoValido, filtrarUtm, mascaraTelefone, separarOab, telefoneOk } from "@/lib/cadastro";
import { track } from "@/components/tracking";
import { OabTitular } from "@/components/oab-titular";
import { SITE } from "@/lib/site";
import { CidadeIbge, type CidadeIbgeValor } from "./cidade-ibge";
import { EtapaCartao } from "./etapa-cartao";
import { CancelarTesteCadastro } from "./acoes-cadastro";

type Campo = "pessoa" | "office" | "oab" | "termos";
type LinhaOab = { id: number; uf: string; numero: string; pronta: boolean };

/** Lê o aceite e a origem da visita guardados em /comecar (mesmo navegador; o aceite vale por 7 dias). */
function lerGuardado(): { aceiteEm: string | null; utm: Record<string, string> } {
  let aceiteEm: string | null = null;
  let utm: Record<string, string> = {};
  try { aceiteEm = aceiteGuardadoValido(JSON.parse(localStorage.getItem(ACEITE_KEY) ?? "null"), Date.now()); } catch { /* ok */ }
  try { utm = filtrarUtm(JSON.parse(localStorage.getItem(UTM_KEY) ?? "{}")); } catch { /* ok */ }
  return { aceiteEm, utm };
}

/**
 * Etapa 3 (última) do cadastro: quem cadastra, o escritório (nome, UF e cidade confirmada pelo IBGE) e as OABs
 * monitoradas (uma no plano de 1 OAB; várias, até o limite do plano, nos maiores). Cada OAB é conferida e mostra o
 * titular para a pessoa confirmar. Concluiu: o painel abre em modo de teste completo.
 */
export function EtapaEscritorio({ defaults, planName, limite, emTeste, trialEndsAt, assinatura, podeCancelar }: {
  defaults: { fullName: string; phone: string; roleType: string; officeName: string; cidade: string; uf: string };
  planName: string;
  limite: number;
  emTeste: boolean;
  trialEndsAt: string | null;
  /** Plano do escritório, para assinar agora pelo formulário do cartão (OAB que já teve o teste + 3DS/recusa). */
  assinatura: { plan: PlanCode; extra: number; cycle: BillingCycle; preauth: boolean };
  /** Há assinatura no cartão que pode ser cancelada (o teste ainda pode ser desistido aqui, sem abrir o painel). */
  podeCancelar: boolean;
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(defaults.fullName);
  const [phone, setPhone] = useState(mascaraTelefone(defaults.phone));
  const [roleType, setRoleType] = useState(defaults.roleType);
  const [officeName, setOfficeName] = useState(defaults.officeName);
  const [cid, setCid] = useState<CidadeIbgeValor>({ uf: defaults.uf, cidade: defaults.cidade, confirmada: false, listaDisponivel: true });
  const proximo = useRef(1);
  const [oabs, setOabs] = useState<LinhaOab[]>([{ id: 0, uf: "", numero: "", pronta: false }]);
  const [marketing, setMarketing] = useState(false);
  const [aceite, setAceite] = useState(false);
  const guardado = useRef<{ aceiteEm: string | null; utm: Record<string, string> }>({ aceiteEm: null, utm: {} });
  const [aceiteGuardado, setAceiteGuardado] = useState(false);
  // OAB que já teve o teste grátis em outra conta: aviso do servidor e concordância com a cobrança na hora.
  const [avisoTeste, setAvisoTeste] = useState<string | null>(null);
  const [aceitaCobranca, setAceitaCobranca] = useState(false);
  // A cobrança feita pelo servidor pediu a confirmação do banco (3DS) ou foi recusada: formulário do cartão na tela.
  const [assinarNaTela, setAssinarNaTela] = useState<string | null>(null);
  const [assinou, setAssinou] = useState<string | null>(null);
  const chaveOabs = oabs.map((o) => `${o.uf}:${o.numero}`).join("|");
  useEffect(() => { setAvisoTeste(null); setAceitaCobranca(false); setAssinarNaTela(null); }, [chaveOabs]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; campo?: Campo; indice?: number } | null>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);
  const datas = trialEndsAt ? trialDates(trialEndsAt) : null;

  useEffect(() => {
    guardado.current = lerGuardado();
    setAceiteGuardado(!!guardado.current.aceiteEm);
  }, []);
  useEffect(() => { if (err) erroRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [err]);

  // Aceite marcado em /comecar neste navegador; senão (ex.: criou a conta em outro aparelho ou navegador), marca aqui.
  const precisaAceite = !aceiteGuardado;

  const mudarOab = (id: number, p: Partial<LinhaOab>) => setOabs((l) => l.map((o) => (o.id === id ? { ...o, ...p } : o)));
  const incluirOab = () => setOabs((l) => (l.length >= limite ? l : [...l, { id: proximo.current++, uf: l[l.length - 1]?.uf ?? "", numero: "", pronta: false }]));
  const tirarOab = (id: number) => setOabs((l) => (l.length <= 1 ? l : l.filter((o) => o.id !== id)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const nome = fullName.replace(/\s+/g, " ").trim();
    if (nome.length < 2) return setErr({ text: "Informe seu nome.", campo: "pessoa" });
    if (!telefoneOk(phone)) return setErr({ text: "Informe o celular com DDD, ex.: (11) 91234-5678.", campo: "pessoa" });
    if (!roleType) return setErr({ text: "Conte se você é advogado(a).", campo: "pessoa" });
    if (officeName.trim().length < 2) return setErr({ text: "Informe o nome do escritório (pelo menos 2 letras).", campo: "office" });
    if (!cid.uf) return setErr({ text: "Escolha a UF do escritório.", campo: "office" });
    if (cid.cidade.length < 2) return setErr({ text: "Informe a cidade do escritório.", campo: "office" });
    if (cid.listaDisponivel && !cid.confirmada) return setErr({ text: "Escolha a cidade na lista de municípios do IBGE.", campo: "office" });
    // Linha sem número (ex.: "Incluir outra OAB" sem preencher, mesmo com a UF) é ignorada, como no servidor.
    const preenchidas = oabs.filter((o) => o.numero.trim());
    if (!preenchidas.length) return setErr({ text: "Informe pelo menos 1 OAB.", campo: "oab" });
    for (let i = 0; i < oabs.length; i++) {
      const o = oabs[i];
      if (!o.numero.trim()) continue;
      if (!o.uf) return setErr({ text: "Escolha a UF da OAB.", campo: "oab", indice: i });
      if (!o.pronta) return setErr({ text: `Confira a OAB/${o.uf} ${o.numero}: marque que o nome do titular mostrado é o certo (ou aguarde a conferência terminar).`, campo: "oab", indice: i });
    }
    if (assinarNaTela) return setErr({ text: "Assine pelo formulário do cartão abaixo (ou use outra OAB) para concluir.", campo: "oab" });
    if (avisoTeste && !aceitaCobranca) return setErr({ text: "Use outra OAB ou marque que concorda em começar a assinatura hoje.", campo: "oab" });
    if (precisaAceite && !aceite) return setErr({ text: "Para concluir, aceite os termos de uso e a política de privacidade.", campo: "termos" });

    setBusy(true); setErr(null);
    let ok = false;
    try {
      const r = await fetch("/api/onboarding", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: nome, phone, roleType, officeName: officeName.trim(), uf: cid.uf, city: cid.cidade,
          oabs: preenchidas.map((o) => ({ uf: o.uf, numero: o.numero.trim() })), marketing,
          acceptTerms: precisaAceite ? aceite : !!guardado.current.aceiteEm,
          ...(guardado.current.aceiteEm ? { aceiteEm: guardado.current.aceiteEm } : {}),
          utm: guardado.current.utm, cobrarAgora: !!avisoTeste && aceitaCobranca,
        }),
      });
      const j = await r.json().catch(() => ({})) as { error?: string; code?: string; field?: Campo; indice?: number; blocked?: boolean; trial?: boolean; planName?: string };
      if (r.status === 401) { setErr({ text: "Sua sessão expirou. Entre novamente." }); router.replace("/entrar?next=/app/onboarding"); return; }
      if (j.blocked) { router.replace("/entrar?bloqueado=1"); return; }
      if (r.status === 409 && j.code === "oab_teste_usado" && j.error) { setAvisoTeste(j.error); setAceitaCobranca(false); return; }
      if (r.status === 402 && j.code === "cobrar_no_navegador" && j.error) { setAssinarNaTela(j.error); return; }
      if (r.status === 409 && j.code === "etapa") { router.refresh(); return; }
      if (!r.ok) {
        // O índice do servidor conta só as linhas preenchidas: traduz para a linha da tela.
        const linha = typeof j.indice === "number" ? oabs.indexOf(preenchidas[j.indice]) : undefined;
        return setErr({ text: j.error ?? "Não foi possível concluir. Tente de novo.", campo: j.field, indice: linha !== undefined && linha >= 0 ? linha : undefined });
      }
      ok = true;
      try { localStorage.removeItem(ACEITE_KEY); localStorage.removeItem(UTM_KEY); } catch { /* ok */ }
      track("CompleteRegistration", { plan: j.planName ?? planName, trial: j.trial });
      window.location.assign("/app/hoje");
    } catch {
      setErr({ text: "Sem conexão. Confira sua internet e tente de novo." });
    } finally {
      if (!ok) setBusy(false); // com sucesso, o botão fica travado até o painel abrir
    }
  }

  const erroEm = (c: Campo) => (err?.campo === c ? <p ref={erroRef} role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err.text}</p> : null);

  return (
    <div>
      <p className="eyebrow">Etapa 3 de 3 · Última</p>
      <h1 className="mt-2 text-title-1 text-ink">Agora, o seu escritório</h1>
      <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">
        {datas ? `Seu teste vai até ${ddmm(datas.lastDay)}. Falta só isto para lermos o DJEN por você.` : "Falta só isto para lermos o DJEN por você."}
      </p>

      <form onSubmit={submit} noValidate className="card mt-6 space-y-8 p-5 sm:p-7">
        <fieldset className="space-y-4" disabled={busy}>
          <legend className="mb-1 text-heading text-ink">Sobre você</legend>
          <div>
            <label className="label" htmlFor="fullName">Seu nome completo</label>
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

        <fieldset className="space-y-4" disabled={busy}>
          <legend className="mb-1 text-heading text-ink">Escritório</legend>
          <div>
            <label className="label" htmlFor="office">Nome do escritório</label>
            <input id="office" className="input" aria-describedby="office-h" required autoComplete="organization" minLength={2} maxLength={120} value={officeName} onChange={(e) => setOfficeName(e.target.value)} placeholder="Ex.: Souza Advocacia" />
            <p id="office-h" className="hint">Se atua sozinho, pode usar o seu nome.</p>
          </div>
          <CidadeIbge defaultUf={defaults.uf} defaultCidade={defaults.cidade} onChange={setCid} disabled={busy} />
          {erroEm("office")}
        </fieldset>

        <fieldset className="space-y-3" disabled={busy}>
          <legend className="mb-1 text-heading text-ink">{limite === 1 ? "OAB que vamos monitorar" : "OABs que vamos monitorar"}</legend>
          <p className="text-sm text-ink-2">
            {limite === 1
              ? `O plano ${planName} acompanha 1 OAB. Pode ser a OAB de outro advogado do escritório: mostramos o titular para você confirmar.`
              : `O plano ${planName} acompanha até ${limite} OABs. Informe pelo menos 1 agora (dá para incluir as outras depois, em Escritório › Captura). Mostramos o titular de cada uma para você confirmar.`}
          </p>
          <ol className="space-y-3">
            {oabs.map((o, i) => (
              <li key={o.id} className={`rounded-[12px] border p-3.5 ${err?.campo === "oab" && err.indice === i ? "border-danger/50" : "border-line"}`}>
                <div className="grid grid-cols-[6.5rem_1fr_auto] items-end gap-3">
                  <div>
                    <label className="label" htmlFor={`oab-uf-${o.id}`}>UF{oabs.length > 1 ? ` (${i + 1}ª)` : ""}</label>
                    <select id={`oab-uf-${o.id}`} className="input" value={o.uf} onChange={(e) => mudarOab(o.id, { uf: e.target.value })}>
                      <option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor={`oab-num-${o.id}`}>Número da OAB</label>
                    <input id={`oab-num-${o.id}`} className="input mono" inputMode="numeric" maxLength={16} value={o.numero} placeholder="123456"
                      onChange={(e) => { const s = separarOab(e.target.value); mudarOab(o.id, s.uf ? { uf: s.uf, numero: s.number } : { numero: s.number }); }} />
                  </div>
                  {oabs.length > 1
                    ? <button type="button" onClick={() => tirarOab(o.id)} className="grid size-11 place-items-center rounded-md text-muted hover:bg-sunken hover:text-danger" aria-label={`Tirar a ${i + 1}ª OAB`}><Trash2 className="size-4" aria-hidden /></button>
                    : <span className="size-11" aria-hidden />}
                </div>
                <OabTitular className="mt-2.5" uf={o.uf} numero={o.numero} onChange={(pronta) => mudarOab(o.id, { pronta })} />
              </li>
            ))}
          </ol>
          {limite > 1 && (
            <button type="button" onClick={incluirOab} disabled={oabs.length >= limite} className="btn-ghost px-4 py-2 text-sm">
              <Plus className="size-4" aria-hidden /> Incluir outra OAB <span className="text-muted">({oabs.length} de {limite})</span>
            </button>
          )}
          {avisoTeste && !assinarNaTela && (
            <div role="alert" className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
              <p>{avisoTeste}</p>
              <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={aceitaCobranca} onChange={(e) => setAceitaCobranca(e.target.checked)} />
                <span>Concordo em encerrar o teste grátis e começar a assinatura hoje, com a cobrança na hora no cartão cadastrado.</span>
              </label>
            </div>
          )}
          {assinarNaTela && (
            <div role="alert" className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
              <p>{assinarNaTela}</p>
              <button type="button" className="mt-2 text-small font-semibold underline" onClick={() => setAssinarNaTela(null)}>Prefiro usar outra OAB</button>
            </div>
          )}
          {assinou && <p role="status" className="rounded-[12px] border border-brand/25 bg-brand-50 p-3.5 text-small text-ink">{assinou} Em seguida, conclua o cadastro abaixo.</p>}
          {erroEm("oab")}
        </fieldset>

        <div className="space-y-3 text-small text-ink-2">
          <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={marketing} disabled={busy} onChange={(e) => setMarketing(e.target.checked)} />
            <span>Quero receber novidades do {SITE.name} por e-mail e WhatsApp. <span className="text-muted">Opcional; dá para sair quando quiser.</span></span></label>
          {precisaAceite && (
            <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={aceite} disabled={busy} onChange={(e) => setAceite(e.target.checked)} />
              <span>Li e aceito os <Link href="/termos" target="_blank" rel="noopener" className="font-semibold underline">termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="font-semibold underline">política de privacidade</Link>.</span></label>
          )}
          {erroEm("termos")}
        </div>

        {err && !err.campo && <p ref={erroRef} role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err.text}</p>}
        <button className="btn-brand w-full py-3" disabled={busy} aria-busy={busy}>
          {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Conferindo e concluindo…</> : avisoTeste && aceitaCobranca ? "Concordo: assinar hoje e concluir" : "Concluir e abrir o painel"}
        </button>
        {emTeste && !avisoTeste && <p className="text-center text-caption text-muted">Você está no teste grátis: nada foi cobrado. Não quer continuar? Cancele o teste logo abaixo, antes do 8º dia.</p>}
      </form>

      {assinarNaTela && (
        <section aria-label="Assinar agora com o cartão" className="mt-4">
          <EtapaCartao plan={assinatura.plan} extra={assinatura.extra} cycle={assinatura.cycle} comTeste={false} preauth={assinatura.preauth}
            embutido={{ onPronto: (texto) => { setAssinarNaTela(null); setAvisoTeste(null); setAceitaCobranca(false); setAssinou(texto); router.refresh(); } }} />
        </section>
      )}

      {podeCancelar && <CancelarTesteCadastro emTeste={emTeste} />}
    </div>
  );
}
