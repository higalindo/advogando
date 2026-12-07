"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, MapPin } from "lucide-react";
import { UFS } from "@/lib/plans";
import { buscarMunicipios, carregarMunicipios, normalizarCidade, type Municipio } from "@/lib/municipios";

export type CidadeIbgeValor = { uf: string; cidade: string; confirmada: boolean; listaDisponivel: boolean };

/** Lista da UF: primeiro a rota /api/municipios (IBGE, com cache), senão a lista embutida no app; null sem nenhuma. */
async function listaDaUf(uf: string): Promise<Municipio[] | null> {
  try {
    const r = await fetch(`/api/municipios?uf=${encodeURIComponent(uf)}`);
    if (r.ok) {
      const j = (await r.json()) as { municipios?: unknown };
      if (Array.isArray(j.municipios) && j.municipios.length) {
        return (j.municipios as unknown[]).filter((n): n is string => typeof n === "string").map((nome) => ({ nome, uf, chave: normalizarCidade(nome) }));
      }
    }
  } catch { /* cai na lista embutida */ }
  try {
    const todos = await carregarMunicipios();
    const daUf = todos.filter((m) => m.uf === uf);
    return daUf.length ? daUf : null;
  } catch {
    return null;
  }
}

/**
 * UF + cidade do escritório, confirmada pela lista oficial de municípios do IBGE da UF (autocompletar).
 * Primeiro a UF; depois a cidade, escolhida na lista. Sem lista (IBGE e lista embutida indisponíveis), aceita o que
 * foi digitado, sem confirmação (o servidor confere de novo e não bloqueia o cadastro por indisponibilidade).
 */
export function CidadeIbge({ defaultUf = "", defaultCidade = "", onChange, disabled = false }: {
  defaultUf?: string; defaultCidade?: string; onChange: (v: CidadeIbgeValor) => void; disabled?: boolean;
}) {
  const [uf, setUf] = useState((UFS as readonly string[]).includes(defaultUf.toUpperCase()) ? defaultUf.toUpperCase() : "");
  const [texto, setTexto] = useState(defaultCidade);
  const [lista, setLista] = useState<Municipio[] | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [semLista, setSemLista] = useState(false);
  const [confirmada, setConfirmada] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const textoRef = useRef(texto);
  textoRef.current = texto;

  // Lista da UF escolhida (e confirmação do valor inicial, se houver).
  useEffect(() => {
    if (!uf) { setLista(null); setSemLista(false); return; }
    let vivo = true;
    setCarregando(true); setSemLista(false);
    listaDaUf(uf).then((l) => {
      if (!vivo) return;
      setLista(l); setSemLista(!l); setCarregando(false);
      const t = textoRef.current;
      const achada = l && t ? l.find((m) => m.chave === normalizarCidade(t)) : null;
      setConfirmada(!!achada);
      if (achada) setTexto(achada.nome);
    });
    return () => { vivo = false; };
  }, [uf]);

  useEffect(() => {
    onChangeRef.current({ uf, cidade: texto.trim(), confirmada, listaDisponivel: !semLista });
  }, [uf, texto, confirmada, semLista]);

  const sugestoes = lista ? buscarMunicipios(lista, texto, { limite: 8 }) : [];
  // Nome digitado igual ao de um município já conta como confirmado (Enter/"Ir" no celular sem sair do campo); a lista
  // continua aberta se houver outros parecidos (ex.: "São Paulo" e "São Paulo do Potengi").
  const soAExata = confirmada && sugestoes.every((m) => m.chave === normalizarCidade(texto));
  const mostrar = aberto && sugestoes.length > 0 && !soAExata;

  function escolher(m: Municipio) {
    setTexto(m.nome); setConfirmada(true); setAberto(false); setErro(null);
  }
  function aoSair() {
    setTimeout(() => setAberto(false), 120);
    if (confirmada || !texto.trim() || !lista) { setErro(null); return; }
    const m = lista.find((x) => x.chave === normalizarCidade(texto));
    if (m) escolher(m);
    else setErro(`Não achamos essa cidade em ${uf}. Escolha na lista.`);
  }

  return (
    <div>
      <div className="grid grid-cols-[6.5rem_1fr] gap-3">
        <div>
          <label className="label" htmlFor="esc-uf">UF</label>
          <select id="esc-uf" className="input" value={uf} disabled={disabled}
            onChange={(e) => { setUf(e.target.value); setConfirmada(false); setErro(null); }}>
            <option value="">—</option>
            {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        <div className="relative">
          <label className="label" htmlFor="esc-cidade">Cidade</label>
          <div className="relative">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="esc-cidade" type="text" role="combobox" aria-autocomplete="list" aria-expanded={mostrar} aria-controls="esc-cidade-lista"
              aria-activedescendant={mostrar ? `esc-cidade-lista-${ativo}` : undefined} aria-invalid={!!erro} aria-describedby="esc-cidade-info"
              autoComplete="off" maxLength={80} className="input pl-9" disabled={disabled || !uf}
              placeholder={uf ? "Comece a digitar a cidade" : "Escolha a UF primeiro"} value={texto}
              onFocus={() => setAberto(true)} onBlur={aoSair}
              onChange={(e) => {
                const v = e.target.value;
                setTexto(v); setAberto(true); setAtivo(0); setErro(null);
                setConfirmada(!!lista && !!v.trim() && lista.some((m) => m.chave === normalizarCidade(v)));
              }}
              onKeyDown={(e) => {
                if (!mostrar) return;
                if (e.key === "ArrowDown") { e.preventDefault(); setAtivo((a) => Math.min(a + 1, sugestoes.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); escolher(sugestoes[Math.min(ativo, sugestoes.length - 1)]); }
                else if (e.key === "Escape") setAberto(false);
              }}
            />
          </div>
          {mostrar && (
            <ul id="esc-cidade-lista" role="listbox" aria-label="Municípios do IBGE"
              className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-[14px] border border-line bg-sheet py-1 shadow-overlay">
              {sugestoes.map((m, i) => (
                <li key={m.nome} id={`esc-cidade-lista-${i}`} role="option" aria-selected={i === ativo}
                  onMouseDown={(e) => { e.preventDefault(); escolher(m); }} onMouseEnter={() => setAtivo(i)}
                  className={`cursor-pointer px-3 py-2 text-ui ${i === ativo ? "bg-brand-50 text-ink" : "text-ink-2"}`}>
                  {m.nome}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p id="esc-cidade-info" aria-live="polite" className={`mt-1 text-small ${erro ? "text-danger" : confirmada ? "text-brand-700" : "text-muted"}`}>
        {carregando ? <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Carregando os municípios de {uf}…</span>
          : erro ? erro
          : confirmada ? <span className="inline-flex items-center gap-1"><Check className="size-3.5" aria-hidden /> {texto} – {uf} confirmada pelo IBGE</span>
          : semLista ? "Não conseguimos carregar a lista do IBGE agora. Digite a cidade; conferimos depois."
          : "Digite e escolha na lista de municípios do IBGE."}
      </p>
    </div>
  );
}
