import { redirect } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { Check, LogOut } from "lucide-react";
import { requireUser, vinculoAtual } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { trialKeys } from "@/lib/oab";
import { cardPreauthEnabled } from "@/lib/stripe";
import { testeDisponivel } from "@/lib/checkout";
import { DEFAULT_PLAN, PLANS, normalizePlan, parseCycle, parsePlan, allowsExtraOabs } from "@/lib/plans";
import { ETAPAS_VISIVEIS, etapaPedida, limiteOabsDoPlano, numeroDaEtapa, type Etapa } from "@/lib/cadastro-etapas";
import { etapaDoEscritorio, type OfficeCadastro } from "@/lib/cadastro-etapas-servidor";
import { separarCidadeUf } from "@/lib/municipios";
import { Tracking } from "@/components/tracking";
import { getTracking } from "@/lib/tracking-config";
import { Logo } from "@/components/logo";
import { EtapaPlano } from "./etapa-plano";
import { EtapaCartao } from "./etapa-cartao";
import { EtapaEscritorio } from "./etapa-escritorio";
import { RastreioLead } from "./rastreio-lead";
import { OutrosEscritorios } from "./acoes-cadastro";

export const metadata: Metadata = { title: "Cadastro", robots: { index: false } };
export const dynamic = "force-dynamic";

type OfficeRow = OfficeCadastro & { name: string; city: string | null; plan: string; extra_oabs: number | null };

/**
 * Cadastro em etapas (depois de criar a conta em /comecar): 1 Plano · 2 Cartão · 3 Escritório.
 * A etapa vem do servidor (cadastro-etapas.ts): quem sai e volta (e-mail e senha ou Google) cai sempre onde parou,
 * e nenhuma tela do app abre antes de concluir (requireOffice manda para cá). Antes do cartão dá para voltar e
 * trocar o plano (?etapa=plano); depois dele, a troca de plano fica em Escritório › Plano.
 */
