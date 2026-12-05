"use client";
import { useState, useTransition } from "react";
import { saveTracking, saveAiSettings, saveDjenSettings } from "../actions";

function useSave() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  /** Erro de validação no navegador: mostra a mensagem sem chamar o servidor. */
  const fail = (t: string) => setMsg({ ok: false, t });
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) =>
    start(async () => {
      setMsg(null);
      try { const r = await fn(); setMsg(r.ok ? { ok: true, t: "Salvo." } : { ok: false, t: r.error }); }
      catch { setMsg({ ok: false, t: "Não foi possível salvar. Confira a conexão e tente de novo." }); }
    });
  const Footer = () => (
    <div className="flex items-center gap-3 border-t border-line pt-4"><button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</button>
      {msg && <span role="status" className={`text-small font-medium ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.t}</span>}</div>
  );
  return { run, fail, Footer };
}

type Tracking = { meta_pixel_id?: string; google_tag_id?: string; google_ads_conversion?: string; gsc_verification?: string };
export function TrackingForm({ initial }: { initial: Tracking }) {
  const [v, setV] = useState({ meta_pixel_id: initial.meta_pixel_id ?? "", google_tag_id: initial.google_tag_id ?? "", google_ads_conversion: initial.google_ads_conversion ?? "", gsc_verification: initial.gsc_verification ?? "" });
  const { run, Footer } = useSave();
  const f = (k: keyof typeof v, label: string, ph: string, hint: string) => (
    <label className="block text-ui text-ink">{label}<input className="input mono mt-1.5" value={v[k]} placeholder={ph} onChange={(e) => setV({ ...v, [k]: e.target.value })} /><span className="hint block">{hint}</span></label>
  );
  return (
    <form className="card space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); run(() => saveTracking(v)); }}>
      <h2 className="text-heading text-ink">Rastreamento de anúncios</h2>
      {f("meta_pixel_id", "Pixel do Facebook / Meta (ID)", "123456789012345", "Gerenciador de Eventos › Fontes de dados › ID do pixel.")}
      {f("google_tag_id", "Google Tag (GA4 ou Google Ads)", "G-XXXXXXXXXX", "Aceita G- (GA4), GT- (Google Tag) ou AW- (Google Ads).")}
      {f("google_ads_conversion", "Conversão do Google Ads (opcional)", "AW-123456789/AbCdEf", "Disparada quando o escritório é criado.")}
      {f("gsc_verification", "Verificação do Google Search Console", "código do meta google-site-verification", "Só o código, sem a tag.")}
      <Footer />
    </form>
  );
}

/**
 * Lê um campo numérico do formulário. Vazio, texto ou fora da faixa viram mensagem de erro
 * (antes, Number("") virava 0 e salvava "sem orçamento" ou desligava a IA do chat).
 */
function lerNumero(bruto: string, rotulo: string, min: number, max: number, inteiro = true): { ok: true; n: number } | { ok: false; error: string } {
  const t = bruto.trim().replace(",", ".");
  if (!t) return { ok: false, error: `${rotulo}: campo obrigatório.` };
  const n = Number(t);
  if (!Number.isFinite(n)) return { ok: false, error: `${rotulo}: informe um número.` };
  if (inteiro && !Number.isInteger(n)) return { ok: false, error: `${rotulo}: use um número inteiro.` };
  if (n < min || n > max) return { ok: false, error: `${rotulo}: informe um valor de ${min.toLocaleString("pt-BR")} a ${max.toLocaleString("pt-BR")}.` };
  return { ok: true, n };
}

type Ai = {
  model_summary?: string; model_chat?: string; monthly_budget_usd?: number | string | null; chat_ai_enabled?: boolean; chat_max_ai_calls_per_session?: number | string | null;
  chat_ai_calls_per_ip_day?: number | string | null; chat_ai_calls_per_day?: number | string | null; chat_daily_budget_usd?: number | string | null;
};
/** Valor inicial do campo: o salvo, se for número válido; senão o padrão (mesmos padrões de lib/ai-guard e api/chat). */
const ini = (v: unknown, padrao: number, maximo = Infinity) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return String(Number.isFinite(n) && n >= 0 ? Math.min(n, maximo) : padrao);
};
export function AiForm({ initial }: { initial: Ai }) {
  const [v, setV] = useState({
    model_summary: initial.model_summary ?? "anthropic/claude-haiku-5.5", model_chat: initial.model_chat ?? "anthropic/claude-haiku-5.5",
    monthly_budget_usd: ini(initial.monthly_budget_usd, 200), chat_ai_enabled: initial.chat_ai_enabled ?? true,
    chat_max_ai_calls_per_session: ini(initial.chat_max_ai_calls_per_session, 6, 50),
    chat_ai_calls_per_ip_day: ini(initial.chat_ai_calls_per_ip_day, 15, 200),
    chat_ai_calls_per_day: ini(initial.chat_ai_calls_per_day, 300, 1000),
    chat_daily_budget_usd: ini(initial.chat_daily_budget_usd, 2),
  });
  const { run, fail, Footer } = useSave();
  const orcamentoZero = v.monthly_budget_usd.trim() !== "" && Number(v.monthly_budget_usd.trim().replace(",", ".")) === 0;
  return (
    <form className="card space-y-4 p-5" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (!v.model_summary.trim() || !v.model_chat.trim()) return fail("Informe os dois modelos (provedor/modelo).");
      const b = lerNumero(v.monthly_budget_usd, "Orçamento mensal", 0, 100000, false);
      if (!b.ok) return fail(b.error);
      const m = lerNumero(v.chat_max_ai_calls_per_session, "Máximo de respostas com IA por conversa", 0, 50);
      if (!m.ok) return fail(m.error);
      const ip = lerNumero(v.chat_ai_calls_per_ip_day, "Respostas com IA por visitante (IP) por dia", 0, 200);
      if (!ip.ok) return fail(ip.error);
      const dia = lerNumero(v.chat_ai_calls_per_day, "Respostas com IA por dia (todos os visitantes)", 0, 1000);
      if (!dia.ok) return fail(dia.error);
      const gd = lerNumero(v.chat_daily_budget_usd, "Gasto diário do chat (US$)", 0, 100, false);
      if (!gd.ok) return fail(gd.error);
      run(() => saveAiSettings({
        model_summary: v.model_summary.trim(), model_chat: v.model_chat.trim(), monthly_budget_usd: b.n, chat_ai_enabled: v.chat_ai_enabled,
        chat_max_ai_calls_per_session: m.n, chat_ai_calls_per_ip_day: ip.n, chat_ai_calls_per_day: dia.n, chat_daily_budget_usd: gd.n,
      }));
    }}>
      <h2 className="text-heading text-ink">OpenRouter</h2>
      <label className="block text-ui text-ink">Modelo dos resumos e prazos<input required maxLength={120} className="input mono mt-1.5" value={v.model_summary} onChange={(e) => setV({ ...v, model_summary: e.target.value })} /><span className="hint block">ID do modelo no OpenRouter (provedor/modelo). Teste antes de trocar: o prompt pede JSON.</span></label>
      <label className="block text-ui text-ink">Modelo do chat do site<input required maxLength={120} className="input mono mt-1.5" value={v.model_chat} onChange={(e) => setV({ ...v, model_chat: e.target.value })} /></label>
      <label className="block text-ui text-ink">Orçamento mensal (US$)<input type="number" inputMode="decimal" required min={0} max={100000} step="any" className="input mt-1.5 w-40" value={v.monthly_budget_usd} onChange={(e) => setV({ ...v, monthly_budget_usd: e.target.value })} /><span className="hint block">De US$ 0 a US$ 100.000. Orçamento 0 pausa a IA. Ao atingir o valor, a IA pausa até o mês seguinte (publicações continuam chegando, sem resumo). O chat do site para em 80% do orçamento, para reservar o restante aos escritórios.</span></label>
      {orcamentoZero && <p role="status" className="rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">Orçamento 0 pausa a IA: sem resumos, sem leitura de prazos e sem IA no chat até você aumentar o valor.</p>}
      <label className="flex items-center gap-2 text-ui text-ink"><input type="checkbox" checked={v.chat_ai_enabled} onChange={(e) => setV({ ...v, chat_ai_enabled: e.target.checked })} />Usar IA no chat quando nenhuma resposta pronta combinar</label>
      <label className="block text-ui text-ink">Máximo de respostas com IA por conversa<input type="number" inputMode="numeric" required min={0} max={50} step={1} className="input mt-1.5 w-28" value={v.chat_max_ai_calls_per_session} onChange={(e) => setV({ ...v, chat_max_ai_calls_per_session: e.target.value })} /><span className="hint block">De 0 a 50. Com 0, o chat só usa as respostas prontas.</span></label>
      <fieldset className="space-y-4 rounded-lg border border-line p-4">
        <legend className="px-1 text-ui font-semibold text-ink">Cota diária do chat do site</legend>
        <p className="text-small text-muted">Separada do orçamento dos escritórios. Com 0 em qualquer campo, a IA do chat fica desligada e ele usa só as respostas prontas.</p>
        <label className="block text-ui text-ink">Respostas com IA por visitante (IP) por dia<input type="number" inputMode="numeric" required min={0} max={200} step={1} className="input mt-1.5 w-28" value={v.chat_ai_calls_per_ip_day} onChange={(e) => setV({ ...v, chat_ai_calls_per_ip_day: e.target.value })} /><span className="hint block">De 0 a 200. Padrão: 15.</span></label>
        <label className="block text-ui text-ink">Respostas com IA por dia (todos os visitantes)<input type="number" inputMode="numeric" required min={0} max={1000} step={1} className="input mt-1.5 w-28" value={v.chat_ai_calls_per_day} onChange={(e) => setV({ ...v, chat_ai_calls_per_day: e.target.value })} /><span className="hint block">De 0 a 1.000. Padrão: 300.</span></label>
        <label className="block text-ui text-ink">Gasto diário do chat (US$)<input type="number" inputMode="decimal" required min={0} max={100} step="any" className="input mt-1.5 w-28" value={v.chat_daily_budget_usd} onChange={(e) => setV({ ...v, chat_daily_budget_usd: e.target.value })} /><span className="hint block">De US$ 0 a US$ 100. Padrão: US$ 2.</span></label>
      </fieldset>
      <Footer />
    </form>
  );
}

type Djen = { enabled?: boolean; backfill_days?: number; max_pages_per_oab?: number };
export function DjenForm({ initial }: { initial: Djen }) {
  const [v, setV] = useState({ enabled: initial.enabled ?? true, backfill_days: String(initial.backfill_days ?? 30), max_pages_per_oab: String(initial.max_pages_per_oab ?? 10) });
  const { run, fail, Footer } = useSave();
  return (
    <form className="card space-y-4 p-5" noValidate onSubmit={(e) => {
      e.preventDefault();
      const d = lerNumero(v.backfill_days, "Dias da primeira captura", 1, 90);
      if (!d.ok) return fail(d.error);
      const p = lerNumero(v.max_pages_per_oab, "Máximo de páginas por OAB", 1, 50);
      if (!p.ok) return fail(p.error);
      run(() => saveDjenSettings({ enabled: v.enabled, backfill_days: d.n, max_pages_per_oab: p.n }));
    }}>
      <h2 className="text-heading text-ink">Captura</h2>
      <label className="flex items-center gap-2 text-ui text-ink"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />Captura ligada (desligue só em manutenção)</label>
      <label className="block text-ui text-ink">Dias buscados na primeira captura de uma OAB<input type="number" inputMode="numeric" required min={1} max={90} step={1} className="input mt-1.5 w-28" value={v.backfill_days} onChange={(e) => setV({ ...v, backfill_days: e.target.value })} /><span className="hint block">De 1 a 90.</span></label>
      <label className="block text-ui text-ink">Máximo de páginas por OAB em cada busca (100 itens/página)<input type="number" inputMode="numeric" required min={1} max={50} step={1} className="input mt-1.5 w-28" value={v.max_pages_per_oab} onChange={(e) => setV({ ...v, max_pages_per_oab: e.target.value })} /><span className="hint block">De 1 a 50.</span></label>
      <p className="text-small text-muted">Horários (definidos no vercel.json): dias úteis de hora em hora das 6h às 20h; sábado e domingo às 9h (horário de Brasília).</p>
      <Footer />
    </form>
  );
}
