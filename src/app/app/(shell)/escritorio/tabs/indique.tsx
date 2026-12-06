import { Gift } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { ensureReferralCode, REFERRAL_MAX_POR_ANO, REFERRAL_MAX_CREDITO } from "@/lib/indicacao";
import { dmy } from "@/components/app/bits";
import { Pessoas } from "@/components/illustrations";
import { ReferralLink, AceiteRegras } from "../indique-client";
import { quando, type EscCtx } from "./types";

type Ref = { id: string; referrer_office_id: string; referred_office_id: string; status: "liberada" | "recusada"; reason: string | null; reward_months: number; created_at: string };
type Uso = { id: string; method: string | null; old_period_end: string; new_period_end: string; pagarme_status: string; created_at: string };

/** Aceite das regras: coluna nova em offices; sem ela, o registro na trilha de auditoria. */
async function aceiteDoEscritorio(officeId: string): Promise<{ em: string; por: string | null } | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("offices").select("referral_terms_accepted_at, referral_terms_accepted_by").eq("id", officeId).maybeSingle();
  const row = data as { referral_terms_accepted_at: string | null; referral_terms_accepted_by: string | null } | null;
  if (!error) return row?.referral_terms_accepted_at ? { em: row.referral_terms_accepted_at, por: row.referral_terms_accepted_by } : null;
  const { data: log } = await admin.from("activity_log").select("created_at, user_id").eq("office_id", officeId).eq("action", "referral.terms_accepted")
    .order("created_at", { ascending: true }).limit(1).maybeSingle();
  const l = log as { created_at: string; user_id: string | null } | null;
  return l ? { em: l.created_at, por: l.user_id } : null;
}

/** Programa pausado pelo suporte: site_settings "indicacao" = { pausado: true, motivo?: string }. Sem a chave, segue ativo. */
async function programaPausado(): Promise<{ pausado: boolean; motivo: string | null }> {
  const { data, error } = await createAdminClient().from("site_settings").select("value").eq("key", "indicacao").maybeSingle();
  const v = (error ? null : (data as { value?: { pausado?: unknown; motivo?: unknown } } | null)?.value) ?? null;
  return { pausado: v?.pausado === true, motivo: typeof v?.motivo === "string" && v.motivo.trim() ? v.motivo.trim().slice(0, 200) : null };
}

const Pausado = ({ motivo }: { motivo: string | null }) => (
  <p role="status" className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">
    O programa de indicação está pausado no momento. {motivo ?? "O que já foi conquistado continua valendo. Quando ele voltar, avisamos aqui."}
  </p>
);

const Regras = () => (
  <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
    <li>Vale para escritório novo, cadastrado pelo seu link com o mesmo e-mail que vai assinar.</li>
    <li>O prêmio sai no primeiro pagamento do indicado: 1 mês de crédito para cada lado.</li>
    <li>Quem indica precisa estar com a assinatura ativa.</li>
    <li>Não vale indicar a si mesmo, alguém da própria equipe ou uma OAB que o escritório já monitora.</li>
    <li>Até {REFERRAL_MAX_POR_ANO} indicações premiadas por ano e até {REFERRAL_MAX_CREDITO} meses acumulados.</li>
    <li>O crédito é usado sozinho, 1 mês por renovação: no Pix, a mensalidade do mês não é gerada; no cartão, a próxima cobrança é adiada em 1 mês.</li>
    <li>O crédito não vira dinheiro e não passa para outro escritório.</li>
  </ul>
);

