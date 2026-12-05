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
    const since = new Date(); since.setUTCDate(1); since.setUTCHours(3, 0, 0, 0); // 1º dia do mês, 0h de Brasília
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
        <p className="mt-1 text-sm text-ink-2">
          O texto da publicação é enviado ao provedor de IA (via OpenRouter), sem uso para treino. A data do prazo é sempre calculada pelas regras do CPC/CPP e do calendário do tribunal.
        </p>
        <AiSettingsForm value={ai} canEdit={canEdit} />
      </div>
      {canEdit && (
        <div className="card h-fit p-5 text-sm">
          <p className="eyebrow">Uso neste mês</p>
          <p className="mt-2 text-xl font-semibold tabular text-ink">{calls.toLocaleString("pt-BR")} análises</p>
          <p className="text-muted">{tokens.toLocaleString("pt-BR")} tokens · incluído no plano</p>
          {porFeature.size > 0 && (
            <ul className="mt-3 space-y-1 text-xs">
              {[...porFeature.entries()].map(([k, n]) => <li key={k} className="flex justify-between"><span>{FEATURE[k] ?? k}</span><span>{n}</span></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
