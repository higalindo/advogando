import { numeroOab } from "@/lib/oab-formato";
import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { planName } from "@/lib/plans";
import { H1, Table, Stat, dt, LoadError } from "../ui";
import { PERGUNTAS } from "@/lib/chat-base/perguntas";

type MsgChat = { role: string; content: string; item?: string | null; semResposta?: boolean };

export const metadata = { title: "Leads e chat" };

export default async function Leads() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const [{ data: leads, error: leadsErr }, { data: chats, error: chatsErr }] = await Promise.all([
    sb.from("signup_leads").select("id, name, email, phone, role_type, plan, oab_uf, oab_number, oab_verified, step, consumed_at, utm, created_at").order("created_at", { ascending: false }).limit(200),
    sb.from("chat_sessions").select("id, messages, converted, utm, created_at, updated_at").order("updated_at", { ascending: false }).limit(50),
  ]);
  // O chat não usa IA: cada resposta guarda a pergunta do banco usada (item) ou semResposta.
  const nomes = new Map(PERGUNTAS.map((p) => [p.id, p.pergunta]));
  const usos = new Map<string, number>();
  const semResposta: string[] = [];
  for (const c of chats ?? []) {
    const msgs = (c.messages ?? []) as MsgChat[];
    msgs.forEach((m, i) => {
      if (m.role !== "assistant") return;
      if (m.item && nomes.has(m.item)) usos.set(m.item, (usos.get(m.item) ?? 0) + 1);
      if (m.semResposta && msgs[i - 1]?.role === "user") semResposta.push(msgs[i - 1].content);
    });
  }
  const maisUsadas = [...usos].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const total = leads?.length ?? 0;
  const verificadas = (leads ?? []).filter((l) => l.oab_verified).length;
  const campanha = (leads ?? []).filter((l) => (l.utm as Record<string, string> | null)?.utm_source).length;

  return (
    <>
      <H1 desc="Cadastros concluídos no primeiro acesso (antes de 13/12/2026, também quem parou no meio do cadastro antigo) e as conversas do chat da página inicial.">Leads e chat do site</H1>
      <LoadError show={leadsErr || chatsErr} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Cadastros concluídos (últimos 200)" value={total} />
        <Stat label="Com OAB verificada" value={verificadas} sub={total ? `${Math.round((verificadas / total) * 100)}%` : ""} />
        <Stat label="Vieram de campanha (UTM)" value={campanha} sub={total ? `${Math.round((campanha / total) * 100)}%` : ""} />
        <Stat label="Conversas no chat (últimas 50)" value={chats?.length ?? 0} sub={`${semResposta.length} perguntas sem resposta pronta nelas`} />
      </div>
      <h2 className="mb-3 text-overline text-ink-2">Cadastros concluídos</h2>
      <Table head={["Quando", "Nome", "Contato", "Perfil", "Plano", "OAB", "Etapa", "Origem"]}>
        {(leads ?? []).map((l) => {
          const utm = (l.utm ?? {}) as Record<string, string>;
          return (
            <tr key={l.id}>
              <td className="whitespace-nowrap p-3 text-data text-ink-2">{dt(l.created_at)}</td><td className="p-3">{l.name}</td>
              <td className="p-3 text-small">{l.email}<span className="block text-caption tabular text-muted">{l.phone}</span></td>
              <td className="p-3 text-caption">{l.role_type}</td><td className="p-3">{l.plan ? planName(l.plan) : "—"}</td>
              <td className="whitespace-nowrap p-3 text-data">{l.oab_uf ? `${l.oab_uf} ${numeroOab(l.oab_number)}` : "—"}{l.oab_verified && <span className="badge ml-1.5 border-brand/30 bg-brand-50 font-sans text-brand-700">verificada</span>}</td>
              <td className="whitespace-nowrap p-3 text-small">{l.consumed_at ? <span className="badge border-brand/30 bg-brand-50 text-brand-700">escritório criado</span> : `passo ${l.step}`}</td>
              <td className="p-3 text-caption">{[utm.utm_source, utm.utm_medium, utm.utm_campaign].filter(Boolean).join(" / ") || "direto"}</td>
            </tr>
          );
        })}
      </Table>
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0">
          <h2 className="mb-3 text-overline text-ink-2">Conversas recentes</h2>
          <ul className="space-y-2">
            {!(chats ?? []).length && <li className="card p-6 text-center text-small text-muted">Nenhuma conversa no chat do site ainda.</li>}
            {(chats ?? []).map((c) => {
              const msgs = (c.messages ?? []) as MsgChat[];
              return (
                <li key={c.id} className="card p-4 text-small">
                  <details>
                    <summary className="cursor-pointer"><span className="text-caption text-muted">{dt(c.updated_at)} · {msgs.length} mensagens{c.converted ? " · converteu" : ""}</span><span className="mt-0.5 block truncate text-ink">{msgs.find((m) => m.role === "user")?.content ?? "—"}</span></summary>
                    <ul className="mt-3 space-y-1.5 border-t border-line pt-3">{msgs.map((m, i) => <li key={i} className={m.role === "user" ? "font-medium text-ink" : "text-ink-2"}>{m.role === "user" ? "Visitante: " : "Bot: "}{m.content}</li>)}</ul>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="min-w-0">
          <h2 className="mb-3 text-overline text-ink-2">Perguntas mais respondidas</h2>
          <ul className="card divide-y divide-line text-small">{!maisUsadas.length && <li className="p-3 text-muted">Nenhuma resposta do banco nas conversas recentes.</li>}{maisUsadas.map(([id, n]) => <li key={id} className="flex justify-between gap-2 p-3"><span>{nomes.get(id)}</span><span className="text-data text-muted">{n}</span></li>)}</ul>
          <h2 className="mb-3 mt-6 text-overline text-ink-2">Sem resposta pronta</h2>
          <p className="mb-2 text-caption text-muted">Perguntas das conversas recentes que o chat não soube responder. Boas candidatas para entrar no banco (src/lib/chat-base/perguntas.ts).</p>
          <ul className="card divide-y divide-line text-small">{!semResposta.length && <li className="p-3 text-muted">Nenhuma nas conversas recentes.</li>}{semResposta.slice(0, 20).map((q, k) => <li key={k} className="break-words p-3">{q}</li>)}</ul>
        </section>
      </div>
    </>
  );
}
