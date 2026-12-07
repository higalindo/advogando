import "server-only";
import { Copy, Mail, MessageCircle, Sparkles } from "lucide-react";
import type { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SectionHeader } from "@/components/app/bits";
import { ExplicarClienteBotao } from "./explicar-dialog";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;

/**
 * "Explicar ao cliente" (feature 5.1) para páginas de servidor: confere a permissão (cliente.whatsapp,
 * e pub.ver na publicação) e só então mostra o botão. A ação confere de novo no servidor.
 */
export async function BotaoExplicarCliente({ ctx, publicationId, processId, numero, className }: {
  ctx: Ctx; publicationId?: string | null; processId?: string | null; numero?: string | null; className?: string;
}) {
  const [whats, verPubs] = await Promise.all([can(ctx, "cliente.whatsapp"), publicationId ? can(ctx, "pub.ver") : Promise.resolve(true)]);
  if (!whats || !verPubs) return null;
  return <ExplicarClienteBotao alvo={publicationId ? { publicationId } : { processId: processId ?? null }} numero={numero ?? null} className={className} />;
}

type Linha = {
  id: string; texto_final: string; origem: string; editado: boolean; approved_by: string | null; approved_at: string;
  enviado_whatsapp_em: string | null; enviado_email_em: string | null; copiado_em: string | null;
  process_id: string | null; publication_id: string | null;
};

const quandoBR = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Histórico das explicações aprovadas (quem aprovou, quando, texto final e por onde saiu),
 * no processo ou no cliente. Some sem a migração 20261215000400_1 ou sem cliente.ver.
 */
export async function HistoricoExplicacoes({ ctx, processId, clientId, limite = 10 }: {
  ctx: Ctx; processId?: string | null; clientId?: string | null; limite?: number;
}) {
  if (!processId && !clientId) return null;
  if (!(await can(ctx, "cliente.ver"))) return null;
  let q = ctx.supabase.from("client_explanations")
    .select("id, texto_final, origem, editado, approved_by, approved_at, enviado_whatsapp_em, enviado_email_em, copiado_em, process_id, publication_id")
    .eq("office_id", ctx.office.id).order("approved_at", { ascending: false }).limit(limite);
  q = processId ? q.eq("process_id", processId) : q.eq("client_id", clientId!);
  const { data, error } = await q;
  if (error) return null;
  const linhas = (data ?? []) as Linha[];
  if (!linhas.length) return null;

  const ids = [...new Set(linhas.map((l) => l.approved_by).filter((x): x is string => !!x))];
  const { data: perfis } = ids.length
    ? await ctx.supabase.from("profiles").select("id, full_name, email").in("id", ids)
    : { data: [] as { id: string; full_name: string | null; email: string | null }[] };
  const nome = new Map(((perfis ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((p) => [p.id, p.full_name?.trim() || p.email || "Alguém da equipe"]));
  const quem = (uid: string | null) => (!uid ? "alguém que saiu da equipe" : uid === ctx.user.id ? "você" : nome.get(uid) ?? "alguém que saiu da equipe");

  return (
    <section aria-labelledby="explicacoes-t" className="card p-5">
      <SectionHeader id="explicacoes-t" title="Explicações ao cliente" count={linhas.length} className="mb-2" />
      <p className="hint -mt-1 mb-3">Textos aprovados pela equipe antes de ir para o cliente.</p>
      <ol className="space-y-3">
        {linhas.map((l) => {
          const envios = [
            l.enviado_whatsapp_em && { icone: MessageCircle, rotulo: "WhatsApp" },
            l.enviado_email_em && { icone: Mail, rotulo: "E-mail" },
            l.copiado_em && { icone: Copy, rotulo: "Copiado" },
          ].filter(Boolean) as { icone: typeof Mail; rotulo: string }[];
          const primeira = l.texto_final.replace(/\s+/g, " ").trim();
          return (
            <li key={l.id} className="rounded-lg border border-line p-3">
              <p className="text-caption text-muted">
                Aprovado por <span className="text-ink-2">{quem(l.approved_by)}</span> em <time dateTime={l.approved_at} className="font-mono tabular-nums">{quandoBR(l.approved_at)}</time>
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {l.origem === "ia" && <span className="badge border-brand/30 bg-brand-50 text-brand-700"><Sparkles size={11} aria-hidden />{l.editado ? "IA, editado" : "IA, sem edição"}</span>}
                {l.origem !== "ia" && <span className="badge border-line text-muted">Escrito pela equipe</span>}
                {envios.length
                  ? envios.map(({ icone: I, rotulo }) => <span key={rotulo} className="badge border-line bg-sunken text-ink-2"><I size={11} aria-hidden />{rotulo}</span>)
                  : <span className="badge border-line text-muted">Envio não registrado</span>}
              </div>
              <details className="group mt-2">
                <summary className="cursor-pointer text-small text-ink-2">
                  <span className="line-clamp-2 group-open:hidden">{primeira}</span>
                  <span className="hidden text-ui text-ink group-open:inline">Texto enviado</span>
                </summary>
                <p className="mt-1 whitespace-pre-wrap text-small text-ink [overflow-wrap:anywhere]">{l.texto_final}</p>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
