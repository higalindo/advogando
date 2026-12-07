"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Calculator, Copy, Download, FileDown, Info, Plus, Printer, RotateCcw, Trash2, TriangleAlert, Check } from "lucide-react";
import {
  AVISO_GERAL, CONVENCAO_LABEL, ErroCalculo, INDICE_LABEL, JUROS_LABEL, SERIES_SGS,
  brl, calcular, dataBR, mesBR, mesDe, memoriaCSV, parseValorBR, pct, resumoTexto, seriesNecessarias, validarEntrada,
  type ConvencaoJuros, type EntradaCalculo, type IndiceCorrecao, type ResultadoCalculo, type Serie, type SerieKey, type TipoJuros,
} from "@/lib/calculo-judicial";
import { CORES_TOTAL, composicaoTotal } from "@/lib/calculo-composicao";

type Linha = { id: string; descricao: string; valor: string; data: string };
type Form = {
  referencia: string;
  lancamentos: Linha[];
  pagamentos: Linha[];
  dataFinal: string;
  indice: IndiceCorrecao;
  jurosTipo: TipoJuros;
  jurosTaxa: string;
  jurosDesde: string;
  convencao: ConvencaoJuros;
  jurosComSelic: boolean;
  selicComposta: boolean;
  incluirMesFinal: boolean;
  preservarNominal: boolean;
  multa: string;
  honorarios: string;
  honorariosSobreMulta?: boolean;
};
type InfoSerie = { ultimo: string | null; fonte: string };
type RespostaIndices = { series?: Partial<Record<SerieKey, { meses: Serie; ultimo: string | null; fonte: string }>>; erros?: Partial<Record<SerieKey, string>>; error?: string };

const CHAVE_LOCAL = "adv-calculadora-v1";
const INDICES: IndiceCorrecao[] = ["ipca_e", "inpc", "igpm", "ipca", "selic", "nenhum"];
const TIPOS_JUROS: TipoJuros[] = ["nenhum", "1am", "05am", "selic", "legal_406", "personalizado"];

let seq = 0;
const novaLinha = (data = ""): Linha => ({ id: `l${Date.now().toString(36)}${(seq++).toString(36)}`, descricao: "", valor: "", data });

function formInicial(hoje: string, referencia: string): Form {
  return {
    referencia, lancamentos: [novaLinha()], pagamentos: [], dataFinal: hoje, indice: "ipca_e",
    jurosTipo: "1am", jurosTaxa: "", jurosDesde: "", convencao: "pro_rata",
    jurosComSelic: false, selicComposta: false, incluirMesFinal: false, preservarNominal: true, multa: "", honorarios: "",
  };
}

const pctOuNull = (s: string) => (s.trim() ? parseValorBR(s) : null);

function montarEntrada(f: Form, series: EntradaCalculo["series"]): EntradaCalculo {
  const conv = (ls: Linha[]) => ls
    .filter((l) => l.valor.trim() || l.data)
    .map((l) => ({ id: l.id, descricao: l.descricao.trim() || undefined, valor: parseValorBR(l.valor) ?? NaN, data: l.data }));
  return {
    lancamentos: conv(f.lancamentos),
    pagamentos: conv(f.pagamentos),
    dataFinal: f.dataFinal,
    indice: f.indice,
    juros: { tipo: f.jurosTipo, taxaMensal: pctOuNull(f.jurosTaxa), desde: f.jurosDesde || null, convencao: f.convencao },
    jurosComSelic: f.jurosComSelic,
    selicComposta: f.selicComposta,
    incluirMesFinal: f.incluirMesFinal,
    preservarNominal: f.preservarNominal,
    multaPct: pctOuNull(f.multa),
    honorariosPct: pctOuNull(f.honorarios),
    honorariosSobreMulta: !!f.honorariosSobreMulta,
    series,
  };
}

/** Mês mais antigo que a conta vai precisar (para pedir a série só a partir dele). */
function mesInicial(e: EntradaCalculo): string {
  const datas = [...e.lancamentos, ...(e.pagamentos ?? [])].map((l) => l.data).filter(Boolean);
  if (e.juros.desde) datas.push(e.juros.desde);
  datas.sort();
  return datas.length ? mesDe(datas[0]) : mesDe(e.dataFinal);
}

