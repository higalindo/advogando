"use client";
import { useRouter } from "@/lib/nav-painel";
import { useRef, useState, useTransition } from "react";
import { STATUS_LABEL, STATUS_CLS } from "@/app/app/(shell)/ajuda/suporte/status";
import { staffReply, staffSetStatus } from "./actions";

const ERRO_REDE = "Não foi possível concluir. Confira a conexão e tente de novo.";
type Situacao = "aberto" | "respondido" | "resolvido";

export function StaffReply({ id }: { id: string }) {
  const router = useRouter();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="card p-5" onSubmit={(e) => {
      e.preventDefault();
      const body = ref.current?.value ?? "";
      if (!body.trim()) { setMsg({ ok: false, text: "Escreva a resposta." }); return; }
      setMsg(null);
      start(async () => {
        try {
          const r = await staffReply(id, body);
          if (r.ok) { if (ref.current) ref.current.value = ""; setMsg({ ok: true, text: "Resposta enviada e cliente avisado." }); router.refresh(); }
          else setMsg({ ok: false, text: r.error });
        } catch {
          setMsg({ ok: false, text: ERRO_REDE });
        }
      });
    }}>
      <label htmlFor="staff-reply" className="label">Responder como suporte</label>
      <textarea id="staff-reply" ref={ref} rows={5} maxLength={5000} className="input" />
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Enviando…" : "Enviar resposta"}</button>
        {msg && <span role="status" className={`text-small font-medium ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

/** Selo + seletor da situação. O selo acompanha a escolha na hora e volta ao valor anterior se a gravação falhar. */
export function StaffStatus({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [atual, setAtual] = useState(status);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <p><span className={`badge ${STATUS_CLS[atual] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[atual] ?? atual}</span></p>
      <span className="inline-flex flex-wrap items-center gap-2">
        <label htmlFor="staff-status" className="text-ui text-ink">Situação</label>
        <select id="staff-status" className="input w-44" value={atual} disabled={pending}
          onChange={(e) => {
            const anterior = atual;
            const v = e.target.value as Situacao;
            setAtual(v);
            setErr(null);
            start(async () => {
              try {
                const r = await staffSetStatus(id, v);
                if (r.ok) router.refresh();
                else { setAtual(anterior); setErr(r.error); }
              } catch {
                setAtual(anterior);
                setErr(ERRO_REDE);
              }
            });
          }}>
          <option value="aberto">Aguardando suporte</option>
          <option value="respondido">Respondido</option>
          <option value="resolvido">Resolvido</option>
        </select>
        {err && <span role="alert" className="text-caption text-danger">{err}</span>}
      </span>
    </div>
  );
}
