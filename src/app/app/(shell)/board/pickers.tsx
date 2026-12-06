"use client";
/**
 * Campos de escolha do Board (Nova tarefa e gaveta da tarefa), sem dependência nova:
 *  - ComboBox: busca com lista (padrão ARIA combobox + listbox). Setas navegam, Enter escolhe, Esc fecha a lista.
 *  - MemberMulti: várias pessoas (Apoio, até N).
 *  - LabelPicker: "+ Adicionar etiqueta" abre a busca, que também cria etiqueta nova.
 *  - DateField: data digitada (dd/mm/aaaa) ou escolhida no calendário, com atalhos Hoje e Amanhã.
 * Regra do Esc: com lista, calendário ou popover aberto, o Esc fecha só ele (stopPropagation),
 * e o modal ou a gaveta em volta continuam abertos.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { LABEL_CLASS, semAcento } from "./board-config";
import type { LabelChip } from "./task-card";

export type ComboOpcao = { id: string; label: string; sub?: string | null; busca?: string };

const MAX_LISTA = 60;
const casa = (o: ComboOpcao, q: string) => !q || semAcento(`${o.label} ${o.sub ?? ""} ${o.busca ?? ""}`).includes(q);

/* =====================================================================
 * ComboBox
 * ===================================================================== */

export function ComboBox({ id, label, labelHidden = false, opcoes, value, onChange, placeholder, emptyText = "Nada encontrado.", hint, autoFocus = false, onEscapeVazio, clearable = false, invalid = false, extra }: {
  id: string; label: ReactNode; labelHidden?: boolean; opcoes: ComboOpcao[]; value: string | null;
  onChange: (id: string | null) => void; placeholder?: string; emptyText?: string; hint?: ReactNode;
  autoFocus?: boolean;
  /** Esc com a lista fechada e o campo vazio (ex.: "Voltar" do picker de processo). */
  onEscapeVazio?: () => void;
  clearable?: boolean; invalid?: boolean;
  /** Conteúdo ao lado do campo (ex.: link "Voltar"). */
  extra?: ReactNode;
}) {
  const listId = `${id}-lista`, hintId = `${id}-dica`;
  const escolhido = opcoes.find((o) => o.id === value) ?? null;
  const [q, setQ] = useState(escolhido?.label ?? "");
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  // valor trocado por fora (reset do formulário, Desfazer): o texto acompanha
  useEffect(() => { setQ(escolhido?.label ?? ""); }, [escolhido?.id, escolhido?.label]);
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) { setAberto(false); setQ(escolhido?.label ?? ""); } };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto, escolhido?.label]);

  const termo = escolhido && q === escolhido.label ? "" : semAcento(q.trim());
  const lista = useMemo(() => opcoes.filter((o) => casa(o, termo)).slice(0, MAX_LISTA), [opcoes, termo]);
  useEffect(() => { setAtivo(0); }, [termo]);
  useEffect(() => { listaRef.current?.querySelector<HTMLElement>(`[data-i="${ativo}"]`)?.scrollIntoView({ block: "nearest" }); }, [ativo]);

  const escolher = (o: ComboOpcao | null) => {
    onChange(o?.id ?? null);
    setQ(o?.label ?? "");
    setAberto(false);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!aberto) setAberto(true); else setAtivo((a) => Math.min(a + 1, lista.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { if (aberto) { e.preventDefault(); if (lista[ativo]) escolher(lista[ativo]); } }
    else if (e.key === "Escape") {
      if (aberto) { e.preventDefault(); e.stopPropagation(); setAberto(false); setQ(escolhido?.label ?? ""); }
      else if (onEscapeVazio && !q.trim()) { e.preventDefault(); e.stopPropagation(); onEscapeVazio(); }
    }
    else if (e.key === "Tab" && aberto) { setAberto(false); setQ(escolhido?.label ?? ""); }
  };

  return (
    <div ref={box} className="relative">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={labelHidden ? "sr-only" : "label"}>{label}</label>
        {extra}
      </div>
      <div className="relative">
        <input ref={input} id={id} type="text" className={`input pr-8 ${invalid ? "border-danger ring-1 ring-danger" : ""}`} role="combobox" autoComplete="off"
          aria-expanded={aberto} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid || undefined}
          aria-activedescendant={aberto && lista[ativo] ? `${id}-op-${ativo}` : undefined}
          aria-describedby={hint ? hintId : undefined}
          value={q} placeholder={placeholder}
          onChange={(e) => { setQ(e.target.value); setAberto(true); if (!e.target.value && clearable) onChange(null); }}
          onFocus={() => setAberto(true)} onClick={() => setAberto(true)} onKeyDown={onKey} />
        {clearable && value && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label="Limpar" onClick={() => { escolher(null); input.current?.focus(); }}>
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      {aberto && (
        <ul ref={listaRef} id={listId} role="listbox" className="absolute left-0 right-0 z-50 mt-1 max-h-64 overflow-y-auto rounded-[10px] border border-line bg-sheet py-1 shadow-raised">
          {lista.length === 0 && <li className="px-3 py-2 text-sm text-muted" role="presentation">{emptyText}</li>}
          {lista.map((o, i) => (
            <li key={o.id} id={`${id}-op-${i}`} data-i={i} role="option" aria-selected={o.id === value}
              className={`cursor-pointer px-3 py-2 text-sm ${i === ativo ? "bg-sunken" : ""} ${o.id === value ? "font-semibold" : ""}`}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setAtivo(i)} onClick={() => escolher(o)}>
              <span className="block truncate text-ink">{o.label}</span>
              {o.sub && <span className="block truncate text-caption text-muted">{o.sub}</span>}
            </li>
          ))}
        </ul>
      )}
      {hint && <p id={hintId} className="hint">{hint}</p>}
    </div>
  );
}

