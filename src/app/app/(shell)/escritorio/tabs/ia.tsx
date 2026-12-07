import { createAdminClient } from "@/lib/supabase/server";
import { AiSettingsForm } from "../client";
import { readAiSettings } from "../lib";
import type { EscCtx } from "./types";

const FEATURE: Record<string, string> = { resumo_publicacao: "Resumos de publicação", resumo_processo: "Resumos de processo" };

export async function IaTab({ ctx }: { ctx: EscCtx }) {
  const { office, perms } = ctx;
  const canEdit = perms.has("ia.configurar");
  const ai = readAiSettings(office);
  let calls = 0, tokens = 0;
  const porFeature = new Map<string, number>();
  if (canEdit) {
    const ym = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7);
    const since = new Date(`${ym}-01T00:00:00-03:00`); // 1º dia do mês, 0h de Brasília
    const { data: usage } = await createAdminClient().from("ai_usage").select("feature, prompt_tokens, completion_tokens")
      .eq("office_id", office.id).gte("created_at", since.toISOString()).limit(5000);
    for (const u of usage ?? []) {
      calls++;
      tokens += (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
      porFeature.set(u.feature, (porFeature.get(u.feature) ?? 0) + 1);
    }
  }
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="card p-5">
        <h2 className="text-heading text-ink">Resumos e prazos com IA</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">A IA resume; a data quem calcula são as regras.</p>
        <p className="mt-2 text-sm text-ink-2">
          O texto da publicação é enviado ao provedor de IA (via OpenRouter), sem uso para treino. A data do prazo é sempre calculada pelas regras do CPC/CPP e do calendário do tribunal.
        </p>
        <AiSettingsForm value={ai} canEdit={canEdit} />
      </div>
      {canEdit && (
        <div className="card h-fit p-5 text-sm">
          <p className="eyebrow">Uso neste mês</p>
          <p className="mt-2 text-2xl font-semibold text-ink"><span className="font-mono tabular-nums tracking-[-0.01em]">{calls.toLocaleString("pt-BR")}</span> <span className="text-body font-normal text-ink-2">análises</span></p>
          <p className="text-muted"><span className="font-mono tabular-nums">{tokens.toLocaleString("pt-BR")}</span> tokens · incluído no plano</p>
          {porFeature.size > 0 && (
            <ul className="mt-3 divide-y divide-line border-t border-line text-small">
              {[...porFeature.entries()].map(([k, n]) => <li key={k} className="flex justify-between py-1.5"><span className="text-ink-2">{FEATURE[k] ?? k}</span><span className="font-mono tabular-nums text-ink">{n}</span></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
