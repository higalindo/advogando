import type { Metadata } from "next";
import { Suspense } from "react";
import { Check } from "lucide-react";
import { Logo } from "@/components/logo";
import { SITE } from "@/lib/site";
import { pageMeta } from "@/lib/seo";
import { LoginForm } from "./login-form";

export const metadata: Metadata = pageMeta({
  title: "Entrar",
  description: `Entre no ${SITE.name} com o Google ou com um código enviado ao seu e-mail.`,
  path: "/entrar",
  noindex: true,
});

// Dinâmica: a CSP com nonce (middleware) só se aplica a páginas renderizadas por requisição.
export const dynamic = "force-dynamic";

export default function EntrarPage() {
  return (
    <div className="force-light grid min-h-dvh bg-panel lg:grid-cols-2">
      <aside aria-label={`Sobre o ${SITE.name}`} className="relative hidden flex-col justify-center overflow-hidden px-16 py-16 text-white lg:flex">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(40rem_28rem_at_20%_30%,rgb(14_159_142/0.16),transparent_70%)]" />
        <Logo light />
        <p className="overline-rule relative mt-14 text-overline text-panel-accent">Publicações e prazos do DJEN</p>
        <p className="relative mt-5 max-w-md font-display text-[3.25rem] leading-[1.02] font-semibold tracking-[-0.03em] text-white">Tudo o que chegou.<br /><em className="font-serif font-medium italic text-white/60">Tudo o que vence.</em></p>
        <ul className="relative mt-10 max-w-md space-y-3.5 text-body text-white/85">
          {[
            "As publicações do DJEN chegam sozinhas e, quando dá para contar, com o prazo sugerido.",
            "Agenda, Board e lembretes de prazo no mesmo lugar.",
            "Aviso no celular quando sai publicação.",
          ].map((t) => (
            <li key={t} className="flex gap-3">
              <Check className="mt-1 size-4 shrink-0 text-panel-accent" aria-hidden />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </aside>
      <main className="paper-glow grid place-items-center px-4 py-10 lg:rounded-l-[28px]">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><Logo /></div>
          <Suspense><LoginForm /></Suspense>
        </div>
      </main>
    </div>
  );
}
