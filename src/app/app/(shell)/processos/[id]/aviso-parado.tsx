import "server-only";
import Link from "@/components/link";
import { createAdminClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { diasParado, processoEncerrado, processoParadoConfig, silenciado, linkParados } from "@/lib/controle-avisos";
import { SilenciarParado } from "./silenciar-parado";

/**
 * Card "Processo parado" da ficha (visão geral). Só aparece quando o processo está parado além do limite do
 * escritório (Escritório › Preferências) ou quando o aviso está silenciado. Processo encerrado não mostra nada.
 * Sem a migração 20261215000300_1 (coluna parado_silenciado_ate), mostra só a informação, sem o botão.
 */
export async function AvisoParado({ processo, ctx, hoje }: {
  processo: Record<string, unknown>;
  /** Sessão (requireOffice): escritório com settings e a pessoa logada, para conferir processo.silenciar_parado. */
  ctx: { supabase: unknown; office: { id: string; settings?: unknown }; user: { id: string } };
  hoje: string;
}) {
  const officeId = ctx.office.id;
  const cfg = processoParadoConfig(ctx.office.settings);
  const status = (processo.status as string | null) ?? null;
  const etapa = (processo.etapa as string | null) ?? null;
  if (!cfg.ativo || processoEncerrado({ status, etapa })) return null;
  const id = String(processo.id);

  // Datas da última publicação e do último andamento (só a data; nada do conteúdo). Leitura pelo servidor para
  // valer a mesma regra do aviso semanal, mesmo para quem não vê publicações.
  let ultimaPublicacao: string | null = null, ultimaMovimentacao: string | null = null;
  try {
    const admin = createAdminClient();
    const [pub, mov] = await Promise.all([
      admin.from("publications").select("data_disponibilizacao").eq("office_id", officeId).eq("process_id", id)
        .order("data_disponibilizacao", { ascending: false }).limit(1),
      admin.from("process_movements").select("data_hora").eq("office_id", officeId).eq("process_id", id)
        .order("data_hora", { ascending: false }).limit(1),
    ]);
    ultimaPublicacao = (pub.data?.[0] as { data_disponibilizacao?: string } | undefined)?.data_disponibilizacao ?? null;
    ultimaMovimentacao = (mov.data?.[0] as { data_hora?: string } | undefined)?.data_hora ?? null;
  } catch {
    return null;
  }

  const temColuna = "parado_silenciado_ate" in processo;
  const ate = (processo.parado_silenciado_ate as string | null | undefined) ?? null;
  const calado = silenciado(ate, hoje);
  const dias = diasParado({ ultimaPublicacao, ultimaMovimentacao, criadoEm: (processo.created_at as string | null) ?? null }, hoje);
  const parado = dias !== null && dias >= cfg.dias;
  if (!parado && !calado) return null;
  const podeSilenciar = await can(ctx, "processo.silenciar_parado");

  return (
    <section className="card p-5" aria-labelledby="parado-t">
      <h2 id="parado-t" className="text-overline text-ink-2">Processo parado</h2>
      <p className="mt-3 text-small text-ink">
        {dias === null
          ? "Sem movimentação nem publicação registradas."
          : <>Sem movimentação nem publicação há <span className="font-mono tabular-nums">{dias}</span> {dias === 1 ? "dia" : "dias"}.</>}
      </p>
      <p className="mt-1 text-caption text-muted">
        O escritório avisa o responsável toda segunda quando passa de {cfg.dias} dias. O DataJud pode atrasar alguns dias.
      </p>
      <SilenciarParado processId={id} silenciadoAte={calado ? ate : null} podeSilenciar={podeSilenciar && temColuna} />
      <Link href={linkParados(cfg.dias, false)} className="btn-link mt-2 inline-block text-sm">Ver todos os parados</Link>
    </section>
  );
}
