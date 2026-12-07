import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { proximaConsultaDatajud, statusPeloRegistro, type StatusDatajud } from "@/lib/datajud-regras";

/**
 * Guarda a situação da última consulta ao DataJud por processo (processes.datajud_status e datajud_proxima_em).
 * Roda logo depois de cada rodada de andamentos (src/app/api/cron/andamentos): lê o que a rodada gravou
 * (datajud_checked_at, datajud_erro, ultimo_andamento_at) dos processos consultados a partir de `desde` e
 * grava o status em lote, um update por status. Sem a migração 20261215000600_1, não faz nada. Nunca lança.
 */
export async function registrarSituacaoDatajud(desde: string, opts?: { limite?: number }) {
  try {
    const sb = createAdminClient();
    const limite = Math.max(1, Math.min(opts?.limite ?? 10_000, 20_000));
    const porStatus = new Map<StatusDatajud, string[]>();
    let lidos = 0;
    for (let from = 0; from < limite; from += 1000) {
      const { data, error } = await sb.from("processes")
        .select("id, datajud_checked_at, datajud_erro, ultimo_andamento_at")
        .gte("datajud_checked_at", desde).order("id").range(from, Math.min(from + 999, limite - 1));
      if (error) return { gravados: 0, error: error.message.slice(0, 200) };
      for (const p of (data ?? []) as { id: string; datajud_checked_at: string | null; datajud_erro: string | null; ultimo_andamento_at: string | null }[]) {
        const s = statusPeloRegistro({ checadoEm: p.datajud_checked_at, erro: p.datajud_erro, ultimoAndamentoEm: p.ultimo_andamento_at });
        if (s) porStatus.set(s, [...(porStatus.get(s) ?? []), p.id]);
      }
      lidos += data?.length ?? 0;
      if (!data || data.length < 1000) break;
    }
    // A rodada inteira foi agora: a próxima tentativa é a mesma para todos (cron diário)
    const proxima = proximaConsultaDatajud(new Date().toISOString());
    let gravados = 0;
    for (const [status, ids] of porStatus) {
      for (let i = 0; i < ids.length; i += 200) {
        const parte = ids.slice(i, i + 200);
        const { error } = await sb.from("processes").update({ datajud_status: status, datajud_proxima_em: status === "sem_indice" ? null : proxima }).in("id", parte);
        if (error) {
          // Coluna nova ausente: migração pendente, segue sem gravar (a tela deduz do datajud_erro)
          if (/datajud_status|datajud_proxima_em|column|schema cache/i.test(error.message)) return { gravados, migracaoPendente: true };
          return { gravados, error: error.message.slice(0, 200) };
        }
        gravados += parte.length;
      }
    }
    return { gravados, lidos };
  } catch (e) {
    console.error("datajud: situação", (e as Error)?.message);
    return { gravados: 0, error: "falha" };
  }
}
