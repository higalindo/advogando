"use client";
import { rotuloOab } from "@/lib/oab-formato";
import { useEffect, useId, useRef, useState } from "react";
import { CircleAlert, Loader2, UserCheck } from "lucide-react";

/**
 * Confere a OAB (UF + número) e mostra o nome do titular para quem está cadastrando confirmar
 * que é a inscrição certa. Não exige que o titular seja a pessoa logada: secretaria e equipe
 * cadastram a OAB dos advogados do escritório.
 *
 * `onChange(pronta)`: true quando dá para seguir (titular confirmado, ou sem nome para confirmar).
 * A consulta roda sozinha quando UF e número ficam completos (com espera de 700 ms) e o resultado
 * fica guardado por UF+número, para não repetir a consulta paga ao digitar e apagar.
 */
type Resultado =
  | { tipo: "nome"; nome: string; aviso?: string }
  | { tipo: "sem-nome"; texto: string; aviso?: string }
  | { tipo: "erro"; texto: string }
  | { tipo: "limite" }
  | { tipo: "indisponivel" };

const cache = new Map<string, Resultado>();

/** Mesma regra do servidor (validarOabFormato): só dígitos (1 a 6, sem zeros à esquerda) e no máximo uma letra no fim. */
function normalizar(numero: string): { digitos: string } | { erro: string } | null {
  const bruto = numero.toUpperCase().replace(/[\s.\-/]/g, "");
  if (!bruto) return null;
  const m = /^(\d{1,7})([A-Z])?$/.exec(bruto);
  if (!m) return { erro: "Número da OAB inválido. Use só os números da inscrição." };
  const digitos = m[1].replace(/^0+/, "");
  if (!digitos || digitos.length > 6) return { erro: "O número da OAB tem de 1 a 6 dígitos." };
  return { digitos };
}

/** Só consulta com número de 3+ dígitos e depois de uma pausa: não gasta consulta com cada tecla. */
const MIN_DIGITOS = 3;
const ESPERA_MS = 1200;

export function OabTitular({ uf, numero, onChange, name, className = "" }: {
  uf: string; numero: string; onChange?: (pronta: boolean) => void; className?: string;
  /** Dentro de um <form>: a caixa de confirmação vira campo obrigatório com esse nome (o navegador barra o envio sem ela). */
  name?: string;
}) {
  const id = useId();
  const n = normalizar(numero);
  const erroLocal = n && "erro" in n ? n.erro : null;
  const digitos = n && "digitos" in n ? n.digitos : "";
  const chave = uf && digitos.length >= MIN_DIGITOS ? `${uf.toUpperCase()}:${digitos}` : "";
  const [res, setRes] = useState<Resultado | null>(chave ? cache.get(chave) ?? null : null);
  const [carregando, setCarregando] = useState(false);
  const [confirmado, setConfirmado] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setConfirmado(false);
    if (!chave) { setRes(null); setCarregando(false); return; }
    const guardado = cache.get(chave);
    if (guardado) { setRes(guardado); setCarregando(false); return; }
    setRes(null);
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setCarregando(true);
      try {
        const r = await fetch("/api/oab/validar", {
          method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal,
          body: JSON.stringify({ uf: uf.toUpperCase(), numero: digitos }),
        });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; verified?: boolean; holderName?: string | null; message?: string; aviso?: string | null };
        const aviso = j.aviso ?? undefined;
        let out: Resultado;
        if (r.status === 429) out = { tipo: "limite" };
        else if (!r.ok) out = { tipo: "indisponivel" };
        else if (!j.ok) out = { tipo: "erro", texto: j.message || "Não encontramos essa inscrição. Confira o número e a UF." };
        else if (j.holderName) out = { tipo: "nome", nome: j.holderName, aviso };
        else out = { tipo: "sem-nome", aviso, texto: j.verified ? "Inscrição encontrada." : "Ainda não achamos o nome do titular (pode ser uma OAB sem publicações recentes). Confira o número e a UF antes de seguir." };
        if (out.tipo !== "indisponivel" && out.tipo !== "limite") cache.set(chave, out);
        setRes(out);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setRes({ tipo: "indisponivel" });
      } finally {
        if (!ctl.signal.aborted) setCarregando(false);
      }
    }, ESPERA_MS);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [chave, uf, digitos, tentativa]);

  // Pronta: com nome, só depois de confirmar; sem nome, limite de consultas ou consulta fora do ar, segue
  // (o servidor confere a inscrição de novo ao salvar). Número inválido, inscrição não encontrada ou conferindo: não segue.
  const pronta = erroLocal || !chave ? false : carregando || !res ? false : res.tipo === "nome" ? confirmado : res.tipo !== "erro";
  useEffect(() => { onChangeRef.current?.(pronta); }, [pronta]);

  if (erroLocal) return <p className={`flex items-start gap-2 text-small text-danger ${className}`} aria-live="polite"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{erroLocal}</p>;
  if (!chave) return null;
  return (
    <div className={`text-small ${className}`} aria-live="polite">
      {carregando && <p className="flex items-center gap-2 text-muted"><Loader2 className="size-4 animate-spin" aria-hidden /> Conferindo a OAB…</p>}
      {!carregando && res?.tipo === "nome" && (
        <div className="rounded-[12px] border border-brand-100 bg-brand-50 p-3.5">
          <p className="flex items-start gap-2 text-ink"><UserCheck className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
            <span>{rotuloOab(uf, digitos)} está em nome de <strong className="font-semibold">{res.nome}</strong>.</span>
          </p>
          <label htmlFor={id} className="mt-2.5 flex cursor-pointer items-start gap-2.5 text-ink">
            <input id={id} type="checkbox" name={name} value="1" required={!!name} className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
            <span>É esta a OAB que quero acompanhar</span>
          </label>
          {res.aviso && <p className="mt-2 text-caption text-ink-2">{res.aviso}</p>}
        </div>
      )}
      {!carregando && res?.tipo === "sem-nome" && <p className="text-ink-2">{res.texto}{res.aviso ? ` ${res.aviso}` : ""}</p>}
      {!carregando && res?.tipo === "limite" && (
        <p className="text-muted">Muitas consultas seguidas. Aguarde alguns minutos e <button type="button" className="font-semibold text-ink underline underline-offset-2" onClick={() => setTentativa((x) => x + 1)}>confira de novo</button>; se preferir, siga: a inscrição é conferida ao salvar.</p>
      )}
      {!carregando && res?.tipo === "erro" && <p className="flex items-start gap-2 text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{res.texto}</p>}
      {!carregando && res?.tipo === "indisponivel" && <p className="text-muted">Não deu para conferir o nome agora. Conferimos de novo ao salvar.</p>}
    </div>
  );
}