export default async function Onboarding({ searchParams }: { searchParams: Promise<{ plano?: string; ciclo?: string; etapa?: string }> }) {
  const { supabase, user, profile } = await requireUser();
  const sp = await searchParams;
  const vinculo = await vinculoAtual(supabase, user.id);
  const office = (vinculo?.offices ?? null) as OfficeRow | null;
  const admin = createAdminClient();

  let etapa: Etapa = "plano";
  if (office && vinculo) {
    // A etapa é sempre deduzida (nada é gravado aqui: um render ao mesmo tempo que a conclusão não pode reabrir o cadastro).
    etapa = await etapaDoEscritorio(office, vinculo.role, admin);
    if (etapa === "concluido") redirect("/app/hoje");
  }
  // Outros escritórios de que a pessoa participa (ex.: aceitou um convite no meio do próprio cadastro): dá para abrir.
  let outros: { id: string; name: string }[] = [];
  if (office) {
    const { data: vinc } = await supabase.from("office_members").select("office_id, offices(name)").eq("user_id", user.id).neq("office_id", office.id).limit(20);
    outros = ((vinc ?? []) as unknown as { office_id: string; offices: { name: string } | null }[])
      .map((v) => ({ id: v.office_id, name: v.offices?.name || "Escritório" }));
  }
  const mostrar = etapaPedida(etapa, sp.etapa);
  const [tracking, h] = await Promise.all([getTracking(), headers()]);
  const ob = (office?.onboarding ?? {}) as Record<string, unknown>;
  const plan = office ? normalizePlan(office.plan) : parsePlan(sp.plano) ?? DEFAULT_PLAN;
  const extra = office && allowsExtraOabs(plan) ? Math.max(0, office.extra_oabs ?? 0) : 0;
  const cycle = parseCycle(typeof ob.ciclo === "string" ? ob.ciclo : sp.ciclo);

  let conteudo: React.ReactNode;
  let largo = false;
  if (mostrar === "aguardando" && office) {
    // Sócio ou membro de um escritório cujo titular ainda não concluiu o cadastro: o app só abre depois.
    conteudo = (
      <div className="card p-6 sm:p-7">
        <p className="eyebrow">Escritório em configuração</p>
        <h1 className="mt-2 text-title-2 text-ink">{office.name && office.name !== "Meu escritório" ? office.name : "Este escritório"} ainda está terminando o cadastro</h1>
        <p className="mt-2 text-body text-ink-2">
          Quem criou o escritório precisa concluir o cadastro (plano, cartão e dados do escritório) para a equipe usar o app.
          Peça para a pessoa terminar e depois recarregue esta página.
        </p>
      </div>
    );
  } else if (mostrar === "plano") {
    largo = true;
    // Teste grátis: com rascunho, vale o status dele; sem escritório, o e-mail já usou o teste?
    let semTeste = false;
    if (office) semTeste = !testeDisponivel(office);
    else if (user.email) {
      const { data } = await admin.from("trial_registry").select("key").in("key", trialKeys({ email: user.email.trim().toLowerCase() }).check).limit(1);
      semTeste = !!data?.length;
    }
    conteudo = <EtapaPlano inicial={{ plan, extra, cycle }} semTeste={semTeste} trocando={!!office} />;
  } else if (mostrar === "cartao" && office) {
    // Tentativa de cobrança ainda não confirmada (3DS aberto ou abandonado): aviso na tela (ela não conta como cartão).
    const { data: tent } = await admin.from("subscriptions").select("id").eq("office_id", office.id).in("status", ["pending", "future"]).limit(1);
    conteudo = (
      <EtapaCartao plan={plan} extra={extra} cycle={cycle} comTeste={testeDisponivel(office)} preauth={cardPreauthEnabled()} emProcessamento={!!tent?.length} />
    );
  } else if (office) {
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    // Nome do perfil ou o que o Google informou.
    const nomeGoogle = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "";
    const nome = String(profile?.full_name || nomeGoogle || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const roleType = ["advogado", "escritorio", "nao_advogado"].includes(String(profile?.role_type)) ? String(profile?.role_type) : "";
    const telefone = typeof profile?.phone === "string" ? profile.phone : "";
    const cid = separarCidadeUf(office.city);
    const emTeste = office.status === "trialing" && !!office.trial_ends_at && Date.parse(office.trial_ends_at) > Date.now();
    // Assinatura no cartão que ainda pode ser cancelada daqui (sem abrir o painel).
    const { data: viva } = await admin.from("subscriptions").select("id").eq("office_id", office.id).eq("payment_method", "credit_card")
      .in("status", ["trialing", "active", "past_due", "pending", "future"]).limit(1);
    conteudo = (
      <EtapaEscritorio
        defaults={{
          fullName: nome, phone: telefone, roleType,
          officeName: office.name && office.name !== "Meu escritório" ? office.name : "",
          cidade: cid.cidade, uf: cid.uf,
        }}
        planName={PLANS[plan].name}
        limite={limiteOabsDoPlano(plan, extra)}
        emTeste={emTeste}
        trialEndsAt={emTeste ? office.trial_ends_at : null}
        assinatura={{ plan, extra, cycle, preauth: cardPreauthEnabled() }}
        podeCancelar={!!viva?.length}
      />
    );
  }

  const atual = numeroDaEtapa(mostrar);
  return (
    <main className="paper-glow min-h-dvh px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <div className={`mx-auto w-full ${largo ? "max-w-5xl" : "max-w-2xl"}`}>
        <header className="flex items-center justify-between gap-4">
          <Logo size="sm" href="/app/onboarding" />
          <form action="/auth/sair" method="post">
            <button className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-small text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
              <LogOut className="size-4" aria-hidden /> Sair
            </button>
          </form>
        </header>

        {mostrar !== "aguardando" && (
        <nav aria-label="Etapas do cadastro" className="mt-6 sm:mt-8">
          <ol className="flex items-center gap-2 sm:gap-3">
            {ETAPAS_VISIVEIS.map((e, i) => {
              const n = i + 1;
              const feito = n < atual;
              const agora = n === atual;
              return (
                <li key={e.etapa} className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3" aria-current={agora ? "step" : undefined}>
                  <span className={`grid size-7 shrink-0 place-items-center rounded-full text-caption font-semibold tabular-nums ${feito ? "bg-brand text-on-brand" : agora ? "bg-ink text-sheet" : "border border-line-strong/60 bg-sheet text-muted"}`}>
                    {feito ? <Check className="size-3.5" aria-hidden /> : n}
                  </span>
                  <span className={`truncate text-small ${agora ? "font-semibold text-ink" : feito ? "text-ink-2" : "text-muted"}`}>
                    {e.rotulo}<span className="sr-only">{feito ? " (concluída)" : agora ? " (etapa atual)" : ""}</span>
                  </span>
                  {n < ETAPAS_VISIVEIS.length && <span aria-hidden className={`h-px flex-1 ${feito ? "bg-brand" : "bg-line"}`} />}
                </li>
              );
            })}
          </ol>
        </nav>
        )}

        <div className="mt-8 sm:mt-10">{conteudo}</div>
        <OutrosEscritorios escritorios={outros} />
      </div>
      <RastreioLead />
      <Tracking nonce={h.get("x-nonce") ?? undefined} metaPixelId={tracking?.meta_pixel_id} googleTagId={tracking?.google_tag_id} adsConversion={tracking?.google_ads_conversion} />
    </main>
  );
}
