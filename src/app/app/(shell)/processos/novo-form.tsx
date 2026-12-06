"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { cnjDigits, isValidCNJ, maskCNJInput, tribunalFromCNJ, calendarioContagem, escoposFeriados, type CalendarioContagem } from "@/lib/cnj";
import { MaskedInput } from "@/components/app/masked-input";
import {
  cadastrarProcesso, checarNumeroProcesso, consultarDjenProcesso, completarComIA, leituraDoTribunal,
  type ConsultaDjen, type SugestaoIA, type LeituraTribunal,
} from "../../_actions/processos";
import { ClienteCombobox } from "./cliente-combobox";
import { AREAS, FASES, POLOS, POLO_CURTO, maskValorInput, nomeNorm, nomeExibicao, valorInput, type Polo, type Origem } from "./dados";
import { OrigemTag, SugestoesIA } from "./ia-sugestoes";

const SELO: Record<CalendarioContagem["tipo"], string> = {
  tribunal: "border-brand-100 bg-brand-50",
  nacional: "border-deadline-soon-line bg-deadline-soon-bg",
  desconhecido: "border-line bg-sunken",
};

/** Selo do calendário usado na contagem de prazo do processo (item 17). */
export function CalendarioSelo({ cal, compact = false }: { cal: CalendarioContagem; compact?: boolean }) {
  return (
    <div className={`rounded-[14px] border px-4 py-3 text-sm ${SELO[cal.tipo]}`} role="note">
      <p className="font-semibold">
        <span aria-hidden className="mr-1.5">{cal.tipo === "tribunal" ? "✓" : "!"}</span>
        {cal.titulo}
      </p>
      {!compact && <p className="mt-0.5 text-small text-ink-2">{cal.detalhe}</p>}
    </div>
  );
}

type Field =
  | "numero" | "tribunal" | "classe" | "orgao" | "area" | "fase" | "valor_causa" | "responsible_id" | "polo"
  | "client_id" | "cliente_parte" | "novo_cliente_nome" | "novo_cliente_doc" | "novo_cliente_tel" | "partes" | "notes";
const FIELDS: Field[] = ["numero", "tribunal", "classe", "orgao", "area", "fase", "valor_causa", "responsible_id", "polo", "client_id", "cliente_parte", "novo_cliente_nome", "novo_cliente_doc", "novo_cliente_tel", "partes", "notes"];

type Parte = { nome: string; polo: Polo; origem: Origem };
type ModoCliente = "depois" | "existente" | "parte" | "novo";
type CampoOrigem = "tribunal" | "classe" | "orgao" | "area" | "fase" | "valor_causa";

/**
 * Cadastro manual de processo: máscara e DV do CNJ ao digitar, aviso de já cadastrado, tribunal pelo J.TR,
 * consulta ao DJEN pelo número, "Completar com IA", partes, cliente (existente, uma das partes ou novo)
 * e busca de 30 dias de publicações.
 */
