"use client";
import { confirmarDescarte } from "@/components/app/descartar";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/link";
import { X, UserPlus, Search, Sparkles, FileSearch } from "lucide-react";
import { searchClients } from "@/app/app/actions";
import { cadastrarProcessoDaPublicacao } from "@/app/app/_actions/publicacoes";
import { consultarDjenProcesso, completarComIA, type ConsultaDjen, type SugestaoIA } from "@/app/app/_actions/processos";
import { SugestoesIA } from "@/app/app/(shell)/processos/ia-sugestoes";
import { AREAS, areaDeTexto } from "@/app/app/(shell)/processos/dados";

type Membro = { id: string; nome: string };
type Cliente = { id: string; name: string; document: string | null };
const CAMPOS = ["tribunal", "classe", "orgao", "area", "client_id", "client_name", "polo", "responsible_id", "notes"] as const;
type Campo = (typeof CAMPOS)[number];

/**
 * Cadastro do processo a partir da publicação (item 94): número fixo, tribunal/classe/órgão já preenchidos,
 * área, cliente (busca ou novo, com sugestões das partes), polo, responsável, observações e,
 * para quem tem "prazo.confirmar" (prop `socio`), "confirmar o prazo agora" na mesma ação. Fechar com dados digitados pede confirmação.
 * "Consultar CNJ" (DJEN pelo número) e "Completar com IA" usam as mesmas ações do cadastro de processos:
 * só preenchem o que está vazio (CNJ) ou o que a pessoa escolher (IA).
 */
export function NovoProcessoDialog({
  publicationId, numeroMask, tribunal, classe, orgao, area, partes, membros, eu, prazo, socio, label = "Cadastrar este processo", className = "btn-primary", confirmarPadrao = false, iaLigada = true,
}: {
  publicationId: string;
  numeroMask: string;
  tribunal: string | null;
  classe: string | null;
  orgao: string | null;
  area?: string | null;
  partes: string[];
  membros: Membro[];
  eu: string;
  prazo: { id: string; titulo: string; fim: string | null } | null;
  socio: boolean;
  label?: string;
  className?: string;
  confirmarPadrao?: boolean;
  /** IA do escritório ligada (preferências): sem ela, o botão "Completar com IA" não aparece. */
  iaLigada?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={botao} type="button" className={className} onClick={() => setAberto(true)}>{label}</button>
      {/* Portal: fora de contêineres (@container, overflow) o modal cobre a tela inteira */}
      {aberto && createPortal(
        <Dialogo
          {...{ publicationId, numeroMask, tribunal, classe, orgao, area, partes, membros, eu, prazo, socio, iaLigada }}
          confirmarPadrao={confirmarPadrao}
          onClose={() => { setAberto(false); botao.current?.focus(); }}
        />,
        document.body,
      )}
    </>
  );
}

/**
 * Área sugerida (texto livre da IA, ex.: "Cível") → chave de AREAS (ex.: "civel"), aceita por processes_area_check.
 * Fonte única: areaDeTexto (processos/dados). Sem correspondência: "Escolher depois".
 */
const areaInicial = (a?: string | null): string => areaDeTexto(a) ?? "";

