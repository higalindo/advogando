import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { H1, Table, Stat, dt } from "../ui";

export const metadata = { title: "Leads e chat" };

export default async function Leads() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const [{ data: leads }, { data: chats }, { data: faq }] = await Promise.all([
    sb.from("signup_leads").select("id, name, email, phone, role_type, plan, oab_uf, oab_number, oab_verified, step, consumed_at, utm, created_at").order("created_at", { ascending: false }).limit(200),
    sb.from("chat_sessions").select("id, messages, ai_calls, converted, utm, created_at, updated_at").order("updated_at", { ascending: false }).limit(50),
    sb.from("chat_faq").select("question, hits").order("hits", { ascending: false }).limit(10),
  ]);
  const total = leads?.length ?? 0;
  const step2 = (leads ?? []).filter((l) => l.step >= 2).length;
  const done = (leads ?? []).filter((l) => l.consumed_at).length;

  return (
    <>
      <H1>Leads e chat do site</H1>
      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        <Stat label="Leads (últimos 200)" value={total} />
        <Stat label="Chegaram ao passo 2" value={step2} sub={total ? `${Math.round((step2 / total) * 100)}%` : ""} />
        <Stat label="Criaram escritório" value={done} sub={total ? `${Math.round((done / total) * 100)}%` : ""} />
        <Stat label="Conversas no chat" value={chats?.length ?? 0} sub={`${(chats ?? []).reduce((s, c) => s + c.ai_calls, 0)} respostas com IA`} />
      </div>
      <h2 className="mb-2 font-bold">Cadastros iniciados</h2>
      <Table head={["Quando", "Nome", "Contato", "Perfil", "Plano", "OAB", "Etapa", "Origem"]}>
        {(leads ?? []).map((l) => {
          const utm = (l.utm ?? {}) as Record<string, string>;
          return (
            <tr key={l.id}>
              <td className="p-3 text-xs">{dt(l.created_at)}</td><td className="p-3">{l.name}</td>
              <td className="p-3 text-xs">{l.email}<span className="block">{l.phone}</span></td>
              <td className="p-3 text-xs">{l.role_type}</td><td className="p-3">{l.plan ?? "—"}</td>
              <td className="mono p-3 text-xs">{l.oab_uf ? `${l.oab_uf} ${l.oab_number}` : "—"}{l.oab_verified && " ✓"}</td>
              <td className="p-3 text-xs">{l.consumed_at ? "escritório criado" : `passo ${l.step}`}</td>
              <td className="p-3 text-xs">{[utm.utm_source, utm.utm_medium, utm.utm_campaign].filter(Boolean).join(" / ") || "direto"}</td>
            </tr>
          );
        })}
      </Table>
      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_320px]">
        <section>
          <h2 className="mb-2 font-bold">Conversas recentes</h2>
          <ul className="space-y-2">
            {!(chats ?? []).length && <li className="card p-4 text-sm text-muted">Nenhuma conversa no chat do site ainda.</li>}
            {(chats ?? []).map((c) => {
              const msgs = (c.messages ?? []) as { role: string; content: string }[];
              return (
                <li key={c.id} className="card p-3 text-sm">
                  <details>
                    <summary className="cursor-pointer"><span className="text-xs text-muted">{dt(c.updated_at)} · {msgs.length} mensagens · {c.ai_calls} IA{c.converted ? " · converteu" : ""}</span><span className="block truncate">{msgs.find((m) => m.role === "user")?.content ?? "—"}</span></summary>
                    <ul className="mt-2 space-y-1">{msgs.map((m, i) => <li key={i} className={m.role === "user" ? "font-semibold" : "text-ink-2"}>{m.role === "user" ? "Visitante: " : "Bot: "}{m.content}</li>)}</ul>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
        <section>
          <h2 className="mb-2 font-bold">Perguntas mais respondidas (sem IA)</h2>
          <ul className="card divide-y divide-line text-sm">{!(faq ?? []).length && <li className="p-3 text-muted">Nenhuma resposta pronta cadastrada. Crie em Configurações › Respostas do chat.</li>}{(faq ?? []).map((f) => <li key={f.question} className="flex justify-between gap-2 p-3"><span>{f.question}</span><span className="text-muted">{f.hits}</span></li>)}</ul>
        </section>
      </div>
    </>
  );
}
