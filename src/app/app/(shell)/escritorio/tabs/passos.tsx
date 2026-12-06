import Link from "next/link";
import { Check, Circle, Hourglass, BookOpen } from "lucide-react";
import { HELP_ARTICLES, HELP_CATEGORIES } from "@/lib/help-articles";
import { passosJuridicos, motivoAguardando } from "../../hoje/passos";
import { PassosVisiveis, PassosAcoes } from "../passos-client";
import type { EscCtx } from "./types";

const TELAS_COM_DICA = ["hoje", "publicacoes", "agenda", "board", "processos", "clientes", "financeiro", "escritorio", "notificacoes"];

/**
 * Escritório › Primeiros passos: a lista de 6 passos (mesma da lateral e do Hoje), mostrar/esconder,
 * visita guiada, atalhos, dicas por tela, tópicos de ajuda e "Rever as boas-vindas".
 */
export async function PassosTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, user, profile } = ctx;
  const ob = (office.onboarding ?? {}) as { steps?: Record<string, boolean>; passos_ocultos?: unknown };
  const steps = ob.steps ?? {};
  const contar = async (p: PromiseLike<{ count: number | null; error: unknown }>) => { const r = await p; return r.error ? 0 : r.count ?? 0; };
  const [oabs, push, procs, confirmados, ligados] = await Promise.all([
    contar(supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", office.id)),
    contar(supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id)),
    contar(supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id)),
    contar(supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).in("status", ["confirmado", "cumprido"])),
    contar(supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id).not("client_id", "is", null)),
  ]);
  const passos = passosJuridicos({
    steps, temOab: oabs > 0, temCelular: push > 0, temProcesso: procs > 0, temPrazoConfirmado: confirmados > 0, temClienteLigado: ligados > 0,
  });
  const feitos = passos.filter((p) => p.estado === "feito").length;

  const prefs = ((profile as { prefs?: { passos_ocultos?: boolean; tips?: Record<string, boolean> } } | null)?.prefs) ?? {};
  const ocultou = Array.isArray(ob.passos_ocultos) && (ob.passos_ocultos as unknown[]).includes(user.id);
  const ocultos = prefs.passos_ocultos === true || ocultou;
  const vistas = Object.entries(prefs.tips ?? {}).filter(([k, v]) => v && TELAS_COM_DICA.includes(k)).length;
  const dicasLigadas = vistas < TELAS_COM_DICA.length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <section aria-labelledby="h-passos" className="card p-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="h-passos" className="text-heading text-ink">Primeiros passos</h2>
              <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Um de cada vez, no seu ritmo.</p>
            </div>
            <span className="text-small text-muted"><span className="font-mono tabular-nums text-ink">{feitos}/{passos.length}</span> feitos</span>
          </div>
          <div className="mt-3 h-1.5 rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos} aria-label="Primeiros passos feitos">
            <div className="h-1.5 rounded-full bg-brand transition-settle" style={{ width: `${(feitos / passos.length) * 100}%` }} />
          </div>
          <p className="mt-2 text-small text-muted">Os passos se completam sozinhos conforme você usa o app.</p>
          <ol className="mt-3 divide-y divide-line text-sm">
            {passos.map((p) => (
              <li key={p.key} className="flex items-start gap-3 py-3">
                {p.estado === "feito" ? <span aria-hidden className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-brand text-on-brand"><Check size={13} strokeWidth={2.5} /></span>
                  : p.estado === "aguardando" ? <Hourglass size={18} strokeWidth={1.5} className="mt-px shrink-0 text-muted" aria-hidden />
                  : <Circle size={18} strokeWidth={1.5} className="mt-px shrink-0 text-line-strong/60" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className={p.estado === "feito" ? "text-muted line-through" : "font-semibold text-ink"}>
                    <span className="sr-only">{p.estado === "feito" ? "Feito: " : p.estado === "aguardando" ? "Aguardando: " : "A fazer: "}</span>{p.label}
                  </p>
                  <p className="text-small text-muted">{p.estado === "aguardando" ? motivoAguardando(p.key) : p.detalhe}</p>
                </div>
                {p.estado === "a_fazer" && <Link href={p.href} className="btn-ghost shrink-0 px-3 py-1 text-small">Fazer agora</Link>}
              </li>
            ))}
          </ol>
          <div className="mt-3 border-t border-line pt-3"><PassosVisiveis ocultos={ocultos} /></div>
        </section>

        <section aria-labelledby="h-ajuda-rapida" className="card p-5">
          <h2 id="h-ajuda-rapida" className="text-heading text-ink">Ajuda para começar</h2>
          <div className="mt-3"><PassosAcoes dicasLigadas={dicasLigadas} /></div>
        </section>
      </div>

      <section aria-labelledby="h-topicos" className="card h-fit p-5 text-sm">
        <h2 id="h-topicos" className="flex items-center gap-2 text-heading text-ink"><BookOpen size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Como funciona</h2>
        <div className="mt-2 space-y-3">
          {HELP_CATEGORIES.map((cat) => {
            const arts = HELP_ARTICLES.filter((a) => a.category === cat);
            if (!arts.length) return null;
            return (
              <div key={cat}>
                <h3 className="eyebrow mb-1.5">{cat}</h3>
                <ul className="space-y-1">
                  {arts.map((a) => <li key={a.id}><Link href={`/app/ajuda#${a.id}`} className="btn-link text-left">{a.title}</Link></li>)}
                </ul>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-small text-muted">Não achou? <Link href="/app/ajuda/suporte" className="btn-link">Fale com o suporte</Link>.</p>
      </section>
    </div>
  );
}
