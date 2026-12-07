import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { H1, Table, Stat, usd, LoadError } from "../ui";
import { fetchAll } from "../fetch-all";
import { resolverOrcamento } from "@/lib/ai-guard";

export const metadata = { title: "Consumo de IA" };

export default async function AdminIa({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const now = new Date();
  const atual = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  // Mês válido: AAAA-MM com mês de 01 a 12 e ano entre 2020 e o ano que vem. Fora disso, volta ao mês atual com aviso.
  const mOk = (v: string) => { const r = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(v); return !!r && Number(r[1]) >= 2020 && Number(r[1]) <= now.getUTCFullYear() + 1; };
  const mesInvalido = typeof sp.m === "string" && sp.m !== "" && !mOk(sp.m);
  const month = typeof sp.m === "string" && mOk(sp.m) ? sp.m : atual;
  const [y, mo] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, mo - 1, 1)).toISOString(), to = new Date(Date.UTC(y, mo, 1)).toISOString();
  const sb = createAdminClient();
  const [{ rows, incompleto }, { data: settings, error: settingsErr }] = await Promise.all([
    fetchAll((a, b) => sb.from("ai_usage").select("office_id, feature, model, prompt_tokens, completion_tokens, cost_usd").gte("created_at", from).lt("created_at", to).order("id").range(a, b)),
    sb.from("site_settings").select("value").eq("key", "ai").maybeSingle(),
  ]);
  // Nomes só dos escritórios que aparecem no mês (sem o teto de 1.000 linhas de uma leitura de offices inteira).
  const officeIds = [...new Set(rows.map((r) => r.office_id).filter((v): v is string => !!v))];
  const nomes = new Map<string, string>();
  let nomesErr = false;
  for (let i = 0; i < officeIds.length; i += 200) {
    const { data, error } = await sb.from("offices").select("id, name").in("id", officeIds.slice(i, i + 200));
    if (error) nomesErr = true;
    for (const o of data ?? []) nomes.set(o.id, o.name);
  }
  // Mesma regra do openrouter.ts: ausente/inválido = padrão; 0 = IA pausada.
  const budget = resolverOrcamento((settings?.value as { monthly_budget_usd?: unknown } | null)?.monthly_budget_usd);
  const total = rows.reduce((s, r) => s + Number(r.cost_usd), 0);
  const group = (key: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, { calls: number; tokens: number; cost: number }>();
    for (const r of rows) { const k = key(r); const g = m.get(k) ?? { calls: 0, tokens: 0, cost: 0 }; g.calls++; g.tokens += r.prompt_tokens + r.completion_tokens; g.cost += Number(r.cost_usd); m.set(k, g); }
    return [...m.entries()].sort((a, b) => b[1].cost - a[1].cost);
  };
  const name = (id: string) => nomes.get(id) ?? (id === "—" ? "Site (chat da landing)" : id);

  return (
    <>
      <div className="flex flex-wrap items-end gap-3"><H1 desc="Chamadas ao OpenRouter no mês escolhido, por recurso, modelo e escritório.">Consumo de IA</H1>
        <form className="mb-6 ml-auto flex gap-2"><input type="month" name="m" min="2020-01" max={`${now.getUTCFullYear() + 1}-12`} defaultValue={month} className="input w-auto min-w-[13.5rem]" aria-label="Mês" /><button className="btn-ghost">Ver</button></form>
      </div>
      <LoadError show={incompleto || settingsErr || nomesErr} />
      {mesInvalido && <p role="alert" className="mb-4 rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">Mês inválido. Mostrando o mês atual.</p>}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Custo no mês" value={usd(total)} sub={budget > 0 ? `${Math.round((total / budget) * 100)}% do orçamento de ${usd(budget)}` : "orçamento 0: IA pausada"} />
        <Stat label="Chamadas" value={rows.length.toLocaleString("pt-BR")} />
        <Stat label="Custo médio por chamada" value={rows.length ? usd(total / rows.length) : "—"} />
      </div>
      {budget > 0 && (
        <div className="mb-8">
          <div className="mb-1.5 flex justify-between text-caption text-muted"><span>Uso do orçamento mensal</span><span className="tabular">{usd(total)} de {usd(budget)}</span></div>
          <div role="progressbar" aria-label="Uso do orçamento mensal de IA" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((total / budget) * 100))} className="h-2 rounded-full bg-sunken ring-1 ring-line ring-inset"><div className={`h-2 rounded-full ${total > budget * 0.9 ? "bg-danger" : "bg-brand"}`} style={{ width: `${Math.min(100, (total / budget) * 100)}%` }} /></div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="min-w-0"><h2 className="mb-3 text-overline text-ink-2">Por recurso</h2>
          <Table head={["Recurso", "Chamadas", "Tokens", "Custo"]}>{group((r) => r.feature).map(([k, g]) => <tr key={k}><td className="p-3">{k}</td><td className="p-3 text-data">{g.calls}</td><td className="p-3 text-data">{g.tokens.toLocaleString("pt-BR")}</td><td className="p-3 text-data">{usd(g.cost)}</td></tr>)}</Table>
        </section>
        <section className="min-w-0"><h2 className="mb-3 text-overline text-ink-2">Por modelo</h2>
          <Table head={["Modelo", "Chamadas", "Tokens", "Custo"]}>{group((r) => r.model).map(([k, g]) => <tr key={k}><td className="p-3 text-data">{k}</td><td className="p-3 text-data">{g.calls}</td><td className="p-3 text-data">{g.tokens.toLocaleString("pt-BR")}</td><td className="p-3 text-data">{usd(g.cost)}</td></tr>)}</Table>
        </section>
      </div>
      <h2 className="mb-3 mt-10 text-overline text-ink-2">Por escritório</h2>
      <Table head={["Escritório", "Chamadas", "Tokens", "Custo"]}>{group((r) => r.office_id ?? "—").map(([k, g]) => <tr key={k}><td className="p-3">{name(k)}</td><td className="p-3 text-data">{g.calls}</td><td className="p-3 text-data">{g.tokens.toLocaleString("pt-BR")}</td><td className="p-3 text-data">{usd(g.cost)}</td></tr>)}</Table>
    </>
  );
}
