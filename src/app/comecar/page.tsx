import type { Metadata } from "next";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { SITE } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import { TRIAL_RULE, trialEndsAtFrom, trialDates, ddmm } from "@/lib/plans";
import { CriarConta } from "./criar-conta";
import { PainelCadastro } from "@/components/marketing/painel-cadastro";

export const metadata: Metadata = pageMeta({
  title: "Criar conta",
  // ≤ 155 caracteres (snippet do Google)
  description: `Crie sua conta no ${SITE.name} com o Google ou com e-mail e senha.`,
  path: "/comecar",
});

// As datas de exemplo ("se cadastrar o cartão hoje") dependem do dia do acesso.
// O teste começa quando o cartão é cadastrado (etapa 2 do cadastro), não na criação da conta.
export const dynamic = "force-dynamic";

export default async function ComecarPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  // Quem vem de um convite entra direto na equipe: a linha do tempo de plano e cartão não vale para ele.
  const convite = String((await searchParams).next ?? "").startsWith("/convite/");
  const { lastDay, chargeDay } = trialDates(trialEndsAtFrom());
  const timeline = [
    { t: "Hoje", d: "Você cria a conta com o Google ou com e-mail e senha e escolhe o plano para testar." },
    { t: "Logo depois", d: "Você cadastra o cartão (nada é cobrado hoje) e os 7 dias grátis começam nessa hora. Por último, informa o escritório, a cidade e a OAB." },
    { t: "Em poucos minutos", d: "Buscamos no DJEN as publicações da sua OAB dos últimos 30 dias." },
    { t: "Todo dia", d: "Publicações buscadas diariamente, lidas, resumidas e com prazo sugerido." },
    { t: "7º dia depois do cartão", d: `Último dia do teste (cartão cadastrado hoje: ${ddmm(lastDay)}). Se não quiser continuar, cancele em 1 clique em Escritório › Plano.` },
    { t: "8º dia", d: `Primeira cobrança, só se você não cancelar (cartão cadastrado hoje: ${ddmm(chargeDay)}). A cobrança é automática se o plano não for cancelado no teste.` },
  ];
  return (
    <div className="force-light grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <main className="paper-glow px-4 py-8 sm:px-10 lg:px-16">
        <Logo />
        <div className="mx-auto mt-12 max-w-xl lg:mx-0">
          <Suspense><CriarConta /></Suspense>
        </div>
        {/* Resumo para celular (o painel lateral só aparece em telas grandes) */}
        {!convite && (
          <details className="card mx-auto mt-10 max-w-xl p-5 lg:hidden">
            <summary className="cursor-pointer text-ui text-ink">O que acontece depois do cadastro</summary>
            <ol className="mt-4 space-y-3">
              {timeline.map((s) => <li key={s.t}><span className="block text-overline text-brand-700">{s.t}</span> <span className="text-small text-ink-2">{s.d}</span></li>)}
            </ol>
          </details>
        )}
      </main>
      <aside aria-label="Como funciona depois do cadastro" className="relative hidden overflow-hidden bg-panel px-12 py-16 text-white lg:block xl:px-16">
        <div className="sticky top-16"><PainelCadastro regraTeste={TRIAL_RULE} /></div>
      </aside>
    </div>
  );
}
