"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check, Copy, Link2 } from "lucide-react";
import { createCalendarFeedAction, revokeCalendarFeedAction } from "../../_actions/agenda";
import { confirmar } from "@/components/app/confirmar";

export type FeedInfo = { id: string; scope: "meus" | "escritorio"; createdAt: string; lastUsedAt: string | null; hint: string | null; mine: boolean; owner?: string | null };

const quando = (ts: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(ts));

/** "Conectar calendário": gera link ICS de mão única (Google, Outlook, Apple). O link aparece uma vez só. */
export function IcsCard({ feeds, socio, disponivel, compacto = false }: { feeds: FeedInfo[]; socio: boolean; disponivel: boolean; /** sem o parágrafo de explicação (o diálogo já explica) */ compacto?: boolean }) {
  const [pending, start] = useTransition();
  const [novo, setNovo] = useState<{ url: string; webcal: string; scope: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // Links revogados somem da lista na hora (sem esperar recarregar a página).
  const [revogados, setRevogados] = useState<Set<string>>(new Set());
  const router = useRouter();
  const lista = feeds.filter((f) => !revogados.has(f.id));

  const gerar = async (scope: "meus" | "escritorio") => {
    const existe = lista.some((f) => f.mine && f.scope === scope);
    if (existe && !(await confirmar("Gerar um link novo? O link atual deixa de funcionar nos calendários onde foi colado."))) return;
    setErr(null); setAviso(null); setCopiado(false);
    start(async () => {
      try {
        const r = await createCalendarFeedAction(scope);
        if (r.ok) { setNovo({ url: r.url, webcal: r.webcal, scope }); router.refresh(); }
        else setErr(r.error);
      } catch {
        setErr("Não foi possível gerar o link. Confira a conexão e tente de novo.");
      }
    });
  };

  if (!disponivel) return <p className="text-small text-muted">A assinatura de calendário ainda não está ativa neste ambiente.</p>;

  return (
    <div className="space-y-3 text-small">
      {!compacto && <p className="text-ink-2">
        Veja prazos e compromissos no Google Agenda, Outlook ou Apple. É de mão única: o que mudar aqui aparece lá em até algumas horas.
        Vão só data, tipo, título e número do processo. Observações e textos de publicação não saem do sistema.
        Prazos chegam com aviso 3 dias antes e na véspera.
      </p>}
      {compacto && <p className="text-ink-2">Vão data, tipo, título e número do processo. Prazos chegam com aviso 3 dias antes e na véspera.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => gerar("meus")}><Link2 size={15} aria-hidden />{pending ? "Gerando…" : lista.some((f) => f.mine && f.scope === "meus") ? "Gerar outro link meu" : "Criar meu link"}</button>
        {socio && <button type="button" className="btn-ghost" disabled={pending} onClick={() => gerar("escritorio")}><Link2 size={15} aria-hidden />Link do escritório inteiro</button>}
      </div>
      {err && <p role="alert" className="text-danger">{err}</p>}
      {aviso && !err && <p role="status" className="text-brand-700">{aviso}</p>}
      {novo && (
        <div className="rounded-lg border border-brand/40 bg-brand-50 p-4" role="status">
          <p className="font-semibold">Link {novo.scope === "escritorio" ? "do escritório" : "da sua agenda"} criado. Copie agora: ele não aparece de novo.</p>
          <div className="mt-2 flex gap-2">
            <input readOnly value={novo.url} className="input text-data" aria-label="Link do calendário" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn-ghost shrink-0" onClick={async () => { try { await navigator.clipboard.writeText(novo.url); setCopiado(true); } catch { setCopiado(false); } }}>
              {copiado ? <><Check size={15} aria-hidden />Copiado</> : <><Copy size={15} aria-hidden />Copiar</>}
            </button>
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-small text-ink-2">
            <li>Google Agenda: Outras agendas → + → Do URL → cole o link.</li>
            <li>Outlook: Adicionar calendário → Assinar da Web → cole o link.</li>
            <li>Apple (iPhone/Mac): <a href={novo.webcal} className="btn-link text-small">abrir direto</a> ou Arquivo → Nova assinatura.</li>
          </ul>
          <p className="mt-2 text-caption text-muted">Quem tiver o link vê esses itens. Não compartilhe; se vazar, gere outro.</p>
        </div>
      )}
      {lista.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {lista.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{f.scope === "escritorio" ? "Escritório inteiro" : f.mine ? "Minha agenda" : "Agenda pessoal"}{!f.mine && f.owner ? ` · ${f.owner}` : ""}{f.hint ? <span className="mono font-normal text-muted"> ···{f.hint}</span> : null}</p>
                <p className="mt-0.5 text-caption tabular-nums text-muted">Criado em {quando(f.createdAt)} · {f.lastUsedAt ? `último acesso ${quando(f.lastUsedAt)}` : "ainda não usado"}</p>
              </div>
              <button type="button" className="btn-link text-small text-danger" disabled={pending}
                onClick={async () => {
                  if (!(await confirmar("Revogar este link? Os calendários que usam ele param de atualizar."))) return;
                  setErr(null);
                  start(async () => {
                    try {
                      const r = await revokeCalendarFeedAction(f.id);
                      if (!r.ok) setErr(r.error);
                      else {
                        setRevogados((s) => new Set(s).add(f.id));
                        setAviso("Link revogado. Os calendários que usavam ele param de atualizar.");
                        router.refresh();
                      }
                    } catch {
                      setErr("Não foi possível revogar. Confira a conexão e tente de novo.");
                    }
                  });
                }}>
                Revogar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
