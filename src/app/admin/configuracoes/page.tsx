import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { ActionButton, ActionForm } from "@/components/app/action";
import { Tabs } from "@/components/app/bits";
import { saveHoliday, deleteHoliday } from "../actions";
import { H1 } from "../ui";
import { hojeBR } from "@/lib/sync";
import { TrackingForm, AiForm, DjenForm } from "./forms";
import { PERGUNTAS } from "@/lib/chat-base/perguntas";
import { sugestoesIniciais, textoDe } from "@/lib/chat-base/motor";
import { CATEGORIA_ROTULO, type ChatCategoria } from "@/lib/chat-base/tipos";

export const metadata = { title: "Configurações" };

const ABAS: [string, string][] = [["marketing", "Pixel e Google Tag"], ["ia", "IA"], ["chat", "Respostas do chat"], ["feriados", "Feriados"], ["djen", "Captura DJEN"]];

export default async function Configuracoes({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  await requirePlatformAdmin();
  // Aba desconhecida (link antigo, ?tab=xyz ou ?tab=a&tab=b) cai na primeira, em vez de página em branco.
  const tabRaw = (await searchParams).tab;
  const tab = typeof tabRaw === "string" && ABAS.some(([k]) => k === tabRaw) ? tabRaw : "marketing";
  const sb = createAdminClient();
  const { data: settings } = await sb.from("site_settings").select("key, value");
  const get = <T,>(k: string) => (settings?.find((s) => s.key === k)?.value ?? {}) as T;

  return (
    <>
      <H1 desc="Valem para todo o site e todos os escritórios. Cada aba salva separadamente.">Configurações</H1>
      <Tabs base="/admin/configuracoes" current={tab} tabs={ABAS} />

      {tab === "marketing" && (
        <div className="max-w-2xl space-y-4">
          <TrackingForm initial={get("tracking")} />
          <div className="card p-5 text-small text-ink-2">
            <h2 className="text-heading text-ink">Como funciona</h2>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>Os códigos só carregam depois que o visitante aceita os cookies (LGPD + Consent Mode v2 do Google).</li>
              <li>Eventos enviados: <code>Lead</code> (passo 1 do cadastro), <code>CompleteRegistration</code> (escritório criado), <code>InitiateCheckout</code> e <code>Purchase</code> (assinatura), <code>Contact</code> (chat).</li>
              <li>O painel admin nunca carrega pixel. No app, os pixels servem só para registrar cadastro concluído e assinatura.</li>
              <li>Search Console: cole só o código do meta “google-site-verification”.</li>
            </ul>
          </div>
        </div>
      )}

      {tab === "ia" && <div className="max-w-2xl"><AiForm initial={get("ai")} /></div>}
      {tab === "djen" && <div className="max-w-2xl"><DjenForm initial={get("djen")} /></div>}

      {tab === "chat" && <ChatFaq />}
      {tab === "feriados" && <Feriados />}
    </>
  );

  function ChatFaq() {
    // O chat do site responde só com o banco em src/lib/chat-base/perguntas.ts (sem IA). Esta aba só mostra o banco.
    const destaques = new Set(sugestoesIniciais(5).map((s) => s.id));
    const porCategoria = new Map<ChatCategoria, typeof PERGUNTAS>();
    for (const p of PERGUNTAS) porCategoria.set(p.categoria, [...(porCategoria.get(p.categoria) ?? []), p]);
    return (
      <div className="max-w-3xl space-y-4">
        <p className="text-body text-ink-2">O chat do site não usa IA: identifica a pergunta do visitante (inclusive com erros de digitação e sinônimos) neste banco de {PERGUNTAS.length} perguntas e sempre termina convidando para o teste grátis. Quando não encontra uma resposta segura, diz que ainda não tem a resposta pronta e indica o e-mail de contato. As perguntas sem resposta aparecem em Leads e chat.</p>
        <p className="rounded-lg border border-line bg-sunken p-3 text-small text-ink-2">O banco fica no código (src/lib/chat-base/perguntas.ts) e os preços vêm dos planos (src/lib/plans.ts), então mudam junto com eles. As marcadas como “sugestão inicial” aparecem quando o chat abre.</p>
        {[...porCategoria].map(([cat, itens]) => (
          <details key={cat} className="card p-5">
            <summary className="flex cursor-pointer items-center gap-3"><span className="text-ui font-semibold text-ink">{CATEGORIA_ROTULO[cat] ?? cat}</span><span className="ml-auto text-caption text-muted"><span className="tabular">{itens.length}</span> perguntas</span></summary>
            <ul className="mt-3 space-y-3">
              {itens.map((p) => (
                <li key={p.id} className="border-t border-line pt-3 text-small">
                  <p className="font-medium text-ink">{p.pergunta}{destaques.has(p.id) && <span className="badge ml-2 border-brand/30 bg-brand-50 text-brand-700">sugestão inicial</span>}</p>
                  <p className="mt-1 whitespace-pre-wrap text-ink-2">{textoDe(p) || "(erro ao montar esta resposta: o chat mostra \"sem resposta\" no lugar dela)"}</p>
                  {p.variacoes.length > 0 && <p className="mt-1 text-caption text-muted">Também entende: {p.variacoes.slice(0, 6).join(" · ")}{p.variacoes.length > 6 ? " …" : ""}</p>}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    );
  }

  async function Feriados() {
    const today = hojeBR();
    // Passados: últimos 12 meses (prazos ainda em curso podem depender deles; dá para corrigir ou excluir).
    const [y, m, d] = today.split("-");
    const umAnoAtras = `${Number(y) - 1}-${m}-${d === "29" && m === "02" ? "28" : d}`;
    const [fut, pas] = await Promise.all([
      sb.from("holidays").select("*").gte("day", today).order("day").limit(300),
      sb.from("holidays").select("*").lt("day", today).gte("day", umAnoAtras).order("day", { ascending: false }).limit(300),
    ]);
    const erro = fut.error || pas.error;
    type Hol = { day: string; scope: string; name: string; kind: string };
    const KIND: Record<string, string> = { feriado: "Feriado", suspensao: "Suspensão de prazos", ponto_facultativo: "Ponto facultativo" };
    const Tabela = ({ rows, vazio, titulo }: { rows: Hol[]; vazio: string; titulo: string }) => (
      <section aria-label={titulo}>
        <h2 className="mb-3 text-overline text-ink-2">{titulo}</h2>
        <div className="card relative overflow-x-auto">
          <table className="data-table">
            <thead><tr><th scope="col">Data</th><th scope="col">Abrangência</th><th scope="col">Nome</th><th scope="col">Tipo</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-small text-muted">{vazio}</td></tr>}
              {rows.map((h) => {
                const dataBR = h.day.split("-").reverse().join("/");
                return (
                  <tr key={h.day + h.scope}>
                    <td className="text-data">{dataBR}</td><td className="text-data">{h.scope}</td><td>{h.name}</td><td className="text-small text-ink-2">{KIND[h.kind] ?? h.kind}</td>
                    <td><ActionButton action={deleteHoliday.bind(null, h.day, h.scope)} confirm={`Excluir "${h.name}" de ${dataBR} (${h.scope})?`} className="btn-link text-caption text-danger">excluir</ActionButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    );
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {erro && <p role="alert" className="rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">Não foi possível carregar os feriados. Atualize a página.</p>}
          <Tabela titulo="Próximos" rows={(fut.data ?? []) as Hol[]} vazio="Nenhum feriado futuro cadastrado. Inclua no formulário ao lado." />
          <Tabela titulo="Últimos 12 meses" rows={(pas.data ?? []) as Hol[]} vazio="Nenhum feriado nos últimos 12 meses." />
        </div>
        <div className="card h-fit p-5">
          <h2 className="text-heading text-ink">Incluir feriado ou suspensão</h2>
          <p className="mt-1.5 text-small text-muted">NACIONAL vale para todos; JF para Justiça Federal e tribunais superiores; ou a sigla do tribunal (TJSP, TRT2, TRF4…). Novos prazos já consideram; prazos sugeridos antes não são recalculados sozinhos.</p>
          <ActionForm action={saveHoliday} className="mt-4 space-y-3" submitLabel="Incluir">
            <label className="block text-ui text-ink">Data<input name="day" type="date" required className="input mono mt-1.5" /></label>
            <label className="block text-ui text-ink">Abrangência<input name="scope" required className="input mono mt-1.5 uppercase" placeholder="NACIONAL, JF ou TJSP" /></label>
            <label className="block text-ui text-ink">Nome<input name="name" required className="input mt-1.5" placeholder="Ex.: Aniversário de São Paulo" /></label>
            <label className="block text-ui text-ink">Tipo<select name="kind" className="input mt-1.5"><option value="feriado">Feriado</option><option value="suspensao">Suspensão de prazos</option><option value="ponto_facultativo">Ponto facultativo</option></select></label>
            <label className="flex items-center gap-2 text-ui text-ink"><input type="checkbox" name="replace" />Substituir se já existir (mesma data e abrangência)</label>
          </ActionForm>
        </div>
      </div>
    );
  }
}
