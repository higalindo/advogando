"use client";
import { useEffect, useRef, useState } from "react";
import { UFS } from "@/lib/plans";
import { OabTitular } from "@/components/oab-titular";
import { conferirTesteOab } from "../../../_actions/escritorio";

type Teste = { tipo: "livre" | "confirmar" | "sem-permissao"; mensagem?: string } | null;

/**
 * Campos UF + número do "Incluir OAB", com a conferência do titular (nome para a pessoa confirmar).
 * Com o escritório em teste, avisa se a OAB já teve o teste grátis em outra conta: para incluir, quem gerencia
 * o plano marca que concorda com o fim do teste e a cobrança na hora (campo confirmar_cobranca).
 */
export function IncluirOabCampos() {
  const [uf, setUf] = useState("");
  const [numero, setNumero] = useState("");
  const [pronta, setPronta] = useState(false);
  const [teste, setTeste] = useState<Teste>(null);
  const [conferindoTeste, setConferindoTeste] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const numRef = useRef<HTMLInputElement>(null);

  // Titular conferido: confere também se a OAB já teve o teste grátis em outra conta.
  useEffect(() => {
    setTeste(null);
    if (!pronta || !uf || !numero.trim()) return;
    let vivo = true;
    setConferindoTeste(true);
    conferirTesteOab({ uf, numero })
      .then((r) => { if (vivo) setTeste(r.ok ? { tipo: r.tipo, mensagem: r.mensagem } : { tipo: "livre" }); })
      .catch(() => { if (vivo) setTeste({ tipo: "livre" }); }) // o servidor confere de novo ao salvar
      .finally(() => { if (vivo) setConferindoTeste(false); });
    return () => { vivo = false; };
  }, [pronta, uf, numero]);

  // Sem conferência concluída (e, havendo nome, confirmada) o navegador não envia o formulário.
  useEffect(() => {
    const msg = !numero.trim() ? ""
      : !pronta ? "Aguarde a conferência da OAB e confirme o titular."
      : conferindoTeste ? "Aguarde a conferência da OAB."
      : teste?.tipo === "sem-permissao" ? "Só um(a) sócio(a) que gerencia o plano pode incluir esta OAB agora."
      : "";
    numRef.current?.setCustomValidity(msg);
  }, [pronta, numero, conferindoTeste, teste]);

  // O formulário limpa os campos depois de salvar (form.reset()): limpa a conferência junto.
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const limpar = () => { setUf(""); setNumero(""); setPronta(false); setTeste(null); };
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
      {pronta && teste && teste.tipo !== "livre" && (
        <div role="alert" className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
          <p>{teste.mensagem}</p>
          {teste.tipo === "confirmar" && (
            <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" name="confirmar_cobranca" value="1" required className="mt-0.5 size-4 shrink-0" />
              <span>Concordo: incluir esta OAB, encerrar o teste grátis e pagar a mensalidade agora no cartão de crédito.</span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
