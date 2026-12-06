"use client";
import { useEffect, useRef, useState } from "react";
import { UFS } from "@/lib/plans";
import { OabTitular } from "@/components/oab-titular";

/** Campos UF + número do "Incluir OAB", com a conferência do titular (nome para a pessoa confirmar). */
export function IncluirOabCampos() {
  const [uf, setUf] = useState("");
  const [numero, setNumero] = useState("");
  const [pronta, setPronta] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const numRef = useRef<HTMLInputElement>(null);
  // Sem conferência concluída (e, havendo nome, confirmada) o navegador não envia o formulário.
  useEffect(() => {
    numRef.current?.setCustomValidity(pronta || !numero.trim() ? "" : "Aguarde a conferência da OAB e confirme o titular.");
  }, [pronta, numero]);
  // O formulário limpa os campos depois de salvar (form.reset()): limpa a conferência junto.
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const limpar = () => { setUf(""); setNumero(""); setPronta(false); };
    form.addEventListener("reset", limpar);
    return () => form.removeEventListener("reset", limpar);
  }, []);
  return (
    <div ref={ref} className="space-y-2">
      <div className="grid grid-cols-[90px_1fr] gap-2">
        <select id="oab-uf" name="uf" required className="input" aria-label="UF" onChange={(e) => setUf(e.target.value)}><option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
        <input ref={numRef} name="number" required className="input mono" placeholder="Número" aria-label="Número da OAB" inputMode="numeric" maxLength={14} onChange={(e) => setNumero(e.target.value)} />
      </div>
      <OabTitular uf={uf} numero={numero} name="titular_confirmado" onChange={setPronta} />
    </div>
  );
}
