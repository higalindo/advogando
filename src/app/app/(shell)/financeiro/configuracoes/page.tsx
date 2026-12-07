import type { Metadata } from "next";
import Link from "@/components/link";
import { PageHeader } from "@/components/app/bits";
import { ActionButton } from "@/components/app/action";
import { finBadges, finContext } from "@/components/app/financeiro/guard";
import { FinNav, SemAcesso } from "@/components/app/financeiro/fin-nav";
import { SettingsForm, type FinSettingsData } from "../_ui/settings-form";
import { PIX_KEY_LABEL, type PixKeyType } from "@/lib/pix";
import { setMemberFinanceAction } from "@/app/app/_actions/financeiro";
import { PadroesFinanceirosForm } from "../_ui/encargos";
import { AvisoMigracaoEncargos } from "../_ui/avisos";
import { lerConfigFinanceira } from "../_lib/dados";
import { pctTexto } from "../_lib/encargos";

export const metadata: Metadata = { title: "Configurações do financeiro" };

const PADRAO: FinSettingsData = {
  pix_key: null, pix_key_type: null, pix_name: null, pix_city: null, receipt_header: null, receipt_signature: null, charge_message: null, charge_signature: null,
  reminders_enabled: true, remind_before_days: 3, remind_on_due: true, remind_after_days: [1, 7, 15],
  remind_after_no_contact: true, remind_transfer_days: 5, remind_counts_only: true,
};

type Membro = { user_id: string; role: string; can_finance: boolean | null; profiles: { full_name: string | null; email: string } | { full_name: string | null; email: string }[] | null };
const ROLE: Record<string, string> = { owner: "Titular", admin: "Sócio(a)", member: "Membro" };

