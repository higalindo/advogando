"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { AREAS, AREA_LABEL, AREA_NOTA, type Area } from "./lib";
import { resetOfficeAreas } from "../../_actions/escritorio";

export function ResetForm({ counts, officeName }: { counts: Record<Area, number>; officeName: string }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<Area>>(new Set());
  const [conf, setConf] = useState("");
  const [buscar, setBuscar] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const total = [...sel].reduce((s, a) => s + (counts[a] ?? 0), 0);
  const confOk = conf.trim().toLowerCase() === officeName.trim().toLowerCase();
  const comDados = AREAS.filter((a) => counts[a] > 0);
  const tudo = comDados.length > 0 && comDados.every((a) => sel.has(a));
  const motivo = !sel.size ? "Marque ao menos uma área." : !confOk ? "Digite o nome do escritório para confirmar." : null;
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault(); if (motivo) return; setMsg(null);
      start(async () => {
        const r = await resetOfficeAreas({ areas: [...sel], confirmacao: conf, buscarDeNovo: buscar });
        if (r.ok) {
          const n = Object.values(r.apagados).reduce((s, v) => s + (Number(v) || 0), 0);
          setMsg({ ok: true, text: `Pronto: ${n.toLocaleString("pt-BR")} item(ns) apagados.` });
          setSel(new Set()); setConf(""); router.refresh();
        } else setMsg({ ok: false, text: r.error });
      });
    }}>
      <fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <legend className="label">O que apagar</legend>
          {comDados.length > 0 && (
            <button type="button" className="btn-link text-small" onClick={() => setSel(tudo ? new Set() : new Set(comDados))}>{tudo ? "Desmarcar tudo" : "Marcar tudo"}</button>
          )}
        </div>
        <ul className="divide-y divide-line rounded-lg border border-line bg-sheet">
          {AREAS.map((a) => (
            <li key={a}>
              <label className="flex min-h-11 items-start gap-3 px-4 py-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-4" checked={sel.has(a)} disabled={!counts[a]}
                  onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(a); else s.delete(a); setSel(s); }} />
                <span className="flex-1">
                  <span className="font-semibold text-ink">{AREA_LABEL[a]}</span> {counts[a] ? <span className="font-mono text-[0.75rem] tabular-nums text-muted">· {counts[a].toLocaleString("pt-BR")}</span> : <span className="text-small text-muted">· Nada aqui.</span>}
                  {AREA_NOTA[a] && <span className="block text-small font-normal text-muted">{AREA_NOTA[a]}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {sel.has("publicacoes") && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" checked={buscar} onChange={(e) => setBuscar(e.target.checked)} />
          <span>Na próxima busca, trazer de novo as publicações dos últimos 30 dias<span className="block text-small text-muted">As que voltarem com o prazo já vencido vão direto para Lidas, sem alerta.</span></span>
        </label>
      )}
      <div>
        <label className="label" htmlFor="rz-conf">Para confirmar, digite o nome do escritório: <span className="mono">{officeName}</span></label>
        <input id="rz-conf" className="input" value={conf} onChange={(e) => setConf(e.target.value)} autoComplete="off" aria-describedby="rz-motivo" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending || !!motivo} aria-describedby="rz-motivo">
          {pending ? "Apagando…" : total ? `Apagar o que marquei (${total.toLocaleString("pt-BR")} ${total === 1 ? "item" : "itens"})` : "Apagar o que marquei"}
        </button>
        {motivo && <span id="rz-motivo" className="text-small text-muted">{motivo}</span>}
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
    </form>
  );
}
