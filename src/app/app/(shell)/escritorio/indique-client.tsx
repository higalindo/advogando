"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Copy, MessageCircle } from "lucide-react";
import { aceitarRegrasIndicacao } from "../../_actions/indicacao";

/** Link de indicação com copiar e enviar por WhatsApp. */
export function ReferralLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState(false);
  const texto = `Uso o Advogando para acompanhar publicações e prazos. Assine pelo meu link e ganhe 1 mês de crédito na assinatura: ${link}`;
  return (
    <div className="space-y-2">
      <label className="label" htmlFor="ind-link">Seu link</label>
      <input id="ind-link" className="input mono text-xs" value={link} readOnly onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied(true); setErr(false); } catch { setErr(true); }
        }}>
          <Copy size={15} aria-hidden /> {copied ? "Copiado!" : "Copiar link"}
        </button>
        <a className="btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer">
          <MessageCircle size={15} aria-hidden /> Enviar por WhatsApp
        </a>
      </div>
      {err && <p role="alert" className="text-small text-danger">Não deu para copiar. Selecione o link acima e copie.</p>}
      {copied && <p role="status" className="sr-only">Link copiado.</p>}
    </div>
  );
}

/** Aceite das regras do programa: o link só aparece depois. */
export function AceiteRegras({ podeAceitar }: { podeAceitar: boolean }) {
  const router = useRouter();
  const [ok, setOk] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!podeAceitar) return <p className="text-sm text-muted">Para ver o link, um(a) sócio(a) precisa aceitar as regras do programa.</p>;
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) { setErro("Marque que leu e aceita as regras."); return; }
      setErro(null);
      start(async () => {
        const r = await aceitarRegrasIndicacao({ aceito: true });
        if (!r.ok) { setErro(r.error); return; }
        router.refresh();
      });
    }}>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-4" checked={ok} onChange={(e) => setOk(e.target.checked)} aria-describedby="ind-regras-h" />
        <span>Li e aceito as regras do programa de indicação (ao lado).
          <span id="ind-regras-h" className="block text-small font-normal text-muted">O aceite vale para o escritório e fica registrado com data, hora e quem aceitou.</span></span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending || !ok}>{pending ? "Registrando…" : "Aceitar e ver meu link"}</button>
        {erro && <span role="alert" className="text-sm text-danger">{erro}</span>}
      </div>
    </form>
  );
}
