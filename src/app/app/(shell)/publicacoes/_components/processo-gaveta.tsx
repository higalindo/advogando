import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import Link from "@/components/link";
import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import type { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { normalizarNome } from "@/lib/text";
import { dmy } from "@/components/app/bits";
import { DrawerShell } from "@/app/app/(shell)/agenda/quick-view-client";
import { ETAPAS_PROCESSO, areaLabel } from "@/app/app/(shell)/board/board-config";
import { CopiarNumero } from "../[id]/client";
import { ProcessoGavetaAcoes } from "./processo-gaveta-acoes";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ?abrir=processo-<uuid> (ou processo:<uuid>) → id do processo; outro valor = null. */
export function processoDoAbrir(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[v.length - 1] : v;
  const m = /^processo[:-](.+)$/i.exec(s ?? "");
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : null;
}

/** URL atual com ?abrir= (ou sem ele, se `ref` for null), mantendo os outros parâmetros. */
export function comAbrir(path: string, qs: string, ref: string | null) {
  const sp = new URLSearchParams(qs);
  sp.delete("abrir");
  if (ref) sp.set("abrir", ref);
  const s = sp.toString();
  return `${path}${s ? `?${s}` : ""}`;
}

const quandoBR = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Gaveta do processo sobre a caixa de publicações (?abrir=processo-<id>): número, tribunal, fase, área,
 * responsável e cliente; próximos prazos, próximo compromisso, anotações e publicações abertas.
 * "Abrir completo" leva à página do processo. Busca já filtrando pelo escritório.
 */
export async function ProcessoGaveta({ ctx, id, closeHref }: { ctx: Ctx; id: string; closeHref: string }) {
  const { supabase, office, user } = ctx;
  const buscar = (cols: string) => supabase.from("processes").select(cols as "*").eq("id", id).eq("office_id", office.id).maybeSingle();
  let r = await buscar("id, numero, numero_mask, tribunal, classe, orgao, status, notes, responsible_id, client_id, etapa, area, clients(id, name)");
  if (r.error) r = await buscar("id, numero, numero_mask, tribunal, classe, orgao, status, notes, responsible_id, client_id, clients(id, name)");
  const p = r.data as Record<string, unknown> | null;
  if (!p) {
    return (
      <DrawerShell title="Processo não encontrado" closeHref={closeHref}>
        <p className="text-body text-muted">Este processo não existe mais ou não é deste escritório.</p>
      </DrawerShell>
    );
  }

  const agora = new Date().toISOString();
  const hoje = hojeBR();
  const [verCliente, podeTarefa, prazosR, eventoR, pubsR, membrosR] = await Promise.all([
    can({ supabase, office, user }, "cliente.ver").catch(() => false),
    can({ supabase, office, user }, "tarefa.editar").catch(() => false),
    supabase.from("deadlines").select("id, title, status, data_fim").eq("office_id", office.id).eq("process_id", id)
      .in("status", ["sugerido", "confirmado"]).gte("data_fim", hoje).order("data_fim", { ascending: true }).limit(5),
    supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).eq("process_id", id)
      .neq("kind", "prazo").gte("starts_at", agora).order("starts_at", { ascending: true }).limit(1),
    supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("process_id", id).in("status", ["nova", "lida"]).neq("ativo", false),
    supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id).order("created_at").limit(200),
  ]);
  const membros = ((membrosR.data ?? []) as unknown as { user_id: string; profiles: { full_name?: string | null; email?: string | null } | null }[])
    .map((m) => ({ id: String(m.user_id), nome: m.profiles?.full_name?.trim() || m.profiles?.email || "Membro da equipe" }));
  const numero = String(p.numero_mask ?? p.numero ?? "");
  const cliente = verCliente && p.clients ? (p.clients as { id: string; name: string }) : null;
  const resp = p.responsible_id ? membros.find((m) => m.id === p.responsible_id)?.nome ?? "Fora da equipe" : null;
  const fase = typeof p.etapa === "string" ? ETAPAS_PROCESSO.find((e) => e.key === p.etapa)?.label ?? null : null;
  const area = typeof p.area === "string" ? areaLabel(p.area) : null;
  const prazos = (prazosR.data ?? []) as { id: string; title: string; status: string; data_fim: string | null }[];
  const evento = ((eventoR.data ?? []) as { id: string; title: string; kind: string; starts_at: string; all_day: boolean }[])[0] ?? null;
  const pubsAbertas = pubsR.count ?? 0;
  const notas = typeof p.notes === "string" ? p.notes.trim() : "";

  const linha = (rotulo: string, valor: ReactNode) => (
    <div className="grid grid-cols-[110px_1fr] gap-3 py-1.5"><dt className="text-muted">{rotulo}</dt><dd className="min-w-0 text-ink">{valor ?? <span className="text-muted">—</span>}</dd></div>
  );

  return (
    <DrawerShell title={numero || "Processo"} eyebrow="Processo" closeHref={closeHref}>
      <div className="space-y-6 text-small">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {p.classe ? <p className="text-ink-2">{corrigirCaixaAlta(String(p.classe))}</p> : <span />}
          <Link href={`/app/processos/${id}`} className="btn-ghost py-1.5"><ExternalLink size={14} aria-hidden />Abrir completo</Link>
        </div>
        <dl className="divide-y divide-line">
          {linha("Número", numero ? <CopiarNumero numero={numero} /> : null)}
          {linha("Tribunal", [p.tribunal, p.orgao].filter(Boolean).join(" · ") || null)}
          {linha("Fase", fase)}
          {linha("Área", area)}
          {linha("Responsável", resp)}
          {linha("Cliente", cliente
            ? <Link href={`/app/clientes/${cliente.id}`} className="font-semibold text-ink hover:underline">{normalizarNome(cliente.name)}</Link>
            : p.client_id && !verCliente ? <span className="text-muted">Informado (sem acesso a clientes)</span> : null)}
        </dl>

        <section aria-labelledby="pg-prazos">
          <h3 id="pg-prazos" className="eyebrow">Próximos prazos</h3>
          {prazos.length ? (
            <ul className="mt-2 space-y-1.5">
              {prazos.map((d) => (
                <li key={d.id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 text-ink">{d.title}{d.status === "sugerido" && <span className="ml-1 text-caption text-warn">(a confirmar)</span>}</span>
                  <span className="shrink-0 font-mono text-caption tabular-nums text-ink-2">{d.data_fim ? dmy(d.data_fim) : "—"}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-muted">Nenhum prazo em aberto.</p>}
        </section>

        <section aria-labelledby="pg-evento">
          <h3 id="pg-evento" className="eyebrow">Próximo compromisso</h3>
          {evento ? (
            <p className="mt-1 text-ink">{evento.title} <span className="font-mono text-caption tabular-nums text-ink-2">{evento.all_day ? dmy(evento.starts_at.slice(0, 10)) : quandoBR(evento.starts_at)}</span></p>
          ) : <p className="mt-1 text-muted">Nenhuma audiência ou compromisso marcado.</p>}
        </section>

        <section aria-labelledby="pg-notas">
          <h3 id="pg-notas" className="eyebrow">Últimas anotações</h3>
          {notas ? <p className="mt-1 line-clamp-6 whitespace-pre-line text-ink-2">{notas}</p> : <p className="mt-1 text-muted">Sem anotações.</p>}
        </section>

        <p className="text-ink-2">
          Publicações abertas: <span className="font-mono font-semibold tabular-nums text-ink">{pubsAbertas}</span>
          {pubsAbertas > 0 && <> · <Link href={`/app/publicacoes?f=todas&q=${encodeURIComponent(numero)}`} className="btn-link text-small">ver na caixa</Link></>}
        </p>

        <ProcessoGavetaAcoes processo={{ id, nome: numero || "Processo" }} cliente={cliente ? { id: cliente.id, nome: normalizarNome(cliente.name) } : null}
          numero={numero || null} membros={membros} eu={user.id} podeTarefa={podeTarefa} />
      </div>
    </DrawerShell>
  );
}
