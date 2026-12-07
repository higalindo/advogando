"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, StickyNote, Trash2 } from "lucide-react";
import { anotarProcesso, apagarAnotacao } from "../../../_actions/processos";
import { Modal, useConfirmacao } from "../modal";
import { AJUDA_MOVIMENTO, ROTULO_MOVIMENTO, contarPorTipo, type TipoMovimento } from "@/lib/movimentos";

export type TipoItem = "publicacao" | "andamento" | "prazo" | "evento" | "tarefa" | "nota" | "registro";

export type ItemLinha = {
  id: string;
  tipo: TipoItem;
  /** ISO (data "AAAA-MM-DD" ou data e hora). Ordena a linha do tempo. */
  quando: string;
  /** Mostra a hora? (só eventos com hora, andamentos e registros) */
  comHora?: boolean;
  titulo: string;
  detalhe?: string | null;
  href?: string | null;
  selos?: { texto: string; tom: "brand" | "danger" | "warn" | "info" | "muted" }[];
  riscado?: boolean;
  /** false: some com "Só o principal" ligado (histórico, tarefas feitas, andamentos menores). */
  principal?: boolean;
  /** Links extras do item (ex.: certidão, documento no tribunal). */
  links?: { rotulo: string; href: string; externo?: boolean }[];
  /** Publicação: mostra "Avisar o cliente". */
  avisar?: boolean;
  /** Anotação: quem escreveu e se a pessoa pode apagar. */
  autor?: string | null;
  apagavel?: boolean;
  /** Andamento: tipo da movimentação (despacho, decisão, sentença…), por regras da TPU (src/lib/movimentos.ts). */
  mov?: TipoMovimento;
};

/** whatsapp/email: false quando o titular bloqueou o canal (aba Privacidade) ou pediu "não contatar" (canalLiberado). */
export type ContatoCliente = { id: string; nome: string; telefone: string | null; email: string | null; whatsapp: boolean; emailLiberado: boolean } | null;

const TIPOS: [TipoItem, string][] = [
  ["publicacao", "Publicações"],
  ["andamento", "Andamentos"],
  ["prazo", "Prazos"],
  ["evento", "Agenda"],
  ["tarefa", "Tarefas"],
  ["nota", "Anotações"],
  ["registro", "Histórico"],
];
const ROTULO: Record<TipoItem, string> = {
  publicacao: "Publicação", andamento: "Andamento", prazo: "Prazo", evento: "Agenda", tarefa: "Tarefa", nota: "Anotação", registro: "Histórico",
};
const COR: Record<TipoItem, string> = {
  publicacao: "bg-brand", andamento: "bg-info", prazo: "bg-danger", evento: "bg-warn", tarefa: "bg-ink-2", nota: "bg-brand-700", registro: "bg-muted",
};
const TOM: Record<NonNullable<ItemLinha["selos"]>[number]["tom"], string> = {
  brand: "border-brand-100 bg-brand-50 text-brand-700",
  danger: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical",
  warn: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  info: "border-info/30 bg-info-50 text-info",
  muted: "border-line bg-sunken text-muted",
};

