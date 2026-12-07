import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { orcamentoPermite, resolverOrcamento } from "@/lib/ai-guard";

/** Modelo padrão e reserva: se o modelo configurado sair do OpenRouter, a fila não para. */
export const AI_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
const AI_FALLBACK_MODELS = ["anthropic/claude-haiku-5.5", "openai/gpt-5-mini", "deepseek/deepseek-v4-flash"];

type Msg = { role: "system" | "user" | "assistant"; content: string };

export type AiCallOptions = {
  feature: string;
  messages: Msg[];
  model?: string;
  officeId?: string | null;
  userId?: string | null;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
};

async function getAiSettings() {
  const sb = createAdminClient();
  const { data, error } = await sb.from("site_settings").select("value").eq("key", "ai").maybeSingle();
  // Falha ao ler a configuração não pode virar "orçamento padrão" por cima do teto que o admin salvou (fail-closed).
  // Linha ausente (data null sem erro) segue a regra do resolverOrcamento: padrão.
  if (error) throw new Error("Orçamento de IA indisponível (falha ao ler a configuração)");
  return (data?.value ?? {}) as {
    model_summary?: string; model_chat?: string; monthly_budget_usd?: number | string | null;
    chat_ai_enabled?: boolean; chat_max_ai_calls_per_session?: number;
  };
}

/** Soma gasto do mês para respeitar o orçamento definido no admin. Falha ao somar = não gasta (fail-closed). */
async function monthSpend() {
  const sb = createAdminClient();
  const { data, error } = await sb.rpc("ai_month_spend");
  const n = Number(data ?? 0);
  if (error || !Number.isFinite(n)) throw new Error("Orçamento de IA indisponível (falha ao somar o gasto do mês)");
  return n;
}

export async function aiChat(opts: AiCallOptions) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY ausente");
  const settings = await getAiSettings();
  // Orçamento ausente/inválido usa o padrão; 0 pausa a IA; nunca vira "ilimitado" (ver resolverOrcamento).
  // O chat do site (chat_landing) para antes, deixando uma reserva para os escritórios.
  const budget = resolverOrcamento(settings.monthly_budget_usd);
  if (!orcamentoPermite(opts.feature, budget > 0 ? await monthSpend() : 0, budget)) {
    throw new Error(opts.feature === "chat_landing" ? "Orçamento de IA do chat atingido" : "Orçamento mensal de IA atingido");
  }
  const model = opts.model
    ?? (opts.feature === "chat_landing" ? settings.model_chat : settings.model_summary)
    ?? process.env.OPENROUTER_DEFAULT_MODEL
    ?? AI_DEFAULT_MODEL;

  const call = (m: string) => fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.NEXT_PUBLIC_SITE_URL ?? "https://advogando.io",
      "X-Title": "Advogando",
    },
    body: JSON.stringify({
      model: m,
      messages: opts.messages,
      max_tokens: opts.maxTokens ?? 900,
      temperature: opts.temperature ?? 0.2,
      usage: { include: true },
      // Só provedores que não guardam nem treinam com o conteúdo (o que a política de privacidade promete).
      provider: { data_collection: "deny" },
      // Sem "raciocínio" antes da resposta: no Claude Haiku ele consumia todo o max_tokens e a resposta vinha vazia
      // ("Resposta da IA incompleta"). Nos modelos da OpenAI que exigem raciocínio, usa o mínimo.
      reasoning: /^openai\/(gpt-5|o\d)/.test(m) ? { effort: "minimal" } : { enabled: false },
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(60_000),
  });
  let res = await call(model);
  // Modelo retirado ou inexistente (404/400): tenta os reservas, em ordem
  if (res.status === 404 || res.status === 400) {
    const detail = await res.clone().text();
    if (/no longer available|not a valid model|no endpoints|not found/i.test(detail)) {
      for (const fb of AI_FALLBACK_MODELS.filter((x) => x !== model)) {
        console.warn(`[openrouter] modelo ${model} indisponível; usando ${fb}`);
        res = await call(fb);
        if (res.ok) break;
      }
    }
  }
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const content: string = json.choices?.[0]?.message?.content ?? "";
  /** "length" = a resposta foi cortada pelo limite de tokens (não use como se estivesse completa). */
  const finishReason: string | null = json.choices?.[0]?.finish_reason ?? null;
  const usage = json.usage ?? {};

  await createAdminClient().from("ai_usage").insert({
    office_id: opts.officeId ?? null,
    user_id: opts.userId ?? null,
    feature: opts.feature,
    model: json.model ?? model,
    prompt_tokens: usage.prompt_tokens ?? 0,
    completion_tokens: usage.completion_tokens ?? 0,
    cost_usd: usage.cost ?? 0,
  });

  return { content, model: json.model ?? model, usage, finishReason };
}

export function parseJsonLoose<T>(s: string): T | null {
  try { return JSON.parse(s) as T; } catch { /* tenta extrair bloco */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as T; } catch { return null; }
}
