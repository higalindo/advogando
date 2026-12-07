import { CalendarClock } from "lucide-react";
import type { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { garantirSugestoesRecentes, sugestoesPendentes, type AudienciaSugerida } from "@/lib/audiencias-sugeridas-db";
import { AudienciaSugeridaCartao, type AudienciaCartaoDados } from "@/components/app/audiencia-sugerida-cartao";

type Ctx = Pick<Awaited<ReturnType<typeof requireOffice>>, "supabase" | "office" | "user" | "role">;

/** Linha do banco → dados do cartão (só o que a tela precisa). */
export function paraCartao(s: AudienciaSugerida, numeroPub?: string | null, tituloPub?: string | null): AudienciaCartaoDados {
  return {
    id: s.id, data: String(s.data).slice(0, 10), hora: s.hora, tipo: s.tipo, modalidade: s.modalidade, link: s.link, local: s.local,
    partes: Array.isArray(s.partes) ? s.partes : [], trecho: s.trecho, origem: s.origem, status: s.status, eventId: s.event_id,
    processoId: s.process_id, numero: s.processes?.numero_mask ?? numeroPub ?? s.publications?.numero_processo_mask ?? null,
    publicacaoId: s.publication_id, publicacaoTitulo: tituloPub ?? s.publications?.ai_title ?? null,
  };
}

/**
 * Agenda (item 3.1): audiências lidas nas publicações e ainda não confirmadas, num painel tracejado à parte
 * (não entram na grade nem geram lembrete até alguém confirmar). Sem a tabela (migração pendente), não aparece.
 */
export async function AudienciasSugeridasPainel({ ctx }: { ctx: Ctx }) {
  await garantirSugestoesRecentes(ctx.office.id);
  const [lista, podeDecidir] = await Promise.all([
    sugestoesPendentes(ctx.supabase, ctx.office.id),
    ctx.role === "owner" || ctx.role === "admin" ? Promise.resolve(true) : can(ctx, "agenda.editar"),
  ]);
  if (!lista?.length) return null;
  const n = lista.length;
  return (
    <details className="card mb-5 px-4 py-3 text-small" open={n <= 3 || undefined}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-ink sm:min-h-0 [&::-webkit-details-marker]:hidden">
        <CalendarClock size={16} aria-hidden className="shrink-0 text-ink-2" />
        <span className="min-w-0 flex-1">
          <strong className="font-semibold tabular-nums">{n === 1 ? "1 audiência sugerida" : `${n} audiências sugeridas`}</strong>
          {" "}nas publicações. Confirme para entrar na agenda (com lembretes) ou descarte.
        </span>
        <span className="btn-link shrink-0 text-caption">Ver</span>
      </summary>
      <ul className="mt-3 grid gap-3 md:grid-cols-2" aria-label="Audiências sugeridas">
        {lista.map((s) => (
          <li key={s.id} className="min-w-0"><AudienciaSugeridaCartao a={paraCartao(s)} podeDecidir={podeDecidir} naAgenda /></li>
        ))}
      </ul>
    </details>
  );
}