const fmt = (iso: string, comHora?: boolean) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split("-").reverse().join("/");
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return comHora ? `${dia} ${d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : dia;
};
/** Chave de ordenação: datas puras contam como meio-dia de Brasília. */
const ordem = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T12:00:00-03:00`) : Date.parse(iso)) || 0;
/** "Março de 2026" (fuso de Brasília). */
const mes = (iso: string) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00-03:00`) : new Date(iso);
  const s = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const PASSO = 40;

/** Cor da etiqueta do tipo de movimentação (o texto sempre diz o tipo: a cor nunca é o único sinal). */
const TOM_MOV: Record<TipoMovimento, string> = {
  sentenca: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  decisao: "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon",
  despacho: "border-brand-100 bg-brand-50 text-brand-700",
  audiencia: "border-info/30 bg-info-50 text-info",
  intimacao: "border-info/30 bg-info-50 text-info",
  publicacao: "border-line bg-sunken text-ink-2",
  juntada: "border-line bg-sunken text-ink-2",
  outro: "border-line bg-sunken text-muted",
};

/** Telefone brasileiro só com dígitos e DDI 55 para o wa.me. */
const whats = (tel: string) => {
  const d = tel.replace(/\D/g, "");
  if (d.length < 10) return null;
  return d.startsWith("55") && d.length >= 12 ? d : `55${d}`;
};

function AvisarCliente({ item, contato, numero, onFechar }: { item: ItemLinha | null; contato: ContatoCliente; numero: string; onFechar: () => void }) {
  const [texto, setTexto] = useState("");
  const [base, setBase] = useState<string | null>(null);
  if (item && base !== item.id) {
    setBase(item.id);
    const primeiro = contato?.nome.split(/\s+/)[0] ?? "";
    setTexto(`Olá${primeiro ? `, ${primeiro}` : ""}. Saiu uma novidade no seu processo ${numero}: ${item.titulo}${item.detalhe ? ` — ${item.detalhe}` : ""}. Qualquer dúvida, estou à disposição.`);
  }
  const fone = contato?.telefone && contato.whatsapp ? whats(contato.telefone) : null;
  const email = contato?.emailLiberado ? contato.email : null;
  return (
    <Modal aberto={!!item} titulo="Avisar o cliente" sub={contato ? contato.nome : undefined} onFechar={onFechar}>
      {!contato ? (
        <p className="text-small text-ink-2">Este processo não tem cliente vinculado. Vincule o cliente nos dados do processo para poder avisá-lo.</p>
      ) : !fone ? (
        <div role="alert" className="space-y-3 text-small text-ink-2">
          {contato.telefone && !contato.whatsapp
            ? <p>{contato.nome} pediu para não ser contatado por WhatsApp{contato.email && !email ? " nem por e-mail" : ""} (aba Privacidade do cliente).</p>
            : <p>O cadastro de {contato.nome} está sem telefone{contato.email ? (email ? "" : " e o cliente pediu para não ser contatado por e-mail (aba Privacidade)") : " e sem e-mail"}.</p>}
          <div className="flex flex-wrap gap-2">
            <Link href={`/app/clientes/${contato.id}`} className="btn-primary">Abrir o cliente</Link>
            {email && <a className="btn-ghost" href={`mailto:${email}?subject=${encodeURIComponent(`Seu processo ${numero}`)}&body=${encodeURIComponent(texto)}`}>Mandar por e-mail</a>}
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <label className="text-sm font-medium text-ink">Mensagem
            <textarea className="input mt-1" rows={6} value={texto} maxLength={2000} onChange={(e) => setTexto(e.target.value)} />
          </label>
          <p className="hint">Revise antes de enviar. Abre o WhatsApp com a mensagem pronta; o envio é seu.</p>
          <div className="flex flex-wrap justify-end gap-2">
            {email && <a className="btn-ghost" href={`mailto:${email}?subject=${encodeURIComponent(`Seu processo ${numero}`)}&body=${encodeURIComponent(texto)}`}>Por e-mail</a>}
            <a className="btn-primary inline-flex items-center gap-1.5" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${fone}?text=${encodeURIComponent(texto)}`} onClick={onFechar}>
              <MessageCircle size={14} aria-hidden />Abrir no WhatsApp
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Caixa "Anotar": a anotação entra na linha do tempo com autor e data. */
function Anotar({ processId }: { processId: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!aberto) {
    return <button type="button" className="btn-ghost inline-flex items-center gap-1.5" onClick={() => setAberto(true)}><StickyNote size={14} aria-hidden />Anotar</button>;
  }
  return (
    <form className="card w-full space-y-2 p-4" onSubmit={(e) => {
      e.preventDefault(); setErro(null);
      start(async () => {
        const r = await anotarProcesso(processId, texto);
        if (!r.ok) { setErro(r.error); return; }
        setTexto(""); setAberto(false); router.refresh();
      });
    }}>
      <label className="text-sm font-medium text-ink" htmlFor="nota-proc">Anotação</label>
      <textarea id="nota-proc" autoFocus className="input" rows={3} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)}
        placeholder="Ex.: liguei para o cartório, retorno na sexta." />
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => { setTexto(""); setErro(null); setAberto(false); }}>Cancelar</button>
        <button className="btn-primary" disabled={pending || !texto.trim()}>{pending ? "Salvando…" : "Salvar anotação"}</button>
      </div>
    </form>
  );
}

/**
 * Linha do tempo única do processo: publicações, andamentos do DataJud, prazos, agenda, tarefas, anotações e histórico,
 * do mais recente para o mais antigo, agrupada por mês, com filtro por tipo e "Só o principal".
 */