/** Indique um colega (item 136): aceite das regras, link, indicações, meses de crédito e uso automático. */
export async function IndiqueTab({ ctx }: { ctx: EscCtx }) {
  const { office, perms, role } = ctx;
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  const admin = createAdminClient();
  const [aceite, pausa] = await Promise.all([aceiteDoEscritorio(office.id), programaPausado()]);
  const podeAceitar = role === "owner" || role === "admin" || perms.has("plano.ver");

  if (!aceite) {
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="card h-fit p-5">
          <h2 className="flex items-center gap-2 text-heading text-ink"><Gift size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Indique um colega</h2>
          <p className="mt-1 text-sm text-ink-2">Quem assinar pelo seu link ganha 1 mês de crédito, e o seu escritório também. Antes de ver o link, leia e aceite as regras.</p>
          {pausa.pausado && <div className="mt-3"><Pausado motivo={pausa.motivo} /></div>}
          <div className="mt-4"><AceiteRegras podeAceitar={podeAceitar} /></div>
        </div>
        <div className="card h-fit p-5 text-sm"><h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Regras</h3><Regras /></div>
      </div>
    );
  }

  // O código só é criado depois do aceite.
  const code = await ensureReferralCode(office.id);
  if (!code || !site) {
    return <p role="status" className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">O programa de indicação fica disponível após a atualização do sistema. Tente de novo mais tarde.</p>;
  }
  const [{ data: refs }, { data: off }, { count: cadastros }, usosRes, quemAceitou] = await Promise.all([
    admin.from("referrals").select("id, referrer_office_id, referred_office_id, status, reason, reward_months, created_at")
      .or(`referrer_office_id.eq.${office.id},referred_office_id.eq.${office.id}`).order("created_at", { ascending: false }).limit(50),
    admin.from("offices").select("referral_credit_months").eq("id", office.id).maybeSingle(),
    // cadastros feitos pelo link (o nome de quem se cadastrou não aparece aqui)
    admin.from("signup_leads").select("id", { count: "exact", head: true }).eq("utm->>parceiro", code),
    admin.from("referral_credit_uses").select("id, method, old_period_end, new_period_end, pagarme_status, created_at")
      .eq("office_id", office.id).order("created_at", { ascending: false }).limit(24),
    aceite.por ? admin.from("profiles").select("full_name, email").eq("id", aceite.por).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const lista = (refs ?? []) as Ref[];
  const minhas = lista.filter((r) => r.referrer_office_id === office.id);
  const veioPor = lista.find((r) => r.referred_office_id === office.id) ?? null;
  const liberadas = minhas.filter((r) => r.status === "liberada").length;
  const aguardando = Math.max(0, (cadastros ?? 0) - minhas.length);
  const credito = Number((off as { referral_credit_months?: number } | null)?.referral_credit_months ?? 0);
  const usos = usosRes.error ? null : ((usosRes.data ?? []) as Uso[]);
  const aceitouNome = (quemAceitou.data as { full_name?: string | null; email?: string } | null);
  // UTMs para o painel de marketing saber de onde veio o cadastro (o código do parceiro continua valendo sozinho)
  const link = `${site}/comecar?parceiro=${code}&utm_source=indicacao&utm_medium=cliente&utm_campaign=indique-um-colega`;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        {pausa.pausado && <Pausado motivo={pausa.motivo} />}
        <div className="card flex flex-wrap items-start gap-5 p-6">
          <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-heading text-ink"><Gift size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Indique um colega</h2>
          <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Um mês para quem chega, um mês para você.</p>
          <p className="mt-2 text-sm text-ink-2">Quem assinar pelo seu link ganha 1 mês de crédito. Você também ganha 1 mês. O crédito entra depois do primeiro pagamento de quem foi indicado e é usado sozinho nas próximas renovações.</p>
          <div className="mt-4"><ReferralLink link={link} /></div>
          </div>
          <Pessoas size={104} className="shrink-0 text-ink-2 max-sm:hidden" />
        </div>

        <h3 className="sr-only">Placar</h3>
        <div className="card grid gap-4 p-5 text-sm sm:grid-cols-4 sm:divide-x sm:divide-line [&>div]:sm:pl-5 [&>div:first-child]:sm:pl-0">
          <div>
            <p className="eyebrow">Entraram pelo link</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink">{cadastros ?? 0}</p>
            <p className="text-small text-muted">Cadastros feitos com o seu código.</p>
          </div>
          <div>
            <p className="eyebrow">Meses de crédito</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink">{credito}</p>
            <p className="text-small text-muted">{credito ? "Usados sozinhos, 1 por renovação da assinatura." : "Nenhum mês a usar ainda."}</p>
          </div>
          <div>
            <p className="eyebrow">Assinaram</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink">{minhas.length}</p>
            <p className="text-small text-muted">{liberadas} com prêmio. Até {REFERRAL_MAX_POR_ANO} premiadas por ano.</p>
          </div>
          <div>
            <p className="eyebrow">Aguardando pagamento</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink">{aguardando}</p>
            <p className="text-small text-muted">Cadastros pelo seu link que ainda não pagaram.</p>
          </div>
        </div>

        {veioPor?.status === "liberada" && (
          <p role="status" className="rounded-[14px] border border-brand/30 bg-brand-50 p-4 text-sm text-ink">Seu escritório veio por indicação e ganhou {veioPor.reward_months} mês de crédito em {dmy(veioPor.created_at)}.</p>
        )}

        <section aria-labelledby="h-ind" className="card p-5 text-sm">
          <h3 id="h-ind" className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Suas indicações</h3>
          {minhas.length ? (
            <ul className="mt-2 divide-y divide-line">
              {minhas.map((r) => (
                <li key={r.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2">
                  <span>Escritório indicado assinou em <span className="font-mono tabular-nums">{dmy(r.created_at)}</span></span>
                  {r.status === "liberada"
                    ? <span className="badge border-brand/30 bg-brand-50 text-brand-700">+{r.reward_months} mês</span>
                    : <span className="text-right text-xs text-muted"><span className="badge border-line bg-sunken text-ink-2">sem prêmio</span><span className="mt-1 block">{r.reason}</span></span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-muted">Ninguém assinou pelo seu link ainda. Envie para um colega que ainda controla prazos na planilha.</p>
          )}
        </section>

        {usos && (
          <section aria-labelledby="h-usos" className="card p-5 text-sm">
            <h3 id="h-usos" className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Crédito usado</h3>
            {usos.length ? (
              <ul className="mt-2 divide-y divide-line">
                {usos.map((u) => (
                  <li key={u.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-mono tabular-nums">{dmy(u.created_at)}</span> · mensalidade {u.method === "pix" ? "no Pix" : "no cartão"} passou de <span className="font-mono tabular-nums">{dmy(u.old_period_end)}</span> para <span className="font-mono tabular-nums">{dmy(u.new_period_end)}</span>
                    </span>
                    {u.pagarme_status === "failed"
                      ? <span className="badge border-warn/40 bg-warn-50 text-ink">devolvido ao saldo</span>
                      : u.pagarme_status === "pending"
                        ? <span className="badge border-info/30 bg-info-50 text-info">adiando no cartão</span>
                        : <span className="badge border-brand/30 bg-brand-50 text-brand-700">1 mês usado</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-muted">Nenhum mês usado ainda. O próximo é usado na renovação, a partir de 3 dias antes do vencimento.</p>}
          </section>
        )}
      </div>

      <div className="card h-fit p-5 text-sm">
        <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Regras</h3>
        <Regras />
        <p className="mt-3 text-small text-muted">Aceitas em {quando(aceite.em)}{aceitouNome ? ` por ${aceitouNome.full_name || aceitouNome.email}` : ""}.</p>
      </div>
    </div>
  );
}
