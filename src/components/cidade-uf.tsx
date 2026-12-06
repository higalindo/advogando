"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Check, MapPin } from "lucide-react";
import { UFS } from "@/lib/plans";
import { acharMunicipio, buscarMunicipios, carregarMunicipios, type Municipio } from "@/lib/municipios";

export type CidadeUfValor = { cidade: string; uf: string; confirmado: boolean };

/**
 * Campo de cidade com sugestões dos municípios do IBGE. Ao escolher, preenche e confirma a UF.
 * Enquanto a cidade digitada não for confirmada (escolhida na lista ou igual a um município), o campo fica
 * inválido (setCustomValidity), então o formulário não envia com cidade errada.
 *
 * - nameCidade / nameUf: inputs escondidos com os valores oficiais (para forms com FormData).
 * - nameJunto: um input escondido com "Cidade/UF" (como o escritório guarda).
 * - semUf: esconde o seletor de UF (a UF ainda é preenchida e aparece na confirmação).
 * - formatar: transforma a cidade antes de ir para o input escondido (ex.: Pix pede até 15 letras sem acento).
 */
export function CidadeUf({
  id, label = "Cidade", labelUf = "UF", nameCidade, nameUf, nameJunto, defaultCidade = "", defaultUf = "",
  required = false, semUf = false, formatar, onChange, className = "", hint,
}: {
  id?: string; label?: string; labelUf?: string; nameCidade?: string; nameUf?: string; nameJunto?: string;
  defaultCidade?: string; defaultUf?: string; required?: boolean; semUf?: boolean;
  formatar?: (cidade: string) => string; onChange?: (v: CidadeUfValor) => void; className?: string; hint?: string;
}) {
  const auto = useId();
  const base = id ?? `cid-${auto.replace(/:/g, "")}`;
  const listId = `${base}-lista`;
  const [todos, setTodos] = useState<Municipio[] | null>(null);
  const [texto, setTexto] = useState(defaultCidade);
  const [uf, setUf] = useState(defaultUf.toUpperCase());
  const [ufManual, setUfManual] = useState(false);
  const [confirmado, setConfirmado] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Carrega a lista ao montar (é pequena e vem de um chunk separado) e confirma o valor inicial, se houver.
  useEffect(() => {
    let vivo = true;
    carregarMunicipios().then((t) => {
      if (!vivo) return;
      setTodos(t);
      if (defaultCidade) {
        const m = acharMunicipio(t, defaultCidade, defaultUf || undefined);
        if (m) { setTexto(m.nome); setUf(m.uf); setConfirmado(true); }
      }
    }).catch(() => setTodos([]));
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const vazio = !texto.trim();
  const valido = confirmado || (vazio && !required);
  useEffect(() => {
    input.current?.setCustomValidity(valido || vazio ? "" : "Escolha a cidade na lista para confirmar o estado.");
    onChangeRef.current?.({ cidade: confirmado ? texto : vazio ? "" : texto, uf, confirmado });
  }, [texto, uf, confirmado, valido, vazio]);

  const sugestoes = todos && !confirmado ? buscarMunicipios(todos, texto, { uf: ufManual ? uf : undefined }) : [];
  const mostrar = aberto && sugestoes.length > 0;

  function escolher(m: Municipio) {
    setTexto(m.nome); setUf(m.uf); setConfirmado(true); setAberto(false); setErro(null);
  }

  function aoSair() {
    setTimeout(() => setAberto(false), 120);
    if (confirmado || vazio || !todos) { setErro(null); return; }
    const m = acharMunicipio(todos, texto, ufManual ? uf : undefined);
    if (m) escolher(m);
    else setErro(todos.length ? "Escolha a cidade na lista para confirmar o estado." : null);
  }

  const valorCidade = confirmado ? (formatar ? formatar(texto) : texto) : vazio ? "" : texto;

  return (
    <div className={className}>
      <div className={semUf ? "" : "grid grid-cols-[1fr_6rem] gap-3"}>
        <div className="relative">
          <label className="label" htmlFor={base}>{label}{required ? " *" : ""}</label>
          <div className="relative">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              ref={input}
              id={base}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={mostrar}
              aria-controls={listId}
              aria-activedescendant={mostrar ? `${listId}-${ativo}` : undefined}
              aria-invalid={!!erro}
              aria-describedby={`${base}-info`}
              autoComplete="off"
              required={required}
              maxLength={80}
              className="input pl-9"
              placeholder="Comece a digitar a cidade"
              value={texto}
              onFocus={() => setAberto(true)}
              onBlur={aoSair}
              onChange={(e) => { setTexto(e.target.value); setConfirmado(false); setAberto(true); setAtivo(0); setErro(null); }}
              onKeyDown={(e) => {
                if (!mostrar) { if (e.key === "ArrowDown" && sugestoes.length) setAberto(true); return; }
                if (e.key === "ArrowDown") { e.preventDefault(); setAtivo((a) => Math.min(a + 1, sugestoes.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); escolher(sugestoes[Math.min(ativo, sugestoes.length - 1)]); }
                else if (e.key === "Escape") { setAberto(false); }
              }}
            />
          </div>
          {mostrar && (
            <ul id={listId} role="listbox" aria-label="Cidades sugeridas"
              className="relative z-10 mt-1 max-h-60 w-full overflow-auto rounded-[14px] border border-line bg-sheet py-1 shadow-overlay">
              {sugestoes.map((m, i) => (
                <li
                  key={`${m.nome}-${m.uf}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === ativo}
                  onMouseDown={(e) => { e.preventDefault(); escolher(m); }}
                  onMouseEnter={() => setAtivo(i)}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-ui ${i === ativo ? "bg-brand-50 text-ink" : "text-ink-2"}`}
                >
                  <span>{m.nome}</span>
                  <span className="mono text-caption text-muted">{m.uf}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!semUf && (
          <div>
            <label className="label" htmlFor={`${base}-uf`}>{labelUf}{required ? " *" : ""}</label>
            <select
              id={`${base}-uf`}
              className="input"
              required={required}
              value={uf}
              onChange={(e) => {
                const novo = e.target.value;
                setUf(novo); setUfManual(true);
                if (confirmado && todos && !acharMunicipio(todos, texto, novo)) { setConfirmado(false); setErro("Essa cidade não é desse estado. Escolha de novo."); }
              }}
            >
              <option value="">—</option>
              {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
        )}
      </div>
      <p id={`${base}-info`} className={`mt-1 text-small ${erro ? "text-danger" : confirmado ? "text-brand-700" : "text-muted"}`} aria-live="polite">
        {erro
          ? erro
          : confirmado
            ? <span className="inline-flex items-center gap-1"><Check className="size-3.5" aria-hidden /> {texto} – {uf} confirmada</span>
            : hint ?? "Digite e escolha na lista; o estado é preenchido sozinho."}
      </p>
      {nameCidade && <input type="hidden" name={nameCidade} value={valorCidade} />}
      {nameUf && <input type="hidden" name={nameUf} value={uf} />}
      {nameJunto && <input type="hidden" name={nameJunto} value={confirmado ? `${texto}/${uf}` : vazio ? "" : texto} />}
    </div>
  );
}