export function LinhaDoTempo({ itens, avisos = [], processId, podeAnotar = false, contato = null, numero = "" }: {
  itens: ItemLinha[]; avisos?: string[]; processId?: string; podeAnotar?: boolean; contato?: ContatoCliente; numero?: string;
}) {
  const router = useRouter();
  const presentes = useMemo(() => TIPOS.filter(([t]) => itens.some((i) => i.tipo === t)), [itens]);
  const [ativos, setAtivos] = useState<Set<TipoItem>>(() => new Set(TIPOS.map(([t]) => t)));
  const [principal, setPrincipal] = useState(false);
  // Filtro por tipo de movimentação (só andamentos): null = todos
  const [tipoMov, setTipoMov] = useState<TipoMovimento | null>(null);
  const porTipoMov = useMemo(() => contarPorTipo(itens.filter((i) => i.tipo === "andamento" && i.mov).map((i) => i.mov!)), [itens]);
  const [limite, setLimite] = useState(PASSO);
  const [avisar, setAvisar] = useState<ItemLinha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [, start] = useTransition();
  const { perguntar, dialogo } = useConfirmacao();
  const ordenados = useMemo(() => [...itens].sort((a, b) => ordem(b.quando) - ordem(a.quando)), [itens]);
  const visiveis = ordenados.filter((i) => (tipoMov ? i.tipo === "andamento" && i.mov === tipoMov : ativos.has(i.tipo)) && (!principal || i.principal !== false));
  const contagem = (t: TipoItem) => itens.filter((i) => i.tipo === t).length;
  const tudo = ativos.size === TIPOS.length;
  const soPubs = ativos.size === 1 && ativos.has("publicacao");

  const alternar = (t: TipoItem) => {
    setLimite(PASSO);
    setAtivos((a) => {
      const n = new Set(a);
      if (n.has(t)) n.delete(t); else n.add(t);
      return n;
    });
  };
  const chip = (on: boolean) => `inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "border-line bg-sheet text-ink shadow-sheet" : "border-dashed border-line bg-transparent text-muted hover:bg-sheet/60 hover:text-ink"}`;

  const pagina = visiveis.slice(0, limite);
  const grupos: { mes: string; itens: ItemLinha[] }[] = [];
  for (const x of pagina) {
    const m = mes(x.quando);
    if (grupos.at(-1)?.mes === m) grupos.at(-1)!.itens.push(x); else grupos.push({ mes: m, itens: [x] });
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Atalhos" className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={tudo && !tipoMov} className={chip(tudo && !tipoMov)} onClick={() => { setAtivos(new Set(TIPOS.map(([t]) => t))); setTipoMov(null); setLimite(PASSO); }}>
            Tudo <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{itens.length}</span>
          </button>
          {contagem("publicacao") > 0 && (
            <button type="button" aria-pressed={soPubs && !tipoMov} className={chip(soPubs && !tipoMov)} onClick={() => { setAtivos(new Set(["publicacao"])); setTipoMov(null); setLimite(PASSO); }}>
              Publicações <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{contagem("publicacao")}</span>
            </button>
          )}
        </div>
        <label className="ml-2 inline-flex cursor-pointer items-center gap-2 text-small text-ink-2">
          <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={principal} onChange={(e) => { setPrincipal(e.target.checked); setLimite(PASSO); }} />
          Só o principal
        </label>
        {processId && podeAnotar && <span className="ml-auto"><Anotar processId={processId} /></span>}
      </div>
      {presentes.length > 1 && (
        <details className="mb-4">
          <summary className="cursor-pointer text-small text-muted">Filtrar por tipo</summary>
          <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Mostrar na linha do tempo">
            {presentes.map(([t, label]) => {
              const on = ativos.has(t);
              return (
                <button key={t} type="button" aria-pressed={on && !tipoMov} onClick={() => { setTipoMov(null); alternar(t); }} className={chip(on && !tipoMov)}>
                  <span aria-hidden className={`inline-block size-2 rounded-full ${COR[t]} ${on ? "" : "opacity-40"}`} />{label}
                  <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{contagem(t)}</span>
                </button>
              );
            })}
          </div>
        </details>
      )}
      {porTipoMov.length > 1 && (
        <div className="mb-4">
          <p id="filtro-mov-t" className="mb-1.5 text-small text-muted">Andamentos do tribunal por tipo</p>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-labelledby="filtro-mov-t">
            <button type="button" aria-pressed={!tipoMov} className={chip(!tipoMov)} onClick={() => { setTipoMov(null); setLimite(PASSO); }}>Todos</button>
            {porTipoMov.map(({ tipo, n }) => (
              <button key={tipo} type="button" aria-pressed={tipoMov === tipo} title={AJUDA_MOVIMENTO[tipo]} className={chip(tipoMov === tipo)}
                onClick={() => { setTipoMov(tipoMov === tipo ? null : tipo); setLimite(PASSO); }}>
                {ROTULO_MOVIMENTO[tipo]} <span className="font-mono text-[0.6875rem] tabular-nums text-muted">{n}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {avisos.map((a) => <p key={a} className="mb-2 text-small text-muted">{a}</p>)}
      {erro && <p role="alert" className="mb-2 text-small text-danger">{erro}</p>}
      {visiveis.length ? (
        <div className="space-y-5">
          {grupos.map((g) => (
            <section key={g.mes} aria-label={g.mes}>
              <h3 className="mb-2 text-overline text-muted">{g.mes}</h3>
              <ol className="relative space-y-2.5 border-l border-line pl-5">
                {g.itens.map((x) => (
                  <li key={`${x.tipo}-${x.id}`} className="relative">
                    <span aria-hidden className={`absolute -left-[26.5px] top-4 size-3 rounded-full border-2 border-canvas ${COR[x.tipo]}`} />
                    <div className={`card px-4 py-3 ${x.tipo === "nota" ? "border-brand-100 bg-brand-50/40" : ""}`}>
                      <div className="flex flex-wrap items-center gap-2 text-caption">
                        <span className="text-data text-ink-2">{fmt(x.quando, x.comHora)}</span>
                        <span className="text-overline text-muted">{ROTULO[x.tipo]}</span>
                        {x.autor && <span className="text-muted">por {x.autor}</span>}
                        {x.mov && (
                          <span className={`badge rounded-md ${TOM_MOV[x.mov]}`} title={AJUDA_MOVIMENTO[x.mov]}>
                            <span className="sr-only">Tipo: </span>{ROTULO_MOVIMENTO[x.mov]}
                          </span>
                        )}
                        {x.selos?.map((s) => <span key={s.texto} className={`badge rounded-md ${TOM[s.tom]}`}>{s.texto}</span>)}
                        {x.tipo === "nota" && x.apagavel && (
                          <button type="button" className="ml-auto rounded-md p-1 text-muted hover:bg-sunken hover:text-danger" aria-label="Apagar anotação"
                            onClick={async () => {
                              if (!(await perguntar({ titulo: "Apagar esta anotação?", confirmar: "Apagar", perigo: true }))) return;
                              setErro(null);
                              start(async () => { const r = await apagarAnotacao(x.id); if (!r.ok) setErro(r.error); else router.refresh(); });
                            }}>
                            <Trash2 size={13} aria-hidden />
                          </button>
                        )}
                      </div>
                      {x.href
                        ? <Link href={x.href} className={`mt-1 block text-ui font-semibold hover:underline ${x.riscado ? "text-muted line-through" : "text-ink"}`}>{x.titulo}</Link>
                        : <p className={`mt-1 text-ui ${x.tipo === "nota" ? "whitespace-pre-line font-normal" : "font-semibold"} ${x.riscado ? "text-muted line-through" : "text-ink"}`}>{x.titulo}</p>}
                      {x.detalhe && <p className="mt-0.5 line-clamp-2 text-small text-ink-2">{x.detalhe}</p>}
                      {(x.links?.length || x.avisar) && (
                        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-small">
                          {x.href && x.tipo === "publicacao" && <Link href={x.href} className="btn-link">Abrir publicação</Link>}
                          {x.avisar && <button type="button" className="btn-link inline-flex items-center gap-1" onClick={() => setAvisar(x)}><MessageCircle size={12} aria-hidden />Avisar o cliente</button>}
                          {x.links?.map((l) => l.externo
                            ? <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="btn-link">{l.rotulo}</a>
                            : <a key={l.href} href={l.href} className="btn-link">{l.rotulo}</a>)}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-6 font-voice text-[0.9375rem]">{itens.length ? "Nada com esses filtros." : "Nada registrado ainda. Publicações, andamentos, prazos, agenda e tarefas deste processo aparecem aqui."}</p>
      )}
      {visiveis.length > limite && (
        <button type="button" className="btn-ghost mt-3" onClick={() => setLimite((l) => l + PASSO)}>
          Mostrar mais ({visiveis.length - limite})
        </button>
      )}
      <AvisarCliente item={avisar} contato={contato} numero={numero} onFechar={() => setAvisar(null)} />
      {dialogo}
    </div>
  );
}