function Dialogo({ publicationId, numeroMask, tribunal, classe, orgao, area, partes: partesIniciais, membros, eu, prazo, socio, confirmarPadrao, iaLigada, onClose }: {
  publicationId: string; numeroMask: string; tribunal: string | null; classe: string | null; orgao: string | null; area?: string | null;
  partes: string[]; membros: Membro[]; eu: string; prazo: { id: string; titulo: string; fim: string | null } | null; socio: boolean;
  confirmarPadrao: boolean; iaLigada: boolean; onClose: () => void;
}) {
  const uid = useId();
  const digits = numeroMask.replace(/\D/g, "");

  // Campos controlados: "Consultar CNJ" e "Completar com IA" preenchem
  const [vTribunal, setTribunal] = useState(tribunal ?? "");
  const [vClasse, setClasse] = useState(classe ?? "");
  const [vOrgao, setOrgao] = useState(orgao ?? "");
  const [vArea, setArea] = useState(() => areaInicial(area));
  const [partes, setPartes] = useState<string[]>(partesIniciais);
  const addPartes = (nomes: string[]) => setPartes((atual) => {
    const out = [...atual];
    const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    for (const n of nomes) if (n && !out.some((x) => norm(x) === norm(n))) out.push(n);
    return out;
  });

  // Consultar CNJ (DJEN pelo número)
  const [consulta, setConsulta] = useState<ConsultaDjen | null>(null);
  const [consultaErro, setConsultaErro] = useState<string | null>(null);
  const [consultando, startConsulta] = useTransition();
  const consultar = () => {
    setConsultaErro(null);
    startConsulta(async () => {
      try {
        const r = await consultarDjenProcesso(digits);
        if (!r.ok) { setConsultaErro(r.error); return; }
        setConsulta(r);
        if (!r.encontrado) return;
        if (r.tribunal && !vTribunal.trim()) setTribunal(r.tribunal);
        if (r.classe && !vClasse.trim()) setClasse(r.classe);
        if (r.orgao && !vOrgao.trim()) setOrgao(r.orgao);
        addPartes(r.partes.map((p) => p.nome));
        setSujo(true);
      } catch { setConsultaErro("Não foi possível consultar agora. Tente de novo em instantes."); }
    });
  };

  // Completar com IA (lê as publicações do número no DJEN)
  const [sugestoes, setSugestoes] = useState<SugestaoIA[] | null>(null);
  const [iaErro, setIaErro] = useState<string | null>(null);
  const [lendo, startIA] = useTransition();
  const lerComIA = () => {
    setIaErro(null);
    startIA(async () => {
      try {
        const r = await completarComIA({ numero: digits });
        if (!r.ok) { setIaErro(r.error); return; }
        setSugestoes(r.sugestoes);
      } catch { setIaErro("A IA não respondeu agora. Tente de novo em instantes."); }
    });
  };
  const usarSugestoes = (lista: SugestaoIA[]) => {
    const nomes: string[] = [];
    for (const s of lista) {
      if (s.campo === "classe") setClasse(s.valor);
      else if (s.campo === "orgao") setOrgao(s.valor);
      else if (s.campo === "area" && AREAS.some(([k]) => k === s.valor)) setArea(s.valor);
      else if (s.campo === "parte") nomes.push(s.valor);
    }
    if (nomes.length) addPartes(nomes);
    setSujo(true);
    setSugestoes((atual) => { const n = (atual ?? []).filter((s) => !lista.includes(s)); return n.length ? n : null; });
    return Promise.resolve({ ok: true as const });
  };
  // Este cadastro não tem fase nem valor da causa: essas sugestões ficam para a ficha do processo
  const sugestoesUteis = sugestoes?.filter((s) => s.campo !== "fase" && s.campo !== "valor_causa") ?? null;
  const id = (c: string) => `${uid}-${c}`;
  const formRef = useRef<HTMLFormElement>(null);
  const primeiro = useRef<HTMLInputElement>(null);
  const [sujo, setSujo] = useState(false);
  const [erros, setErros] = useState<Partial<Record<Campo, string>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [pending, start] = useTransition();

  // Cliente: existente (busca) ou novo
  const [modoCliente, setModoCliente] = useState<"buscar" | "novo" | "depois">("depois");
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<Cliente[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [novoNome, setNovoNome] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fechar = useRef<() => void>(() => {});
  fechar.current = () => {
    if (!(sujo && !pending && !msg?.ok)) { onClose(); return; }
    void confirmarDescarte().then((sim) => { if (sim) onClose(); });
  };

  useEffect(() => {
    primeiro.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); fechar.current(); } };
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("keydown", esc, true); if (timer.current) clearTimeout(timer.current); };
  }, []);

  const buscar = (q: string) => {
    setBusca(q);
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setAchados([]); return; }
    timer.current = setTimeout(async () => {
      setBuscando(true);
      try { setAchados(((await searchClients(q)) ?? []).slice(0, 8)); } catch { setAchados([]); } finally { setBuscando(false); }
    }, 250);
  };

  const errMsg = (c: Campo) => erros[c] ? <span id={id(`${c}-erro`)} role="alert" className="mt-1 block text-xs text-danger">{erros[c]}</span> : null;
  const inv = (c: Campo) => ({ "aria-invalid": erros[c] ? true : undefined, "aria-describedby": erros[c] ? id(`${c}-erro`) : undefined });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim p-4 sm:pt-[6vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar.current(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={id("titulo")} aria-describedby={id("desc")} className="card w-full max-w-[640px] p-6 shadow-overlay">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={id("titulo")} className="text-heading text-ink">Cadastrar processo</h2>
            <p id={id("desc")} className="hint">Os dados da publicação já vêm preenchidos. Confira e complete o que souber.</p>
          </div>
          <button type="button" className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={() => fechar.current()}><X size={16} /></button>
        </div>

        <form ref={formRef} className="mt-4 grid gap-3 sm:grid-cols-2" noValidate
          onChange={() => setSujo(true)}
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            fd.set("client_id", modoCliente === "buscar" && cliente ? cliente.id : "");
            fd.set("client_name", modoCliente === "novo" ? novoNome.trim() : "");
            if (modoCliente === "novo" && novoNome.trim().length < 2) { setErros({ client_name: "Informe o nome do cliente (mínimo 2 letras)." }); return; }
            if (prazo) fd.set("deadline_id", prazo.id);
            setErros({}); setMsg(null);
            start(async () => {
              const r = await cadastrarProcessoDaPublicacao(publicationId, fd);
              if (!r.ok) {
                const f = r.field as Campo | undefined;
                if (f && (CAMPOS as readonly string[]).includes(f)) setErros({ [f]: r.error }); else setMsg({ ok: false, text: r.error });
                return;
              }
              const base = r.jaExistia ? "Este processo já estava cadastrado; a publicação foi ligada a ele." : "Processo cadastrado.";
              const conf = r.confirmado ? " Prazo confirmado: já está na Agenda e no Board." : "";
              const texto = `${base}${conf}${r.aviso ? ` ${r.aviso}` : ""}`;
              setSujo(false);
              // A página recarrega com o processo ligado (e este formulário sai da tela): o aviso vai para o rodapé.
              window.dispatchEvent(new CustomEvent("advogando:pub-toast", { detail: { texto } }));
              setMsg({ ok: true, text: texto, href: `/app/processos/${r.processId}` });
            });
          }}>
          <div className="sm:col-span-2">
            <span className="label">Número do processo</span>
            <p className="text-data rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-[0.875rem] text-ink">{numeroMask}</p>
            {digits.length === 20 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={consultando} onClick={consultar}
                  title="Busca o processo no DJEN e completa tribunal, classe, vara e partes que estiverem vazios">
                  <FileSearch size={14} aria-hidden />{consultando ? "Consultando…" : "Consultar CNJ"}
                </button>
                {iaLigada && (
                  <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={lendo} onClick={lerComIA}
                    title="Lê as publicações do processo e sugere classe, área, vara e partes, cada uma com o trecho citado">
                    <Sparkles size={14} aria-hidden />{lendo ? "Lendo as publicações…" : "Completar com IA"}
                  </button>
                )}
              </div>
            )}
            <div aria-live="polite">
              {consultaErro && <p role="alert" className="mt-2 text-xs text-danger">{consultaErro}</p>}
              {consulta && (
                <p className="mt-2 rounded-lg bg-sunken px-3 py-2 text-xs text-ink-2">
                  {consulta.encontrado
                    ? <>Encontrado no DJEN: {consulta.total === 1 ? "1 comunicação" : `${consulta.total} comunicações`}{consulta.tribunal ? ` · ${consulta.tribunal}` : ""}{consulta.orgao ? ` · ${consulta.orgao}` : ""}{consulta.partes.length ? ` · ${consulta.partes.length === 1 ? "1 parte" : `${consulta.partes.length} partes`} (nas sugestões do cliente)` : ""}. Completamos só os campos vazios.</>
                    : "Nada encontrado no DJEN para este número. Preencha à mão."}
                  {consulta.existe && <> <Link href={`/app/processos/${consulta.existe.id}`} className="btn-link text-xs">Este processo já está cadastrado</Link></>}
                </p>
              )}
              {iaErro && <p role="alert" className="mt-2 text-xs text-danger">{iaErro}</p>}
            </div>
            {sugestoesUteis && (
              <div className="mt-2">
                <SugestoesIA sugestoes={sugestoesUteis} onUsar={usarSugestoes} vazio="A IA não achou nada novo para sugerir."
                  onIgnorar={(s) => setSugestoes((atual) => { const n = (atual ?? []).filter((x) => x !== s); return n.length ? n : null; })} />
              </div>
            )}
          </div>
          <div>
            <label className="label" htmlFor={id("tribunal")}>Tribunal</label>
            <input ref={primeiro} id={id("tribunal")} name="tribunal" className="input uppercase" value={vTribunal} onChange={(e) => setTribunal(e.target.value)} maxLength={20} placeholder="TJSP" {...inv("tribunal")} />
            {errMsg("tribunal")}
          </div>
          <div>
            <label className="label" htmlFor={id("area")}>Área</label>
            <select id={id("area")} name="area" className="input" value={vArea} onChange={(e) => setArea(e.target.value)} {...inv("area")}>
              <option value="">Escolher depois</option>
              {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {errMsg("area")}
          </div>
          <div>
            <label className="label" htmlFor={id("classe")}>Classe</label>
            <input id={id("classe")} name="classe" className="input" value={vClasse} onChange={(e) => setClasse(e.target.value)} maxLength={120} placeholder="Procedimento comum cível" {...inv("classe")} />
            {errMsg("classe")}
          </div>
          <div>
            <label className="label" htmlFor={id("orgao")}>Vara ou órgão</label>
            <input id={id("orgao")} name="orgao" className="input" value={vOrgao} onChange={(e) => setOrgao(e.target.value)} maxLength={200} {...inv("orgao")} />
            {errMsg("orgao")}
          </div>

          <fieldset className="rounded-lg border border-line p-3 sm:col-span-2 [&>legend+*]:clear-both">
            <legend className="float-left w-full text-ui text-ink mb-2">Cliente</legend>
            <div className="flex flex-wrap gap-3 text-sm" role="radiogroup" aria-label="Como informar o cliente">
              {([["depois", "Escolher depois"], ["buscar", "Já cadastrado"], ["novo", "Novo cliente"]] as const).map(([k, l]) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5">
                  <input type="radio" name={id("modo")} className="size-4 accent-[var(--color-brand)]" checked={modoCliente === k} onChange={() => { setModoCliente(k); setErros({}); }} />{l}
                </label>
              ))}
            </div>
            {modoCliente === "buscar" && (
              <div className="mt-3">
                <label className="sr-only" htmlFor={id("busca")}>Buscar cliente por nome, CPF/CNPJ ou telefone</label>
                <div className="relative">
                  <Search size={14} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input id={id("busca")} className="input pl-8" placeholder="Nome, CPF/CNPJ ou telefone" value={busca} autoComplete="off"
                    onChange={(e) => buscar(e.target.value)} {...inv("client_id")} />
                </div>
                {errMsg("client_id")}
                {cliente && <p className="mt-2 text-sm">Selecionado: <strong>{cliente.name}</strong> <button type="button" className="btn-link text-xs" onClick={() => setCliente(null)}>trocar</button></p>}
                {!cliente && (
                  <ul className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-line" aria-live="polite" aria-busy={buscando || undefined}>
                    {achados.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-sunken focus:bg-sunken focus:outline-none" onClick={() => { setCliente(c); setSujo(true); }}>
                          {c.name}{c.document && <span className="mono ml-2 text-xs text-muted">{c.document}</span>}
                        </button>
                      </li>
                    ))}
                    {!achados.length && <li className="px-3 py-2 text-xs text-muted">{buscando ? "Buscando…" : busca.trim().length < 2 ? "Digite ao menos 2 letras." : "Nenhum cliente encontrado."}</li>}
                  </ul>
                )}
              </div>
            )}
            {modoCliente === "novo" && (
              <div className="mt-3">
                <label className="label" htmlFor={id("novo")}>Nome do cliente</label>
                <input id={id("novo")} className="input" value={novoNome} maxLength={160} onChange={(e) => { setNovoNome(e.target.value); setSujo(true); }} {...inv("client_name")} />
                {errMsg("client_name")}
                {partes.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-muted">Partes da publicação e do DJEN:</span>
                    {partes.slice(0, 10).map((p) => (
                      <button key={p} type="button" className="badge border-line bg-sheet hover:bg-sunken" onClick={() => { setNovoNome(p); setSujo(true); }}>
                        <UserPlus size={11} aria-hidden />{p}
                      </button>
                    ))}
                  </div>
                )}
                <p className="hint">Depois você completa CPF/CNPJ e contato na ficha do cliente.</p>
              </div>
            )}
          </fieldset>

          <div>
            <label className="label" htmlFor={id("polo")}>Polo do cliente</label>
            <select id={id("polo")} name="polo" className="input" defaultValue="" {...inv("polo")}>
              <option value="">Escolher depois</option><option value="ativo">Ativo (autor)</option><option value="passivo">Passivo (réu)</option><option value="terceiro">Terceiro</option>
            </select>
            {errMsg("polo")}
          </div>
          <div>
            <label className="label" htmlFor={id("resp")}>Responsável</label>
            <select id={id("resp")} name="responsible_id" className="input" defaultValue={eu} {...inv("responsible_id")}>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.id === eu ? `${m.nome} (você)` : m.nome}</option>)}
              {!membros.some((m) => m.id === eu) && <option value={eu}>Você</option>}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor={id("notes")}>Observações</label>
            <textarea id={id("notes")} name="notes" rows={2} className="input" maxLength={4000} {...inv("notes")} />
            {errMsg("notes")}
          </div>

          {prazo && (
            socio ? (
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-warn/40 bg-warn-50 p-3 text-sm sm:col-span-2">
                <input type="checkbox" name="confirmar" value="1" defaultChecked={confirmarPadrao} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
                <span>Confirmar também o prazo <strong>{prazo.titulo}</strong>{prazo.fim ? ` (vence ${prazo.fim.split("-").reverse().join("/")})` : ""}. Ele vai para a Agenda e o Board, com o responsável acima.</span>
              </label>
            ) : (
              <p className="rounded-lg bg-sunken p-3 text-small text-ink-2 sm:col-span-2">Depois do cadastro, o prazo fica aguardando confirmação de quem tem a permissão “Confirmar prazo” no escritório (titular, sócio ou função liberada).</p>
            )
          )}

          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            {!msg?.ok && <button className="btn-primary" disabled={pending}>{pending ? "Cadastrando…" : "Cadastrar processo"}</button>}
            <button type="button" className="btn-ghost" onClick={() => fechar.current()}>{msg?.ok ? "Fechar" : "Cancelar"}</button>
            {msg && (
              <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>
                {msg.text}{msg.href && <> <Link href={msg.href} className="btn-link">Abrir processo</Link></>}
              </p>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