export function Calculadora({ hoje, referenciaInicial }: { hoje: string; referenciaInicial: string }) {
  const uid = useId();
  const [f, setF] = useState<Form>(() => formInicial(hoje, referenciaInicial));
  const [res, setRes] = useState<{ entrada: EntradaCalculo; r: ResultadoCalculo; info: Partial<Record<SerieKey, InfoSerie>>; referencia: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [memoriaAberta, setMemoriaAberta] = useState<Record<string, boolean>>({});
  const cache = useRef(new Map<string, { meses: Serie; info: InfoSerie }>());
  const resultadoRef = useRef<HTMLElement>(null);
  // PDF gerado logo depois do cálculo (no aparelho): o clique em "Salvar PDF" compartilha/baixa na hora,
  // sem espera entre o toque e o compartilhamento (o Safari recusa navigator.share depois de uma espera longa).
  const [pdfGerado, setPdf] = useState<{ file: File; de: object } | null>(null);
  // Só vale o PDF do cálculo que está na tela (logo após recalcular, o efeito ainda não limpou o anterior)
  const pdf = pdfGerado && pdfGerado.de === res ? pdfGerado : null;
  const compartilhando = useRef(false);
  const [pdfErro, setPdfErro] = useState(false);

  useEffect(() => {
    setPdf(null);
    setPdfErro(false);
    if (!res) return;
    let vivo = true;
    (async () => {
      try {
        const { gerarPdfCalculo, nomeArquivoPdf } = await import("@/lib/calculo-pdf");
        const bytes = await gerarPdfCalculo({ entrada: res.entrada, resultado: res.r, info: res.info, referencia: res.referencia, geradoEm: hoje });
        const file = new File([new Uint8Array(bytes)], nomeArquivoPdf(res.entrada.dataFinal, res.referencia), { type: "application/pdf" });
        if (vivo) setPdf({ file, de: res });
      } catch {
        if (vivo) setPdfErro(true);
      }
    })();
    return () => { vivo = false; };
  }, [res, hoje]);

  // O rascunho só vive enquanto a pessoa está na calculadora: aguenta recarregar a página (sessionStorage),
  // mas é apagado ao sair para outra área, para o próximo cálculo começar em branco. Nada vai para o servidor.
  useEffect(() => {
    try { localStorage.removeItem(CHAVE_LOCAL); } catch { /* versão antiga guardava aqui */ }
    return () => { try { sessionStorage.removeItem(CHAVE_LOCAL); } catch { /* nada */ } };
  }, []);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CHAVE_LOCAL);
      if (!raw) return;
      const salvo = JSON.parse(raw) as Partial<Form>;
      if (salvo && Array.isArray(salvo.lancamentos)) {
        setF((atual) => ({ ...atual, ...salvo, dataFinal: hoje, referencia: referenciaInicial || salvo.referencia || "" }));
      }
    } catch { /* ignora o que estiver corrompido */ }
  }, [hoje, referenciaInicial]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setLinha = (lista: "lancamentos" | "pagamentos", id: string, patch: Partial<Linha>) =>
    setF((x) => ({ ...x, [lista]: x[lista].map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const addLinha = (lista: "lancamentos" | "pagamentos") => setF((x) => ({ ...x, [lista]: [...x[lista], novaLinha()] }));
  const delLinha = (lista: "lancamentos" | "pagamentos", id: string) =>
    setF((x) => ({ ...x, [lista]: x[lista].filter((l) => l.id !== id) }));

  const selic = f.indice === "selic";
  const jurosIgnorados = selic && f.jurosTipo !== "nenhum" && !f.jurosComSelic;
  const taxaFixa = f.jurosTipo === "1am" || f.jurosTipo === "05am" || f.jurosTipo === "personalizado";

  async function obterSeries(keys: SerieKey[], de: string): Promise<{ series: EntradaCalculo["series"]; info: Partial<Record<SerieKey, InfoSerie>> }> {
    const ano = de.slice(0, 4);
    const faltam = keys.filter((k) => !cache.current.has(`${k}:${ano}`));
    if (faltam.length) {
      const r = await fetch(`/api/indices?series=${faltam.join(",")}&de=${de}`, { headers: { accept: "application/json" } });
      const j = (await r.json().catch(() => ({}))) as RespostaIndices;
      if (!r.ok) throw new ErroCalculo(j.error ?? "Não foi possível consultar os índices agora.");
      const erros = Object.values(j.erros ?? {}).filter(Boolean);
      if (erros.length) throw new ErroCalculo(erros.join(" "));
      for (const k of faltam) {
        const s = j.series?.[k];
        if (!s) throw new ErroCalculo(`Série ${SERIES_SGS[k].nome} indisponível.`);
        cache.current.set(`${k}:${ano}`, { meses: s.meses, info: { ultimo: s.ultimo, fonte: s.fonte } });
      }
    }
    const series: EntradaCalculo["series"] = {};
    const info: Partial<Record<SerieKey, InfoSerie>> = {};
    for (const k of keys) {
      const c = cache.current.get(`${k}:${ano}`)!;
      series[k] = c.meses;
      info[k] = c.info;
    }
    return { series, info };
  }

  async function onCalcular(ev: React.FormEvent) {
    ev.preventDefault();
    setErro(null);
    setCopiado(false);
    const previa = montarEntrada(f, {});
    const problemas = validarEntrada(previa);
    if (problemas.length) { setErro(problemas.join(" ")); return; }
    setCarregando(true);
    try {
      const { series, info } = await obterSeries(seriesNecessarias(previa), mesInicial(previa));
      const entrada = { ...previa, series };
      const r = calcular(entrada);
      setRes({ entrada, r, info, referencia: f.referencia.trim() });
      try { sessionStorage.setItem(CHAVE_LOCAL, JSON.stringify(f)); } catch { /* sem espaço: segue */ }
      requestAnimationFrame(() => resultadoRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (e) {
      setRes(null);
      setErro(e instanceof ErroCalculo ? e.message : "Não foi possível calcular agora. Confira a conexão e tente de novo.");
    } finally {
      setCarregando(false);
    }
  }

  function limpar() {
    setF(formInicial(hoje, ""));
    setRes(null);
    setErro(null);
    try { sessionStorage.removeItem(CHAVE_LOCAL); } catch { /* nada */ }
  }

  function exportarCSV() {
    if (!res) return;
    const blob = new Blob([memoriaCSV(res.entrada, res.r)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `calculo-${res.entrada.dataFinal}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function copiarResumo() {
    if (!res) return;
    const texto = (f.referencia.trim() ? `Referência: ${f.referencia.trim()}\n` : "") + resumoTexto(res.entrada, res.r);
    try { await navigator.clipboard.writeText(texto); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
    catch { setErro("O navegador não deixou copiar. Use Exportar CSV ou Imprimir."); }
  }

  /**
   * Salvar PDF: no celular e no app instalado abre o compartilhamento do sistema ("Salvar em Arquivos", Drive,
   * WhatsApp, e-mail); no computador (ou se o compartilhamento não existir/falhar) baixa o arquivo.
   */
  async function salvarPdf() {
    if (!pdf || compartilhando.current) return;
    const { file } = pdf;
    compartilhando.current = true;
    try {
      const toque = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (toque && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: file.name }); return; }
        catch (err) {
          // Cancelado ou já havia um compartilhamento aberto: não baixa por cima (no app instalado do iPhone isso trava a tela)
          const nome = (err as DOMException)?.name;
          if (nome === "AbortError" || nome === "InvalidStateError") return;
        }
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } finally {
      compartilhando.current = false;
    }
  }

  const imprimir = () => {
    // Na impressão, a memória de cada lançamento aparece inteira.
    window.print();
  };

  const linhasBloco = (lista: "lancamentos" | "pagamentos") => {
    const pag = lista === "pagamentos";
    return f[lista].map((l, i) => (
      <div key={l.id} className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-sunken/40 p-3 *:min-w-0 sm:grid-cols-[1.2fr_1fr_1fr_auto] sm:items-end">
        <div>
          <label className="label" htmlFor={`${uid}-${l.id}-d`}>{pag ? `Pagamento ${i + 1}` : `Descrição ${f.lancamentos.length > 1 ? i + 1 : ""}`}<span className="font-normal text-muted"> (opcional)</span></label>
          <input id={`${uid}-${l.id}-d`} className="input" value={l.descricao} maxLength={80}
            placeholder={pag ? "Ex.: depósito judicial" : "Ex.: aluguel de março"} onChange={(e) => setLinha(lista, l.id, { descricao: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-${l.id}-v`}>{pag ? "Valor pago (R$)" : "Valor principal (R$)"}</label>
          <input id={`${uid}-${l.id}-v`} className="input tabular" inputMode="decimal" value={l.valor} placeholder="0,00" required
            onChange={(e) => setLinha(lista, l.id, { valor: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-${l.id}-dt`}>{pag ? "Data do pagamento" : "Data-base"}</label>
          <input id={`${uid}-${l.id}-dt`} type="date" className="input" value={l.data} max={f.dataFinal || undefined} required
            onChange={(e) => setLinha(lista, l.id, { data: e.target.value })} />
        </div>
        <button type="button" className="btn-ghost px-3" aria-label={`Remover ${pag ? "pagamento" : "lançamento"} ${i + 1}`}
          disabled={!pag && f.lancamentos.length === 1} onClick={() => delLinha(lista, l.id)}>
          <Trash2 size={16} aria-hidden />
        </button>
      </div>
    ));
  };

  return (
    <div className="min-w-0 space-y-6">
      <style>{`@media print { body * { visibility: hidden !important; } #calculo-impressao, #calculo-impressao * { visibility: visible !important; } #calculo-impressao { position: absolute; left: 0; top: 0; width: 100%; } #calculo-impressao .card { border: 0 !important; box-shadow: none !important; overflow: visible !important; } #calculo-impressao table { font-size: 9pt; } #calculo-impressao tr { break-inside: avoid; } @page { margin: 14mm; } }`}</style>

      <form onSubmit={onCalcular} className="min-w-0 space-y-6 print:hidden" noValidate>
        <section className="card min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby={`${uid}-val`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id={`${uid}-val`} className="text-heading text-ink">Valores devidos</h2>
            <p className="text-small text-muted">Várias parcelas com datas diferentes são atualizadas uma a uma e somadas no fim.</p>
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-ref`}>Referência<span className="font-normal text-muted"> (opcional — processo, cliente)</span></label>
            <input id={`${uid}-ref`} className="input" value={f.referencia} maxLength={120} placeholder="Ex.: 0001234-56.2024.8.26.0100 — Fulano x Banco"
              onChange={(e) => set("referencia", e.target.value)} />
          </div>
          <div className="space-y-3">{linhasBloco("lancamentos")}</div>
          <button type="button" className="btn-ghost" onClick={() => addLinha("lancamentos")}><Plus size={16} aria-hidden />Adicionar parcela</button>
        </section>

        <section className="card min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby={`${uid}-corr`}>
          <h2 id={`${uid}-corr`} className="text-heading text-ink">Correção monetária</h2>
          <div className="grid gap-4 *:min-w-0 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-fim`}>Data final (atualizar até)</label>
              <input id={`${uid}-fim`} type="date" className="input" value={f.dataFinal} max={hoje} required onChange={(e) => set("dataFinal", e.target.value)} />
              <p className="hint">Padrão: hoje.</p>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-ind`}>Índice</label>
              <select id={`${uid}-ind`} className="input" value={f.indice} onChange={(e) => set("indice", e.target.value as IndiceCorrecao)}>
                {INDICES.map((k) => <option key={k} value={k}>{INDICE_LABEL[k]}</option>)}
              </select>
            </div>
          </div>
          {selic ? (
            <div className="flex gap-2 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-warn-700" role="note">
              <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
              <div className="space-y-2">
                <p>A Selic já engloba <strong>correção monetária e juros de mora</strong> (EC 113/2021, art. 3º — Fazenda Pública; e o art. 406 do CC para dívidas civis, conforme o caso). Por isso, os juros abaixo <strong>não são somados</strong>, para não cobrar juros em dobro.</p>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={f.jurosComSelic} onChange={(e) => set("jurosComSelic", e.target.checked)} />
                  <span>A decisão manda aplicar juros de mora além da Selic (não recomendado).</span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={f.selicComposta} onChange={(e) => set("selicComposta", e.target.checked)} />
                  <span>Acumular a Selic de forma composta (padrão: soma simples das taxas mensais, como no Manual de Cálculos da Justiça Federal).</span>
                </label>
              </div>
            </div>
          ) : null}
          <div className="grid gap-2 text-small text-ink-2">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={f.incluirMesFinal} onChange={(e) => set("incluirMesFinal", e.target.checked)} />
              <span>Incluir o índice do mês da data final (padrão: do mês da data-base até o mês anterior ao final).</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={f.preservarNominal} onChange={(e) => set("preservarNominal", e.target.checked)} />
              <span>Com deflação, não reduzir abaixo do valor nominal (STJ, Tema 678).</span>
            </label>
          </div>
        </section>

        <section className="card min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby={`${uid}-jur`}>
          <h2 id={`${uid}-jur`} className="text-heading text-ink">Juros de mora</h2>
          <fieldset disabled={jurosIgnorados} className={`grid min-w-0 gap-4 *:min-w-0 sm:grid-cols-2 ${jurosIgnorados ? "opacity-60" : ""}`}>
            <div>
              <label className="label" htmlFor={`${uid}-jt`}>Taxa</label>
              <select id={`${uid}-jt`} className="input" value={f.jurosTipo} onChange={(e) => set("jurosTipo", e.target.value as TipoJuros)}>
                {TIPOS_JUROS.map((k) => <option key={k} value={k}>{JUROS_LABEL[k]}</option>)}
              </select>
              {f.jurosTipo === "legal_406" ? <p className="hint">Lei 14.905/2024: Selic menos IPCA, mês a mês; resultado negativo conta como zero.</p> : null}
              {f.jurosTipo === "selic" && !selic && f.indice !== "nenhum" ? <p className="hint">A Selic já embute inflação: somada à correção pode haver dupla correção.</p> : null}
            </div>
            {f.jurosTipo === "personalizado" ? (
              <div>
                <label className="label" htmlFor={`${uid}-jx`}>Taxa personalizada (% ao mês)</label>
                <input id={`${uid}-jx`} className="input tabular" inputMode="decimal" value={f.jurosTaxa} placeholder="Ex.: 0,75" onChange={(e) => set("jurosTaxa", e.target.value)} />
              </div>
            ) : null}
            {f.jurosTipo !== "nenhum" ? (
              <div>
                <label className="label" htmlFor={`${uid}-jd`}>Juros a partir de<span className="font-normal text-muted"> (citação, evento…)</span></label>
                <input id={`${uid}-jd`} type="date" className="input" value={f.jurosDesde} max={f.dataFinal || undefined} onChange={(e) => set("jurosDesde", e.target.value)} />
                <p className="hint">Em branco: desde a data de cada parcela. Parcela posterior a esta data: juros desde a parcela.</p>
              </div>
            ) : null}
            {taxaFixa ? (
              <fieldset>
                <legend className="label">Contagem</legend>
                <div className="grid gap-1.5 text-small text-ink-2">
                  {(["pro_rata", "mes_cheio"] as const).map((c) => (
                    <label key={c} className="flex items-start gap-2">
                      <input type="radio" name={`${uid}-conv`} className="mt-0.5" checked={f.convencao === c} onChange={() => set("convencao", c)} />
                      <span>{CONVENCAO_LABEL[c]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </fieldset>
          <p className="text-small text-muted">Juros simples, sobre o valor já corrigido.</p>
        </section>

        <section className="card min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby={`${uid}-pag`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id={`${uid}-pag`} className="text-heading text-ink">Pagamentos parciais</h2>
            <p className="text-small text-muted">Cada pagamento é atualizado pelos mesmos critérios e abatido do total.</p>
          </div>
          {f.pagamentos.length ? <div className="space-y-3">{linhasBloco("pagamentos")}</div> : null}
          <button type="button" className="btn-ghost" onClick={() => addLinha("pagamentos")}><Plus size={16} aria-hidden />Adicionar pagamento</button>
        </section>

        <section className="card min-w-0 space-y-4 p-4 sm:p-5" aria-labelledby={`${uid}-mh`}>
          <h2 id={`${uid}-mh`} className="text-heading text-ink">Multa e honorários</h2>
          <div className="grid gap-4 *:min-w-0 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-mu`}>Multa (%)</label>
              <input id={`${uid}-mu`} className="input tabular" inputMode="decimal" value={f.multa} placeholder="Ex.: 10" onChange={(e) => set("multa", e.target.value)} />
              <p className="hint">Sobre o saldo atualizado (ex.: art. 523, § 1º, CPC — 10%).</p>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-ho`}>Honorários (%)</label>
              <input id={`${uid}-ho`} className="input tabular" inputMode="decimal" value={f.honorarios} placeholder="Ex.: 10" onChange={(e) => set("honorarios", e.target.value)} />
              <p className="hint">Sobre o saldo atualizado, sem a multa (STJ, REsp 1.757.033/DF).</p>
            </div>
          </div>
          <label className="flex items-start gap-2 text-small text-ink-2">
            <input type="checkbox" className="mt-0.5" checked={!!f.honorariosSobreMulta} onChange={(e) => set("honorariosSobreMulta", e.target.checked)} />
            <span>Calcular os honorários sobre o saldo + multa (só se a decisão mandar assim).</span>
          </label>
        </section>

        {erro ? <p role="alert" className="rounded-lg border border-danger/40 bg-danger-50 p-3 text-small text-danger-700">{erro}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-primary" disabled={carregando}>
            <Calculator size={16} aria-hidden />{carregando ? "Buscando índices…" : "Calcular"}
          </button>
          <button type="button" className="btn-ghost" onClick={limpar}><RotateCcw size={16} aria-hidden />Limpar</button>
          <p className="text-small text-muted">Ao sair da calculadora, os campos são apagados. Salve o PDF antes.</p>
        </div>
      </form>

      {res ? (
        <section id="calculo-impressao" ref={resultadoRef} aria-labelledby={`${uid}-res`} className="scroll-mt-24 space-y-4">
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button type="button" className="btn-primary" onClick={salvarPdf} disabled={!pdf} aria-busy={!pdf && !pdfErro}>
              <FileDown size={16} aria-hidden />{pdf ? "Salvar PDF" : pdfErro ? "PDF indisponível" : "Gerando PDF…"}
            </button>
            <button type="button" className="btn-ghost" onClick={exportarCSV}><Download size={16} aria-hidden />Exportar CSV</button>
            <button type="button" className="btn-ghost" onClick={imprimir}><Printer size={16} aria-hidden />Imprimir</button>
            <button type="button" className="btn-ghost" onClick={copiarResumo} aria-live="polite">
              {copiado ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}{copiado ? "Resumo copiado" : "Copiar resumo"}
            </button>
          </div>

          <div className="card min-w-0 overflow-hidden">
            {/* Faixa da marca com o total em destaque */}
            <div className="calc-faixa relative overflow-hidden bg-[#075f55] px-5 py-5 text-white sm:px-6 sm:py-6">
              <div aria-hidden className="calc-faixa-deco pointer-events-none absolute inset-y-0 right-0 w-40 opacity-20" />
              <p className="text-overline text-white/80">Calculadora judicial</p>
              <h2 id={`${uid}-res`} className="mt-1 text-title-3 text-white">Atualização até {dataBR(res.entrada.dataFinal)}</h2>
              {res.referencia ? <p className="mt-1 text-body text-white/80 [overflow-wrap:anywhere]">{res.referencia}</p> : null}
              <div className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
                <span className="text-small font-semibold uppercase tracking-wide text-white/80">Total devido</span>
                <span className="calc-total min-w-0 text-right font-semibold tabular text-[clamp(1.5rem,6vw,2.5rem)] leading-tight text-white [overflow-wrap:anywhere]">
                  {brl(res.r.totalCentavos)}
                </span>
              </div>
            </div>

            <div className="space-y-5 p-4 sm:p-6">
              <p className="flex flex-wrap gap-2 text-small">
                <span className="rounded-full border border-brand-100 bg-brand-50 px-2.5 py-0.5 text-brand-700">
                  Correção: {INDICE_LABEL[res.entrada.indice]}{res.entrada.indice === "selic" ? (res.entrada.selicComposta ? " (composta)" : " (soma simples)") : ""}
                </span>
                <span className="rounded-full border border-line bg-sunken px-2.5 py-0.5 text-ink-2">
                  Juros: {res.r.jurosAplicados ? JUROS_LABEL[res.entrada.juros.tipo] : "não aplicados"}
                  {res.r.jurosAplicados && res.entrada.juros.desde ? ` desde ${dataBR(res.entrada.juros.desde)}` : ""}
                </span>
              </p>

              {/* Cartões com cada parte do valor */}
              <dl className="grid grid-cols-1 gap-2.5 *:min-w-0 min-[420px]:grid-cols-2 lg:grid-cols-3">
                {[
                  { k: "Principal", v: brl(res.r.principal), cor: CORES_TOTAL.principal },
                  { k: "Corrigido", v: brl(res.r.corrigido), cor: CORES_TOTAL.correcao },
                  { k: "Juros de mora", v: brl(res.r.juros), cor: CORES_TOTAL.juros },
                  ...(res.r.pagamentos ? [{ k: "Pagamentos abatidos", v: `− ${brl(Math.abs(res.r.pagamentos))}`, cor: CORES_TOTAL.pagamentos, neg: true }] : []),
                  { k: "Saldo atualizado", v: brl(res.r.saldo), cor: "#075f55" },
                  ...(Number(res.entrada.multaPct) ? [{ k: `Multa (${pct(Number(res.entrada.multaPct), 2)})`, v: brl(res.r.multa), cor: CORES_TOTAL.multa }] : []),
                  ...(Number(res.entrada.honorariosPct) ? [{ k: `Honorários (${pct(Number(res.entrada.honorariosPct), 2)})`, v: brl(res.r.honorarios), cor: CORES_TOTAL.honorarios }] : []),
                ].map((it, i) => (
                  <div key={it.k} className="calc-cartao rounded-xl border border-line bg-sheet p-3.5" style={{ animationDelay: `${i * 50}ms` }}>
                    <dt className="flex items-center gap-2 text-small text-muted">
                      <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: it.cor }} />{it.k}
                    </dt>
                    <dd className={`mt-1 tabular text-heading font-semibold [overflow-wrap:anywhere] ${"neg" in it && it.neg ? "text-danger" : "text-ink"}`}>{it.v}</dd>
                  </div>
                ))}
              </dl>

              {/* Composição do total (barra colorida) */}
              {(() => {
                const partes = composicaoTotal(res.entrada, res.r).filter((p) => p.fracao > 0);
                if (!partes.length) return null;
                const fmt = (x: number) => `${(x * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
                return (
                  <figure className="space-y-2">
                    <figcaption className="text-ui text-ink">Composição do valor</figcaption>
                    <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-sunken" role="img"
                      aria-label={partes.map((p) => `${p.rotulo} ${fmt(p.fracao)}`).join(", ")}>
                      {partes.map((p, i) => (
                        <span key={p.chave} className="calc-barra h-full" style={{ width: `${p.fracao * 100}%`, background: p.cor, animationDelay: `${120 + i * 90}ms` }} />
                      ))}
                    </div>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-2">
                      {partes.map((p) => (
                        <li key={p.chave} className="flex items-center gap-1.5">
                          <span aria-hidden className="size-2.5 rounded-sm" style={{ background: p.cor }} />{p.rotulo}
                          <span className="tabular text-muted">{fmt(p.fracao)}</span>
                        </li>
                      ))}
                    </ul>
                  </figure>
                );
              })()}

              {res.r.avisos.length ? (
                <ul className="space-y-1.5 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small">
                  {res.r.avisos.map((a) => (
                    <li key={a} className="flex gap-2 text-warn-700"><TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />{a}</li>
                  ))}
                </ul>
              ) : null}
              <div className="space-y-1">
                <p className="flex gap-2 text-small text-ink-2"><Info size={14} aria-hidden className="mt-0.5 shrink-0" />{AVISO_GERAL}</p>
                <p className="text-caption text-muted">
                  Índices: Banco Central do Brasil (SGS).{" "}
                  {Object.entries(res.info).map(([k, v]) => `${SERIES_SGS[k as SerieKey].nome}: último publicado ${v?.ultimo ? mesBR(v.ultimo) : "—"} (${v?.fonte})`).join(" · ")}
                </p>
              </div>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-line p-4">
              <h3 className="text-heading text-ink">Memória de cálculo</h3>
              <p className="text-small text-muted">Por parcela, mês a mês. Fator e valor corrigido acumulados até o mês; juros do mês sobre o valor corrigido final.</p>
            </div>
            {res.r.parcelas.map((p, i) => {
              const chave = `${p.tipo}-${p.id ?? i}`;
              const aberta = !!memoriaAberta[chave];
              return (
                <div key={chave} className="border-b border-line last:border-b-0">
                  <button type="button" className="flex w-full flex-wrap items-baseline justify-between gap-2 p-4 text-left hover:bg-sunken/60 print:hidden"
                    aria-expanded={aberta} onClick={() => setMemoriaAberta((m) => ({ ...m, [chave]: !aberta }))}>
                    <span className="text-ui text-ink">{p.tipo === "pagamento" ? "(−) Pagamento" : "Parcela"} {p.descricao ? `“${p.descricao}” ` : ""}— {brl(p.valor)} em {dataBR(p.data)}</span>
                    <span className="tabular text-small text-ink-2">corrigido {brl(p.corrigido)} + juros {brl(p.juros)} = <strong className="text-ink">{brl(p.atualizado)}</strong> {aberta ? "▴" : "▾"}</span>
                  </button>
                  <p className="hidden px-1 pt-3 text-ui text-ink print:block">
                    {p.tipo === "pagamento" ? "(−) Pagamento" : "Parcela"} {p.descricao ? `“${p.descricao}” ` : ""}— {brl(p.valor)} em {dataBR(p.data)}: corrigido {brl(p.corrigido)} + juros {brl(p.juros)} = {brl(p.atualizado)}
                  </p>
                  <div className={`overflow-x-auto px-4 pb-4 ${aberta ? "" : "hidden print:block"}`}>
                    <table className="w-full min-w-[640px] text-small">
                      <thead>
                        <tr className="border-b border-line text-left text-caption text-muted">
                          <th className="py-1.5 pr-3 font-medium">Mês</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Índice do mês</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Fator acumulado</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Valor corrigido</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Juros do mês</th>
                          <th className="py-1.5 text-right font-medium">Juros do mês (R$)</th>
                        </tr>
                      </thead>
                      <tbody className="tabular">
                        {p.linhas.map((l) => (
                          <tr key={l.mes} className="border-b border-line/50">
                            <td className="py-1 pr-3">{mesBR(l.mes)}</td>
                            <td className="py-1 pr-3 text-right">{l.indicePct === null ? "—" : pct(l.indicePct)}{l.estimado ? " *" : ""}</td>
                            <td className="py-1 pr-3 text-right">{l.fatorAcumulado.toLocaleString("pt-BR", { minimumFractionDigits: 6, maximumFractionDigits: 6 })}</td>
                            <td className="py-1 pr-3 text-right">{brl(l.valorCorrigido)}</td>
                            <td className="py-1 pr-3 text-right">{l.jurosPct ? pct(l.jurosPct) : "—"}</td>
                            <td className="py-1 text-right">{l.jurosValor ? brl(l.jurosValor) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="font-medium text-ink">
                          <td className="pt-2 pr-3">Total</td>
                          <td className="pt-2 pr-3" />
                          <td className="pt-2 pr-3 text-right tabular">{p.fator.toLocaleString("pt-BR", { minimumFractionDigits: 6, maximumFractionDigits: 6 })}</td>
                          <td className="pt-2 pr-3 text-right tabular">{brl(p.corrigido)}</td>
                          <td className="pt-2 pr-3 text-right tabular">{pct(p.jurosPct)}</td>
                          <td className="pt-2 text-right tabular">{brl(p.juros)}</td>
                        </tr>
                      </tfoot>
                    </table>
                    {p.linhas.some((l) => l.estimado) ? <p className="mt-2 text-caption text-muted">* Índice ainda não publicado: repetido o último disponível.</p> : null}
                    {p.jurosDesde ? <p className="mt-1 text-caption text-muted">Juros desde {dataBR(p.jurosDesde)}.</p> : null}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="hidden text-caption text-muted print:block">Gerado pelo advogando.io em {dataBR(hoje)}. Arredondamento em centavos apenas no total.</p>
        </section>
      ) : null}
    </div>
  );
}