export function NovoProcessoForm({ clients, escoposComFeriados, membros, userId, iaLigada = true, numeroInicial = "", clienteInicial = "", verClientes = true }: {
  clients: { id: string; name: string }[];
  /** Cliente vindo da URL (?cliente=, da ficha do cliente): já abre escolhido. */
  clienteInicial?: string;
  /** Número vindo da URL (?numero=), por exemplo da busca geral: já abre preenchido. */
  numeroInicial?: string;
  escoposComFeriados: string[];
  membros: { id: string; nome: string; curto: string }[];
  userId: string;
  iaLigada?: boolean;
  /** Sem cliente.ver: não oferece "Cliente já cadastrado" (a lista de clientes não vem). */
  verClientes?: boolean;
}) {
  const [pending, start] = useTransition();
  const [consultando, startConsulta] = useTransition();
  const [lendoIA, startIA] = useTransition();
  const [formKey, setFormKey] = useState(0);
  const [numero, setNumero] = useState(() => maskCNJInput(numeroInicial));
  const [tribunal, setTribunal] = useState("");
  const [classe, setClasse] = useState("");
  const [orgao, setOrgao] = useState("");
  const [area, setArea] = useState("");
  const [fase, setFase] = useState("conhecimento");
  const [valor, setValor] = useState("");
  const [origem, setOrigem] = useState<Partial<Record<CampoOrigem, Origem>>>({});
  const [partes, setPartes] = useState<Parte[]>([]);
  const [novaParte, setNovaParte] = useState<{ nome: string; polo: Polo }>({ nome: "", polo: "ativo" });
  const [modo, setModo] = useState<ModoCliente>(clienteInicial ? "existente" : "depois");
  const [clientId, setClientId] = useState(clienteInicial);
  const [parteIdx, setParteIdx] = useState("");
  const [polo, setPolo] = useState("");
  const [buscar, setBuscar] = useState(true);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [existe, setExiste] = useState<{ id: string } | null>(null);
  const [consulta, setConsulta] = useState<ConsultaDjen | null>(null);
  const [consultaErro, setConsultaErro] = useState<string | null>(null);
  const [sugestoes, setSugestoes] = useState<SugestaoIA[] | null>(null);
  const [iaErro, setIaErro] = useState<string | null>(null);
  const [editado, setEditado] = useState(false);

  const digits = cnjDigits(numero);
  const completo = digits.length === 20;
  const valido = completo && isValidCNJ(digits);
  const deduzido = valido ? tribunalFromCNJ(digits) : null;
  const tribEfetivo = tribunal.trim().toUpperCase() || deduzido;
  const cal = useMemo(() => {
    if (!valido && !tribunal.trim()) return null;
    const have = escoposComFeriados.filter((s) => escoposFeriados(tribEfetivo).includes(s.toUpperCase()));
    return calendarioContagem(tribEfetivo, have);
  }, [valido, tribunal, tribEfetivo, escoposComFeriados]);

  // Número completo e válido: confere se já está cadastrado
  useEffect(() => {
    setExiste(null);
    setConsulta(null);
    setConsultaErro(null);
    setSugestoes(null);
    setIaErro(null);
    if (!valido) return;
    let vivo = true;
    checarNumeroProcesso(digits).then((r) => { if (vivo && r.ok) setExiste(r.existe ? { id: r.existe.id } : null); }, () => {});
    return () => { vivo = false; };
  }, [valido, digits]);

  // Leitura automática de andamentos (DataJud) do tribunal: consulta depois de uma pausa na digitação
  const [leitura, setLeitura] = useState<LeituraTribunal | null>(null);
  const tribDigitado = tribunal.trim().toUpperCase();
  useEffect(() => {
    setLeitura(null);
    if (!valido) return;
    let vivo = true;
    const t = setTimeout(() => {
      leituraDoTribunal(digits, tribDigitado || undefined).then((r) => { if (vivo && r.ok) setLeitura(r); }, () => {});
    }, tribDigitado ? 500 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [valido, digits, tribDigitado]);

  // Clientes já cadastrados com o mesmo nome de uma parte
  const clientePorNome = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const c of clients) m.set(nomeNorm(c.name), c);
    return m;
  }, [clients]);

  const sujo = !!(numero || tribunal || classe || orgao || area || fase !== "conhecimento" || valor || partes.length || modo !== "depois");
  /*
   * "Sair sem salvar" (NewPanel/isFormDirty): os campos são controlados e o React espelha value em defaultValue,
   * então a comparação campo a campo não vê diferença. O formulário marca data-dirty="1" quando a pessoa
   * mexe em algo (editado) ou quando há dados vindos do DJEN/IA. Número e cliente vindos da URL não contam.
   */
  const alterado = editado || !!(tribunal || classe || orgao || area || valor || partes.length) || fase !== "conhecimento";
  const numeroErro = errors.numero ?? (completo && !valido ? "Dígito verificador não confere. Confira o número." : undefined);
  const errId = (f: Field) => `np-${f}-erro`;
  const errMsg = (f: Field) => errors[f] ? <span id={errId(f)} role="alert" className="mt-1 block text-small text-danger">{errors[f]}</span> : null;
  const aria = (f: Field) => ({ "aria-invalid": errors[f] ? true : undefined, "aria-describedby": errors[f] ? errId(f) : undefined });

  function limpar() {
    setNumero(""); setTribunal(""); setClasse(""); setOrgao(""); setArea(""); setFase("conhecimento"); setValor("");
    setOrigem({}); setPartes([]); setNovaParte({ nome: "", polo: "ativo" }); setModo("depois"); setClientId(""); setParteIdx(""); setPolo(""); setBuscar(true);
    setErrors({}); setConsulta(null); setConsultaErro(null); setSugestoes(null); setIaErro(null); setExiste(null);
    setEditado(false);
    setFormKey((k) => k + 1);
  }

  function addPartes(novas: Parte[]) {
    setPartes((atual) => {
      const out = [...atual];
      for (const p of novas) if (!out.some((x) => x.polo === p.polo && nomeNorm(x.nome) === nomeNorm(p.nome))) out.push(p);
      return out;
    });
  }

  function consultar() {
    if (!valido) return;
    setConsultaErro(null);
    startConsulta(async () => {
      const r = await consultarDjenProcesso(digits);
      if (!r.ok) { setConsultaErro(r.error); return; }
      setConsulta(r);
      if (r.existe) setExiste(r.existe);
      if (!r.encontrado) return;
      const o: Partial<Record<CampoOrigem, Origem>> = { ...origem };
      if (r.tribunal && !tribunal.trim() && r.tribunal !== deduzido) { setTribunal(r.tribunal); o.tribunal = "djen"; }
      if (r.classe && !classe.trim()) { setClasse(r.classe); o.classe = "djen"; }
      if (r.orgao && !orgao.trim()) { setOrgao(r.orgao); o.orgao = "djen"; }
      setOrigem(o);
      addPartes(r.partes.map((p) => ({ nome: p.nome, polo: p.polo, origem: "djen" as const })));
    });
  }

  function lerComIA() {
    if (!valido) return;
    setIaErro(null);
    startIA(async () => {
      const r = await completarComIA({ numero: digits });
      if (!r.ok) { setIaErro(r.error); return; }
      setSugestoes(r.sugestoes);
    });
  }

  function usarSugestoes(lista: SugestaoIA[]) {
    const o: Partial<Record<CampoOrigem, Origem>> = { ...origem };
    const ps: Parte[] = [];
    for (const s of lista) {
      if (s.campo === "classe") { setClasse(s.valor); o.classe = "ia"; }
      else if (s.campo === "orgao") { setOrgao(s.valor); o.orgao = "ia"; }
      else if (s.campo === "area") { setArea(s.valor); o.area = "ia"; }
      else if (s.campo === "fase") { setFase(s.valor); o.fase = "ia"; }
      else if (s.campo === "valor_causa") { setValor(valorInput(Number(s.valor))); o.valor_causa = "ia"; }
      else if (s.campo === "parte" && s.polo) ps.push({ nome: s.valor, polo: s.polo, origem: "ia" });
    }
    setOrigem(o);
    if (ps.length) addPartes(ps);
    // Usou todas: fecha o quadro (senão apareceria "a IA não achou nada")
    setSugestoes((atual) => { const n = (atual ?? []).filter((s) => !lista.includes(s)); return n.length ? n : null; });
    return Promise.resolve({ ok: true as const });
  }

  const manual = (campo: CampoOrigem) => setOrigem((o) => {
    if (!o[campo] || o[campo] === "manual") return o;
    const n = { ...o };
    n[campo] = "manual";
    return n;
  });

  function enviar(fd: FormData) {
    setErrors({}); setMsg(null);
    start(async () => {
      const r = await cadastrarProcesso(fd);
      if (r.ok) {
        const n = r.inseridas;
        const pubs = !r.buscou
          ? "As publicações novas chegam pela captura."
          : n === null
          ? "Não deu para consultar o DJEN agora; as publicações chegam pela captura."
          : n > 0 ? `Trouxemos ${n} publicaç${n === 1 ? "ão" : "ões"} dos últimos 30 dias.` : "Nenhuma publicação nos últimos 30 dias.";
        limpar();
        setMsg({ ok: true, text: `Processo cadastrado${r.clienteCriado ? " com o cliente novo" : ""}. ${pubs}`, href: `/app/processos/${r.id}` });
        return;
      }
      const f = r.field as Field | undefined;
      if (f && FIELDS.includes(f)) { const e2: Partial<Record<Field, string>> = {}; e2[f] = r.error; setErrors(e2); }
      else setMsg({ ok: false, text: r.error });
    });
  }

  /** Nada no DJEN: grava só o número (tribunal pelo J.TR), sem cliente, sem partes e sem nova busca. */
  function cadastrarSoNumero() {
    if (!valido || existe) return;
    const fd = new FormData();
    fd.set("numero", digits);
    fd.set("responsible_id", userId);
    fd.set("client_mode", "depois");
    fd.set("buscar", "0");
    enviar(fd);
  }

  const parteEscolhida = parteIdx !== "" ? partes[Number(parteIdx)] : undefined;
  const clienteIgual = parteEscolhida ? clientePorNome.get(nomeNorm(parteEscolhida.nome)) : undefined;

  return (
    <form key={formKey} className="grid gap-4" noValidate aria-busy={pending} data-dirty={alterado ? "1" : undefined}
      onInput={() => { if (!editado) setEditado(true); }}
      onChange={() => { if (!editado) setEditado(true); }}
      // NewPanel, ao descartar, chama form.reset(): limpa também o estado (campos controlados)
      onReset={() => { limpar(); setMsg(null); }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valido) { setErrors({ numero: completo ? "Dígito verificador não confere. Confira o número." : "Informe os 20 dígitos do número CNJ." }); return; }
        if (existe) { setErrors({ numero: "Esse processo já está cadastrado." }); return; }
        const fd = new FormData(e.currentTarget);
        fd.set("partes_json", JSON.stringify(partes));
        fd.set("origem_json", JSON.stringify(origem));
        fd.set("client_mode", modo);
        fd.set("buscar", buscar ? "1" : "0");
        enviar(fd);
      }}>
      {/* ---------- Número ---------- */}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
        <label className="text-sm font-medium text-ink" htmlFor="np-numero">Número CNJ
          <MaskedInput key={`n-${formKey}`} mask="cnj" id="np-numero" name="numero" required defaultValue={formKey === 0 ? numeroInicial : ""} className="input mono mt-1" placeholder="0000000-00.0000.0.00.0000"
            onValueChange={(v) => { setNumero(v); if (errors.numero) setErrors((p) => ({ ...p, numero: undefined })); }} error={numeroErro} />
          {valido && deduzido && !existe && <span className="hint block">Tribunal pelo número: <strong className="text-ink">{deduzido}</strong></span>}
          {valido && !existe && leitura && (
            <span role="status" className={`mt-1 block text-small ${leitura.situacao === "lendo" ? "text-brand" : "text-ink-2"}`}>
              {leitura.situacao === "lendo"
                ? `Acompanhamos os andamentos do ${leitura.tribunal ?? "tribunal"} pela consulta pública do CNJ.`
                : leitura.situacao === "aguardando"
                ? `O ${leitura.tribunal ?? "tribunal"} tem consulta pública; os andamentos aparecem depois da próxima leitura.`
                : leitura.situacao === "com_erro"
                ? `A consulta pública do ${leitura.tribunal ?? "tribunal"} está instável agora; tentamos de novo sozinhos.`
                : "Este tribunal ainda não tem leitura automática de andamentos. As publicações do DJEN chegam normalmente."}
            </span>
          )}
          {existe && (
            <span role="status" className="mt-1 block text-small text-danger">
              Esse processo já está cadastrado. <Link href={`/app/processos/${existe.id}`} className="btn-link">Abrir o processo</Link>
            </span>
          )}
        </label>
        <div className="flex flex-wrap gap-2 sm:pt-6">
          <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={!valido || consultando || !!existe} onClick={consultar}
            aria-describedby="np-consulta-ajuda">
            <Search size={14} aria-hidden />{consultando ? "Consultando…" : "Consultar no DJEN"}
          </button>
          {iaLigada && (
            <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={!valido || lendoIA || !!existe} onClick={lerComIA}>
              <Sparkles size={14} aria-hidden />{lendoIA ? "Lendo publicações…" : "Completar com IA"}
            </button>
          )}
        </div>
      </div>
      <p id="np-consulta-ajuda" className="hint -mt-2">A consulta preenche tribunal, vara, classe e partes com o que está no DJEN. Nada é gravado até você cadastrar.</p>

      {consultaErro && <p role="alert" className="text-sm text-danger">{consultaErro}</p>}
      {consulta && (
        <div role="status" className={`rounded-[14px] border px-4 py-3 text-sm ${consulta.encontrado ? "border-brand/30 bg-brand-50" : "border-line bg-sunken"}`}>
          {consulta.encontrado ? (
            <>
              <p className="font-semibold">
                Encontramos {consulta.total} comunicaç{consulta.total === 1 ? "ão" : "ões"} no DJEN.
                {consulta.ultimas[0] && <> A mais recente é de {consulta.ultimas[0].data.split("-").reverse().join("/")}{consulta.ultimas[0].documento ? ` (${consulta.ultimas[0].documento})` : ""}.</>}
              </p>
              <p className="mt-0.5 text-small text-ink-2">Preenchemos o que estava vazio. Confira e ajuste antes de cadastrar.</p>
              {consulta.advogados.length > 0 && (
                <p className="mt-1 text-small text-ink-2">Advogados intimados: {consulta.advogados.slice(0, 4).map((a) => `${a.nome} (OAB ${a.oab})`).join("; ")}{consulta.advogados.length > 4 ? ` e mais ${consulta.advogados.length - 4}` : ""}.</p>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1">Nada no DJEN para esse número. Dá para cadastrar só com o número: as próximas publicações chegam pela captura.</p>
              <button type="button" className="btn-ghost" disabled={pending || !!existe} onClick={cadastrarSoNumero}>
                {pending ? "Cadastrando…" : "Cadastrar só com o número"}
              </button>
            </div>
          )}
        </div>
      )}
      {iaErro && <p role="alert" className="text-sm text-danger">{iaErro}</p>}
      {sugestoes && (
        <SugestoesIA sugestoes={sugestoes} onUsar={usarSugestoes} onIgnorar={(s) => setSugestoes((a) => { const n = (a ?? []).filter((x) => x !== s); return n.length ? n : null; })}
          vazio="A IA não achou nada com citação no texto para completar." />
      )}

      {/* ---------- Dados ---------- */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-ink" htmlFor="np-tribunal">
          <span className="flex items-center gap-2">Tribunal <OrigemTag o={origem.tribunal} /></span>
          <input id="np-tribunal" name="tribunal" className="input mt-1 uppercase" placeholder={deduzido ?? "TJSP"} maxLength={20}
            value={tribunal} onChange={(e) => { setTribunal(e.target.value); manual("tribunal"); }} {...aria("tribunal")} />
          {errMsg("tribunal")}
          {!errors.tribunal && <span className="hint block">Em branco, usamos o do número.</span>}
        </label>
        <label className="text-sm font-medium text-ink" htmlFor="np-classe">
          <span className="flex items-center gap-2">Classe <OrigemTag o={origem.classe} /></span>
          <input id="np-classe" name="classe" className="input mt-1" placeholder="Procedimento comum cível" maxLength={120}
            value={classe} onChange={(e) => { setClasse(e.target.value); manual("classe"); }} {...aria("classe")} />
          {errMsg("classe")}
        </label>
        <label className="text-sm font-medium text-ink sm:col-span-2" htmlFor="np-orgao">
          <span className="flex items-center gap-2">Vara ou órgão <OrigemTag o={origem.orgao} /></span>
          <input id="np-orgao" name="orgao" className="input mt-1" placeholder="1ª Vara Cível de Campinas" maxLength={200}
            value={orgao} onChange={(e) => { setOrgao(e.target.value); manual("orgao"); }} {...aria("orgao")} />
          {errMsg("orgao")}
        </label>
        <label className="text-sm font-medium text-ink" htmlFor="np-area">
          <span className="flex items-center gap-2">Área <OrigemTag o={origem.area} /></span>
          <select id="np-area" name="area" className="input mt-1" value={area} onChange={(e) => { setArea(e.target.value); manual("area"); }} {...aria("area")}>
            <option value="">Não informada</option>
            {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {errMsg("area")}
        </label>
        <label className="text-sm font-medium text-ink" htmlFor="np-resp">Responsável
          <select id="np-resp" name="responsible_id" className="input mt-1" defaultValue={userId} {...aria("responsible_id")}>
            {membros.length ? membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>) : <option value={userId}>Você</option>}
          </select>
          {errMsg("responsible_id")}
        </label>
      </div>

      <details className="rounded-[14px] border border-line bg-canvas/50 px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">Mais detalhes: fase, valor da causa e anotações</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-ink" htmlFor="np-fase">
            <span className="flex items-center gap-2">Fase <OrigemTag o={origem.fase} /></span>
            <select id="np-fase" name="fase" className="input mt-1" value={fase} onChange={(e) => { setFase(e.target.value); manual("fase"); }} {...aria("fase")}>
              {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {errMsg("fase")}
          </label>
          <label className="text-sm font-medium text-ink" htmlFor="np-valor">
            <span className="flex items-center gap-2">Valor da causa <OrigemTag o={origem.valor_causa} /></span>
            <span className="relative mt-1 block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden>R$</span>
              <input id="np-valor" name="valor_causa" className="input pl-9" inputMode="numeric" placeholder="0,00" maxLength={22}
                value={valor} onChange={(e) => { setValor(maskValorInput(e.target.value)); manual("valor_causa"); }} {...aria("valor_causa")} />
            </span>
            {errMsg("valor_causa")}
          </label>
          <label className="text-sm font-medium text-ink sm:col-span-2" htmlFor="np-notes">Anotações
            <textarea id="np-notes" name="notes" className="input mt-1" rows={3} maxLength={4000} {...aria("notes")} />
            {errMsg("notes")}
          </label>
        </div>
      </details>

      {/* ---------- Partes ---------- */}
      <fieldset className="rounded-[14px] border border-line bg-canvas/50 px-4 py-3">
        <legend className="px-1 text-overline text-ink-2">Partes</legend>
        {partes.length ? (
          <ul className="mt-1 divide-y divide-line text-sm">
            {partes.map((p, i) => (
              <li key={`${p.polo}-${p.nome}`} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="badge border-line bg-sunken text-ink-2">{POLO_CURTO[p.polo]}</span>
                <span className="min-w-0 flex-1">{nomeExibicao(p.nome)}</span>
                <OrigemTag o={p.origem} />
                <button type="button" className="btn-link text-small" aria-label={`Remover ${p.nome}`}
                  onClick={() => {
                    setPartes((a) => a.filter((_, j) => j !== i));
                    if (parteIdx !== "") { const k = Number(parteIdx); if (k === i) setParteIdx(""); else if (k > i) setParteIdx(String(k - 1)); }
                  }}>
                  <X size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="hint">Nenhuma parte ainda. Consulte o DJEN ou inclua abaixo.</p>}
        {errMsg("partes")}
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="min-w-48 flex-1 text-small font-medium text-ink-2" htmlFor="np-parte-nome">Nome da parte
            <input id="np-parte-nome" className="input mt-1" maxLength={200} value={novaParte.nome}
              onChange={(e) => setNovaParte((n) => ({ ...n, nome: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.currentTarget.form?.querySelector("#np-parte-add") as HTMLButtonElement | null)?.click(); } }} />
          </label>
          <label className="text-small font-medium text-ink-2" htmlFor="np-parte-polo">Polo
            <select id="np-parte-polo" className="input mt-1" value={novaParte.polo} onChange={(e) => setNovaParte((n) => ({ ...n, polo: e.target.value as Polo }))}>
              {POLOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <button id="np-parte-add" type="button" className="btn-ghost" disabled={novaParte.nome.trim().length < 2}
            onClick={() => { addPartes([{ nome: novaParte.nome.trim(), polo: novaParte.polo, origem: "manual" }]); setNovaParte((n) => ({ ...n, nome: "" })); }}>
            Incluir parte
          </button>
        </div>
      </fieldset>

      {/* ---------- Cliente ---------- */}
      <fieldset className="rounded-[14px] border border-line bg-canvas/50 px-4 py-3">
        <legend className="px-1 text-overline text-ink-2">Quem é o seu cliente?</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm" role="radiogroup" aria-label="Cliente do processo">
          {([["depois", "Escolher depois"], ["existente", "Cliente já cadastrado"], ["parte", "Uma das partes"], ["novo", "Novo cliente"]] as [ModoCliente, string][]).filter(([k]) => verClientes || k !== "existente").map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input type="radio" name="np-modo" value={k} checked={modo === k} onChange={() => setModo(k)} disabled={k === "parte" && !partes.length} />
              {l}{k === "parte" && !partes.length && <span className="text-small font-normal text-muted"> (inclua as partes)</span>}
            </label>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {modo === "existente" && (
            <div>
              <ClienteCombobox id="np-client" clients={clients} value={clientId} onChange={setClientId} error={errors.client_id} />
              {!clients.length && <span className="hint block">Nenhum cliente cadastrado ainda. Use &quot;Novo cliente&quot;.</span>}
            </div>
          )}
          {modo === "parte" && (
            <label className="text-sm font-medium text-ink" htmlFor="np-cliente-parte">Parte que é o seu cliente
              <select id="np-cliente-parte" name="cliente_parte" className="input mt-1" value={parteIdx}
                onChange={(e) => { setParteIdx(e.target.value); const p = partes[Number(e.target.value)]; if (p && p.polo !== "outro") setPolo(p.polo); }} {...aria("cliente_parte")}>
                <option value="">Escolha…</option>
                {partes.map((p, i) => <option key={`${p.polo}-${p.nome}`} value={String(i)}>{nomeExibicao(p.nome)} · {POLO_CURTO[p.polo]}</option>)}
              </select>
              {errMsg("cliente_parte")}
              {clienteIgual ? (
                <span className="mt-1 block text-small">
                  Já existe o cliente <strong>{clienteIgual.name}</strong>.{" "}
                  <button type="button" className="btn-link" onClick={() => { setModo("existente"); setClientId(clienteIgual.id); }}>Usar o cadastro existente</button>
                </span>
              ) : parteEscolhida && <span className="hint block">Vamos cadastrar o cliente com esse nome. Complete CPF e contato depois.</span>}
            </label>
          )}
          {modo === "novo" && (
            <>
              <label className="text-sm font-medium text-ink" htmlFor="np-cli-nome">Nome do cliente
                <input id="np-cli-nome" name="novo_cliente_nome" className="input mt-1" maxLength={160} autoComplete="off" {...aria("novo_cliente_nome")} />
                {errMsg("novo_cliente_nome")}
              </label>
              <label className="text-sm font-medium text-ink" htmlFor="np-cli-doc">CPF ou CNPJ <span className="font-normal text-muted">(opcional)</span>
                <MaskedInput mask="doc" id="np-cli-doc" name="novo_cliente_doc" className="input mt-1" error={errors.novo_cliente_doc} />
              </label>
              <label className="text-sm font-medium text-ink" htmlFor="np-cli-tel">Celular <span className="font-normal text-muted">(opcional)</span>
                <MaskedInput mask="phone" id="np-cli-tel" name="novo_cliente_tel" className="input mt-1" placeholder="(11) 91234-5678" error={errors.novo_cliente_tel} />
              </label>
            </>
          )}
          {modo !== "depois" && (
            <label className="text-sm font-medium text-ink" htmlFor="np-polo">Polo do cliente
              <select id="np-polo" name="polo" className="input mt-1" value={polo} onChange={(e) => setPolo(e.target.value)} {...aria("polo")}>
                <option value="">Não informado</option>
                {POLOS.filter(([k]) => k !== "outro").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              {errMsg("polo")}
            </label>
          )}
        </div>
      </fieldset>

      {cal && <CalendarioSelo cal={cal} />}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={buscar} onChange={(e) => setBuscar(e.target.checked)} />
        Buscar as publicações dos últimos 30 dias no DJEN
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending || !!existe}>{pending ? "Cadastrando…" : "Cadastrar processo"}</button>
        {sujo && !pending && (
          <button type="button" className="btn-link text-sm" onClick={() => { if (window.confirm("Descartar o que foi preenchido?")) { limpar(); setMsg(null); } }}>Descartar</button>
        )}
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>
            {msg.text}{msg.href && <> <Link href={msg.href} className="btn-link">Abrir processo</Link></>}
          </span>
        )}
      </div>
    </form>
  );
}