export default async function Configuracoes() {
  const ctx = await finContext();
  if (!ctx.canFinance) return <SemAcesso />;
  const badges = await finBadges(ctx);
  const { supabase, office } = ctx;
  const BASE = "pix_key, pix_key_type, pix_name, pix_city, receipt_header, receipt_signature, charge_message, reminders_enabled, remind_before_days, remind_on_due, remind_after_days";
  const NOVAS = "charge_signature, remind_after_no_contact, remind_transfer_days, remind_counts_only";
  // Sem a migração de paridade, as colunas novas não existem: relê só as antigas.
  const lerSettings = async () => {
    const r = await supabase.from("fin_settings").select(`${BASE}, ${NOVAS}`).eq("office_id", office.id).maybeSingle();
    if (!r.error) return { st: r.data as Record<string, unknown> | null, novas: true };
    const r2 = await supabase.from("fin_settings").select(BASE).eq("office_id", office.id).maybeSingle();
    return { st: r2.data as Record<string, unknown> | null, novas: false };
  };
  const [{ st, novas }, { data: ms, error: msErr }, cfgEnc] = await Promise.all([
    lerSettings(),
    supabase.from("office_members").select("user_id, role, can_finance, profiles(full_name, email)").eq("office_id", office.id).order("created_at"),
    lerConfigFinanceira(supabase, office.id),
  ]);
  const s: FinSettingsData = { ...PADRAO, ...((st ?? {}) as Partial<FinSettingsData>) };
  s.remind_transfer_days = Number(s.remind_transfer_days ?? 5);
  s.remind_after_days = Array.isArray(s.remind_after_days) ? s.remind_after_days.map(Number) : PADRAO.remind_after_days;
  const membros = (ms ?? []) as Membro[];
  const opcoesMembros = membros.map((m) => {
    const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
    return { user_id: m.user_id, nome: p?.full_name || p?.email || "Pessoa" };
  });

  return (
    <>
      <PageHeader title="Financeiro" overline="Configurações" sub={<>Pix, recibo, mensagem de cobrança, avisos e quem acessa o financeiro. <span className="font-voice">Ajuste uma vez, vale para todo o escritório.</span></>} />
      <AvisoMigracaoEncargos ctx={ctx} />
      <FinNav current="configuracoes" badges={badges} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          {ctx.fin.configurar ? (
            <SettingsForm s={s} officeName={office.name} officeCity={office.city} temColunasNovas={novas} />
          ) : (
            <div className="card space-y-2 p-5 text-sm">
              <p className="font-semibold text-ink">Sua função não permite alterar estas configurações.</p>
              <p className="text-ink-2">Pix: {s.pix_key ? `${PIX_KEY_LABEL[(s.pix_key_type ?? "aleatoria") as PixKeyType] ?? "Chave"} configurada` : "não configurado"}.</p>
              <p className="text-ink-2">Avisos diários: {s.reminders_enabled ? "ligados" : "desligados"}.</p>
              {cfgEnc.disponivel && <p className="text-ink-2">Atraso: multa {pctTexto(cfgEnc.encargos.multaPct, 2)}% e juros {pctTexto(cfgEnc.encargos.jurosMesPct, 2)}% ao mês.</p>}
            </div>
          )}
          {/* Juros/multa por atraso e divisão de honorários (migração 20261214000400_1; sem ela, o aviso do topo explica) */}
          {cfgEnc.disponivel && ctx.fin.configurar && (
            <section className="card mt-6 p-5" aria-labelledby="fin-encargos">
              <h2 id="fin-encargos" className="text-title-3 text-ink">Atrasos e divisão de honorários</h2>
              <p className="hint mb-4 mt-1">Padrões do escritório. Cada contrato pode ter os seus em Contratos › Encargos e divisão. <Link href="/app/financeiro/divisao" className="btn-link">Ver a divisão por pessoa</Link></p>
              <PadroesFinanceirosForm encargos={cfgEnc.encargos} divisao={cfgEnc.divisao} membros={opcoesMembros} />
            </section>
          )}
        </div>
        <aside className="card h-fit min-w-0 p-5" aria-labelledby="fin-acesso">
          <h2 id="fin-acesso" className="text-title-3 text-ink">Quem acessa o financeiro</h2>
          <p className="hint mt-1">Titular e sócios sempre acessam. Para os demais, a função também precisa permitir &quot;Ver o financeiro&quot; (<Link href="/app/escritorio?parte=funcoes" className="btn-link">Funções</Link>).</p>
          {msErr ? <p className="mt-3 text-sm text-danger">Não foi possível carregar a equipe.</p> : (
            <ul className="mt-3 divide-y divide-line text-sm">
              {membros.map((m) => {
                const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
                const nome = p?.full_name || p?.email || "Pessoa";
                const socio = m.role === "owner" || m.role === "admin";
                const liberado = socio || m.can_finance !== false;
                return (
                  <li key={m.user_id} className="flex min-h-11 items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate" title={nome}>{nome}<span className="block text-small font-normal text-muted">{ROLE[m.role] ?? m.role}{m.user_id === ctx.user.id ? " · você" : ""}</span></span>
                    {socio ? <span className="badge rounded-md border-line bg-sunken text-muted">Sempre</span>
                      : ctx.isSocio ? (
                        <ActionButton action={setMemberFinanceAction.bind(null, m.user_id, !liberado)}
                          className={`badge min-h-8 rounded-full px-3 py-1 ${liberado ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-sheet text-muted"}`}
                          title={liberado ? `Tirar o acesso de ${nome}` : `Liberar o acesso de ${nome}`}
                          confirm={liberado ? `Tirar o acesso de ${nome} ao financeiro?` : undefined}>
                          <span aria-hidden>{liberado ? "Liberado" : "Bloqueado"}</span>
                          <span className="sr-only">{liberado ? `Acesso liberado para ${nome}. Tirar acesso` : `Acesso bloqueado para ${nome}. Liberar`}</span>
                        </ActionButton>
                      ) : <span className="badge rounded-md border-line bg-sunken text-muted">{liberado ? "Liberado" : "Bloqueado"}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}
