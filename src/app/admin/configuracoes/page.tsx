import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { ActionButton, ActionForm } from "@/components/app/action";
import { Tabs } from "@/components/app/bits";
import { saveFaq, deleteFaq, saveHoliday, deleteHoliday } from "../actions";
import { H1 } from "../ui";
import { hojeBR } from "@/lib/sync";
import { TrackingForm, AiForm, DjenForm } from "./forms";
import { PLANS, EXTRA_OAB_CENTS, TRIAL_DAYS, brl } from "@/lib/plans";
import { respostaChatSegura } from "@/lib/ai-guard";

/** Preços oficiais (centavos) que uma resposta pronta pode citar: os mesmos do filtro da IA no chat. */
const PRECOS_OFICIAIS = [...Object.values(PLANS).map((p) => p.priceCents), EXTRA_OAB_CENTS];
const PRECOS_TEXTO = `${Object.values(PLANS).map((p) => `${p.name} ${brl(p.priceCents)}/mês`).join(", ")}; OAB extra no Sede ${brl(EXTRA_OAB_CENTS)}; teste grátis de ${TRIAL_DAYS} dias`;

export const metadata = { title: "Configurações" };

export default async function Configuracoes({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requirePlatformAdmin();
  const { tab = "marketing" } = await searchParams;
  const sb = createAdminClient();
  const { data: settings } = await sb.from("site_settings").select("key, value");
  const get = <T,>(k: string) => (settings?.find((s) => s.key === k)?.value ?? {}) as T;

  return (
    <>
      <H1>Configurações</H1>
      <Tabs base="/admin/configuracoes" current={tab} tabs={[["marketing", "Pixel e Google Tag"], ["ia", "IA"], ["chat", "Respostas do chat"], ["feriados", "Feriados"], ["djen", "Captura DJEN"]]} />

      {tab === "marketing" && (
        <div className="max-w-2xl space-y-4">
          <TrackingForm initial={get("tracking")} />
          <div className="card p-5 text-sm text-ink-2">
            <p className="font-semibold text-ink">Como funciona</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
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

  async function ChatFaq() {
    const { data: faq } = await sb.from("chat_faq").select("*").order("position");
    const Form = ({ f }: { f?: NonNullable<typeof faq>[number] }) => (
      <ActionForm action={saveFaq} className="grid gap-2 sm:grid-cols-2" submitLabel={f ? "Salvar" : "Adicionar"}>
        <input type="hidden" name="id" value={f?.id ?? ""} />
        <label className="text-sm sm:col-span-2">Pergunta<input name="question" defaultValue={f?.question} required className="input mt-1" /></label>
        <label className="text-sm sm:col-span-2">Resposta<textarea name="answer" defaultValue={f?.answer} required rows={3} className="input mt-1" /><span className="hint block">Preços e dias de teste precisam bater com os planos: {PRECOS_TEXTO}.</span></label>
        <label className="text-sm sm:col-span-2">Palavras-chave (separadas por vírgula)<input name="keywords" defaultValue={f?.keywords?.join(", ")} className="input mt-1" /></label>
        <label className="text-sm">Botão
          <select name="cta" defaultValue={f?.cta ?? ""} className="input mt-1"><option value="">Nenhum</option><option value="trial">Começar teste grátis</option><option value="pricing">Ver planos</option></select>
        </label>
        <div className="flex items-end gap-3">
          <label className="text-sm">Ordem<input name="position" type="number" defaultValue={f?.position ?? 0} className="input mt-1 w-24" /></label>
          <label className="flex items-center gap-2 pb-3 text-sm"><input type="checkbox" name="active" defaultChecked={f?.active ?? true} />Ativa</label>
        </div>
      </ActionForm>
    );
    return (
      <div className="space-y-4">
        <p className="text-sm text-ink-2">O chat da landing responde primeiro por estas respostas prontas (custo zero). Só quando nada combina ele usa a IA, até o limite por conversa definido na aba IA.</p>
        <p className="rounded-xl bg-warn-50 p-3 text-sm">Preços e dias de teste citados nas respostas precisam bater com os planos atuais: {PRECOS_TEXTO}. Ao mudar um plano, revise as respostas.</p>
        <details className="card p-5" open={!faq?.length}><summary className="cursor-pointer font-semibold">Nova resposta</summary><div className="mt-3"><Form /></div></details>
        {(faq ?? []).map((f) => {
          // Mesmo filtro aplicado às respostas da IA: preço fora da lista, desconto/porcentagem ou outro número de dias de teste.
          const divergente = respostaChatSegura(f.answer ?? "", PRECOS_OFICIAIS, TRIAL_DAYS) === null;
          return (
          <details key={f.id} className="card p-5" open={divergente && f.active ? true : undefined}>
            <summary className="flex cursor-pointer items-center gap-3"><span className="font-semibold">{f.question}</span>
              {divergente && <span className="rounded-full bg-warn-50 px-2 py-0.5 text-xs font-semibold">Confira preço/teste</span>}
              <span className="ml-auto text-xs text-muted">{f.hits} usos{f.active ? "" : " · inativa"}</span></summary>
            {divergente && <p role="alert" className="mt-3 rounded-xl bg-warn-50 p-3 text-sm">Esta resposta cita preço, desconto ou dias de teste que não batem com os planos atuais. Corrija antes de deixá-la ativa.</p>}
            <div className="mt-3"><Form f={f} /></div>
            <div className="mt-2"><ActionButton action={deleteFaq.bind(null, f.id)} confirm="Excluir esta resposta?" className="btn-link text-danger">Excluir</ActionButton></div>
          </details>
          );
        })}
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
        <h2 className="mb-2 font-bold">{titulo}</h2>
        <div className="card relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted"><tr><th scope="col" className="p-3">Data</th><th scope="col" className="p-3">Abrangência</th><th scope="col" className="p-3">Nome</th><th scope="col" className="p-3">Tipo</th><th scope="col" className="p-3"><span className="sr-only">Ações</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-sm text-muted">{vazio}</td></tr>}
              {rows.map((h) => {
                const dataBR = h.day.split("-").reverse().join("/");
                return (
                  <tr key={h.day + h.scope}>
                    <td className="mono p-3">{dataBR}</td><td className="p-3">{h.scope}</td><td className="p-3">{h.name}</td><td className="p-3 text-xs">{KIND[h.kind] ?? h.kind}</td>
                    <td className="p-3"><ActionButton action={deleteHoliday.bind(null, h.day, h.scope)} confirm={`Excluir "${h.name}" de ${dataBR} (${h.scope})?`} className="btn-link text-xs text-danger">excluir</ActionButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    );
    return (
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {erro && <p role="alert" className="rounded-xl bg-warn-50 p-3 text-sm">Não foi possível carregar os feriados. Atualize a página.</p>}
          <Tabela titulo="Próximos" rows={(fut.data ?? []) as Hol[]} vazio="Nenhum feriado futuro cadastrado. Inclua no formulário ao lado." />
          <Tabela titulo="Últimos 12 meses" rows={(pas.data ?? []) as Hol[]} vazio="Nenhum feriado nos últimos 12 meses." />
        </div>
        <div className="card h-fit p-5">
          <h2 className="font-bold">Incluir feriado ou suspensão</h2>
          <p className="mt-1 text-xs text-muted">NACIONAL vale para todos; JF para Justiça Federal e tribunais superiores; ou a sigla do tribunal (TJSP, TRT2, TRF4…). Novos prazos já consideram; prazos sugeridos antes não são recalculados sozinhos.</p>
          <ActionForm action={saveHoliday} className="mt-3 space-y-2" submitLabel="Incluir">
            <input name="day" type="date" required className="input" aria-label="Data" />
            <input name="scope" required className="input uppercase" placeholder="NACIONAL, JF ou TJSP" aria-label="Abrangência" />
            <input name="name" required className="input" placeholder="Ex.: Aniversário de São Paulo" aria-label="Nome" />
            <select name="kind" className="input" aria-label="Tipo"><option value="feriado">Feriado</option><option value="suspensao">Suspensão de prazos</option><option value="ponto_facultativo">Ponto facultativo</option></select>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="replace" />Substituir se já existir (mesma data e abrangência)</label>
          </ActionForm>
        </div>
      </div>
    );
  }
}