/* =====================================================================
 * Várias pessoas (Apoio)
 * ===================================================================== */

export function MemberMulti({ id, label, membros, value, onChange, max, excluir = [], hint, name }: {
  id: string; label: ReactNode; membros: { id: string; nome: string }[]; value: string[]; onChange: (ids: string[]) => void;
  max: number; excluir?: (string | null | undefined)[]; hint?: ReactNode;
  /** Com `name`, grava um input oculto por pessoa (formulário). */
  name?: string;
}) {
  const fora = new Set([...value, ...excluir.filter(Boolean)] as string[]);
  const opcoes = membros.filter((m) => !fora.has(m.id)).map((m) => ({ id: m.id, label: m.nome }));
  const [chave, setChave] = useState(0);
  const cheio = value.length >= max;
  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-1.5 flex flex-wrap gap-1.5" aria-label="Pessoas no apoio">
          {value.map((uid) => {
            const nome = membros.find((m) => m.id === uid)?.nome ?? "Pessoa fora da equipe";
            return (
              <li key={uid} className="badge inline-flex items-center gap-1 border-line bg-sunken text-ink">
                {name && <input type="hidden" name={name} value={uid} />}
                {nome}
                <button type="button" className="text-muted hover:text-ink" aria-label={`Tirar ${nome} do apoio`} onClick={() => onChange(value.filter((x) => x !== uid))}>
                  <X size={12} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {cheio ? (
        <>
          <p className="label">{label}</p>
          <p className="hint">Limite de {max} pessoas. Tire alguém para incluir outra.</p>
        </>
      ) : (
        <ComboBox key={chave} id={id} label={label} opcoes={opcoes} value={null} placeholder="Adicionar apoio"
          emptyText="Ninguém da equipe com esse nome." hint={hint}
          onChange={(uid) => { if (uid) { onChange([...value, uid].slice(0, max)); setChave((k) => k + 1); } }} />
      )}
    </div>
  );
}

/* =====================================================================
 * Etiquetas: botão + popover de busca/criação
 * ===================================================================== */

export function LabelPicker({ id, etiquetas, selecionadas, novas = [], max, onToggle, onCriar, onTirarNova, desabilitado = false }: {
  id: string; etiquetas: LabelChip[]; selecionadas: string[]; novas?: string[]; max: number;
  onToggle: (id: string) => void;
  /** Nome digitado sem etiqueta igual: cria (na hora ou ao salvar, a critério de quem usa). */
  onCriar: (nome: string) => void | Promise<void>;
  onTirarNova?: (nome: string) => void;
  desabilitado?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [q, setQ] = useState("");
  const [ativo, setAtivo] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const total = selecionadas.length + novas.length;
  const cheio = total >= max;

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    pop.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);

  const termo = semAcento(q.trim());
  const lista = etiquetas.filter((l) => !selecionadas.includes(l.id) && (!termo || semAcento(l.name).includes(termo))).slice(0, MAX_LISTA);
  const igual = etiquetas.find((l) => semAcento(l.name) === termo) ?? null;
  const podeCriar = !!termo && !igual && !novas.some((n) => semAcento(n) === termo);
  const itens: ({ tipo: "et"; l: LabelChip } | { tipo: "nova"; nome: string })[] = [
    ...lista.map((l) => ({ tipo: "et" as const, l })),
    ...(podeCriar ? [{ tipo: "nova" as const, nome: q.trim().slice(0, 30) }] : []),
  ];
  useEffect(() => { setAtivo(0); }, [termo]);

  const fechar = () => { setAberto(false); setQ(""); btn.current?.focus(); };
  const escolher = async (i: (typeof itens)[number]) => {
    if (i.tipo === "et") onToggle(i.l.id);
    else await onCriar(i.nome);
    setQ("");
    if (total + 1 >= max) fechar();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fechar(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setAtivo((a) => Math.min(a + 1, itens.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (itens[ativo]) void escolher(itens[ativo]); }
  };
  const sel = selecionadas.map((sid) => etiquetas.find((l) => l.id === sid)).filter((l): l is LabelChip => !!l);

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-1.5">
        {sel.map((l) => (
          <span key={l.id} className={`badge inline-flex items-center gap-1 ${LABEL_CLASS[l.color]}`}>
            {l.name}
            {!desabilitado && (
              <button type="button" className="opacity-70 hover:opacity-100" aria-label={`Tirar a etiqueta ${l.name}`} onClick={() => onToggle(l.id)}><X size={12} aria-hidden /></button>
            )}
          </span>
        ))}
        {novas.map((n) => (
          <span key={n} className="badge inline-flex items-center gap-1 border-ink/30 bg-sunken text-ink">
            {n} <span className="text-muted">(nova)</span>
            {onTirarNova && <button type="button" className="text-muted hover:text-ink" aria-label={`Tirar a etiqueta ${n}`} onClick={() => onTirarNova(n)}><X size={12} aria-hidden /></button>}
          </span>
        ))}
        {!desabilitado && (
          <button ref={btn} type="button" className="btn-link inline-flex items-center gap-1 text-sm" disabled={cheio}
            aria-haspopup="dialog" aria-expanded={aberto} aria-controls={`${id}-pop`} onClick={() => setAberto((o) => !o)}>
            <Plus size={14} aria-hidden /> Adicionar etiqueta
          </button>
        )}
      </div>
      {cheio && !desabilitado && <p className="hint">Até {max} etiquetas por tarefa.</p>}
      {aberto && (
        <div ref={pop} id={`${id}-pop`} role="dialog" aria-label="Escolher etiqueta"
          className="absolute left-0 z-50 mt-1 w-[min(18rem,calc(100vw-3rem))] rounded-[12px] border border-line bg-sheet p-2 shadow-raised">
          <label htmlFor={`${id}-q`} className="sr-only">Buscar ou criar etiqueta</label>
          <input id={`${id}-q`} className="input py-2" maxLength={30} placeholder="Buscar ou criar etiqueta" value={q} autoComplete="off"
            role="combobox" aria-expanded="true" aria-controls={`${id}-lista`} aria-autocomplete="list"
            aria-activedescendant={itens[ativo] ? `${id}-it-${ativo}` : undefined}
            onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} />
          <ul id={`${id}-lista`} role="listbox" className="mt-1 max-h-56 overflow-y-auto">
            {itens.length === 0 && <li role="presentation" className="px-2 py-2 text-sm text-muted">{termo ? "Nenhuma etiqueta encontrada." : "Todas as etiquetas já estão na tarefa. Digite para criar outra."}</li>}
            {itens.map((it, i) => (
              <li key={it.tipo === "et" ? it.l.id : `nova-${it.nome}`} id={`${id}-it-${i}`} role="option" aria-selected={i === ativo}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${i === ativo ? "bg-sunken" : ""}`}
                onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setAtivo(i)} onClick={() => void escolher(it)}>
                {it.tipo === "et"
                  ? <span className={`badge ${LABEL_CLASS[it.l.color]}`}>{it.l.name}</span>
                  : <><Plus size={14} aria-hidden /> Criar <strong className="font-semibold">“{it.nome}”</strong></>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* =====================================================================
 * Data: dd/mm/aaaa + calendário + Hoje/Amanhã
 * ===================================================================== */

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SEMANA = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const SEMANA_LONGA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const pad = (n: number) => String(n).padStart(2, "0");
const isoDe = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function isoValido(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const paraBR = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "");
/** "5/3/2027", "05/03/27", "05032027" → ISO; inválida → null. */
export function brParaISO(txt: string): string | null {
  const t = txt.trim();
  let d: number, m: number, y: number;
  const comBarra = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  const so = /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (comBarra) [d, m, y] = [Number(comBarra[1]), Number(comBarra[2]), Number(comBarra[3])];
  else if (so) [d, m, y] = [Number(so[1]), Number(so[2]), Number(so[3])];
  else return null;
  if (y < 100) y += 2000;
  const iso = isoDe(y, m - 1, d);
  return isoValido(iso) ? iso : null;
}
/** Máscara enquanto digita: só números, barras automáticas. */
function mascara(v: string) {
  const n = v.replace(/\D/g, "").slice(0, 8);
  return n.length > 4 ? `${n.slice(0, 2)}/${n.slice(2, 4)}/${n.slice(4)}` : n.length > 2 ? `${n.slice(0, 2)}/${n.slice(2)}` : n;
}

export function DateField({ id, name, label, value, onChange, hoje, amanha, disabled = false, hint }: {
  id: string; name?: string; label: ReactNode; value: string; onChange: (iso: string) => void;
  hoje: string; amanha?: string; disabled?: boolean; hint?: ReactNode;
}) {
  const [txt, setTxt] = useState(paraBR(value));
  const [erro, setErro] = useState(false);
  const [aberto, setAberto] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const uid = useId();
  const hintId = `${uid}-h`;

  useEffect(() => { setTxt(paraBR(value)); setErro(false); }, [value]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);

  const confirmar = (t: string) => {
    if (!t.trim()) { setErro(false); onChange(""); return; }
    const iso = brParaISO(t);
    if (iso) { setErro(false); onChange(iso); } else setErro(true);
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="label">{label}</label>
      {name && <input type="hidden" name={name} value={value} />}
      <div className="flex flex-wrap items-center gap-1">
        <div className="relative min-w-[9.5rem] flex-1">
          <input id={id} className={`input pr-9 font-mono tabular-nums ${erro ? "border-danger ring-1 ring-danger" : ""}`} inputMode="numeric" placeholder="dd/mm/aaaa"
            value={txt} disabled={disabled} aria-invalid={erro || undefined} aria-describedby={erro || hint ? hintId : undefined}
            onChange={(e) => { const m = mascara(e.target.value); setTxt(m); if (m.length === 10) confirmar(m); else if (!m) confirmar(""); }}
            onBlur={() => confirmar(txt)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); confirmar(txt); } if (e.key === "ArrowDown" && e.altKey) { e.preventDefault(); setAberto(true); } }} />
          <button ref={btn} type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-sunken hover:text-ink"
            aria-label={`Abrir calendário de ${typeof label === "string" ? label : "data"}`} aria-haspopup="dialog" aria-expanded={aberto} disabled={disabled}
            onClick={() => setAberto((o) => !o)}>
            <CalendarDays size={16} aria-hidden />
          </button>
        </div>
        <button type="button" className={`btn-ghost px-2.5 py-1.5 text-small ${value === hoje ? "border-ink" : ""}`} aria-pressed={value === hoje} disabled={disabled} onClick={() => onChange(hoje)}>Hoje</button>
        {amanha && <button type="button" className={`btn-ghost px-2.5 py-1.5 text-small ${value === amanha ? "border-ink" : ""}`} aria-pressed={value === amanha} disabled={disabled} onClick={() => onChange(amanha)}>Amanhã</button>}
      </div>
      {(erro || hint) && <p id={hintId} className={`hint ${erro ? "text-danger" : ""}`}>{erro ? "Data inválida. Use dd/mm/aaaa." : hint}</p>}
      {aberto && (
        <div ref={pop} className="absolute left-0 z-50 mt-1">
          <Calendario valor={value} hoje={hoje} onEscolher={(iso) => { onChange(iso); setAberto(false); btn.current?.focus(); }}
            onFechar={() => { setAberto(false); btn.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}

/** Mês em grade (domingo a sábado). Setas mudam o dia, PageUp/PageDown o mês, Enter escolhe, Esc fecha. */
function Calendario({ valor, hoje, onEscolher, onFechar }: { valor: string; hoje: string; onEscolher: (iso: string) => void; onFechar: () => void }) {
  const base = isoValido(valor) ? valor : hoje;
  const [foco, setFoco] = useState(base);
  const [y, m] = foco.split("-").map(Number);
  const grade = useRef<HTMLDivElement>(null);
  const primeiro = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const dias = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const celulas: (number | null)[] = [...Array(primeiro).fill(null), ...Array.from({ length: dias }, (_, i) => i + 1)];
  while (celulas.length % 7) celulas.push(null);

  useEffect(() => { grade.current?.querySelector<HTMLButtonElement>(`[data-dia="${foco}"]`)?.focus(); }, [foco]);

  const somar = (iso: string, n: number) => { const [a, b, c] = iso.split("-").map(Number); const t = new Date(Date.UTC(a, b - 1, c + n)); return isoDe(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
  const mudarMes = (n: number) => {
    const [a, b, c] = foco.split("-").map(Number);
    const alvo = new Date(Date.UTC(a, b - 1 + n, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    setFoco(isoDe(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(c, ultimo)));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const mapa: Record<string, () => void> = {
      ArrowLeft: () => setFoco((f) => somar(f, -1)), ArrowRight: () => setFoco((f) => somar(f, 1)),
      ArrowUp: () => setFoco((f) => somar(f, -7)), ArrowDown: () => setFoco((f) => somar(f, 7)),
      PageUp: () => mudarMes(-1), PageDown: () => mudarMes(1),
      Home: () => setFoco(isoDe(y, m - 1, 1)), End: () => setFoco(isoDe(y, m - 1, dias)),
      Escape: () => onFechar(),
    };
    const f = mapa[e.key];
    if (f) { e.preventDefault(); e.stopPropagation(); f(); }
  };

  return (
    <div role="dialog" aria-label="Calendário" className="w-[18rem] rounded-[12px] border border-line bg-sheet p-3 shadow-raised" onKeyDown={onKey}>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" className="btn-ghost px-2 py-1" aria-label="Mês anterior" onClick={() => mudarMes(-1)}><ChevronLeft size={16} aria-hidden /></button>
        <p className="text-sm font-semibold capitalize text-ink" aria-live="polite">{MESES[m - 1]} de {y}</p>
        <button type="button" className="btn-ghost px-2 py-1" aria-label="Próximo mês" onClick={() => mudarMes(1)}><ChevronRight size={16} aria-hidden /></button>
      </div>
      <div ref={grade} role="grid" aria-label={`${MESES[m - 1]} de ${y}`}>
        <div role="row" className="grid grid-cols-7 gap-0.5">
          {SEMANA.map((s, i) => <span key={s} role="columnheader" aria-label={SEMANA_LONGA[i]} className={`py-1 text-center text-[0.6875rem] tracking-wide text-muted ${i === 0 || i === 6 ? "font-medium" : "font-semibold"}`}>{s}</span>)}
        </div>
        {Array.from({ length: celulas.length / 7 }, (_, r) => (
          <div key={r} role="row" className="grid grid-cols-7 gap-0.5">
            {celulas.slice(r * 7, r * 7 + 7).map((d, c) => {
              if (!d) return <span key={c} role="gridcell" />;
              const iso = isoDe(y, m - 1, d);
              const fimDeSemana = c === 0 || c === 6;
              const escolhido = iso === valor;
              const ehHoje = iso === hoje;
              return (
                <span key={c} role="gridcell" aria-selected={escolhido}>
                  <button type="button" data-dia={iso} tabIndex={iso === foco ? 0 : -1}
                    aria-label={`${d} de ${MESES[m - 1]} de ${y}${ehHoje ? ", hoje" : ""}`} aria-current={ehHoje ? "date" : undefined}
                    className={`grid h-8 w-full place-items-center rounded-md font-mono text-sm tabular-nums transition-quick
                      ${escolhido ? "bg-ink text-sheet" : fimDeSemana ? "bg-sunken/40 text-muted hover:bg-sunken" : "text-ink hover:bg-sunken"}
                      ${ehHoje && !escolhido ? "ring-1 ring-ink/50" : ""}`}
                    onClick={() => onEscolher(iso)} onFocus={() => iso !== foco && setFoco(iso)}>
                    {d}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
