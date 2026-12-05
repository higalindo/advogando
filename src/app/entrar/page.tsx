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
    <div className="force-light grid min-h-dvh bg-[#0b1b33] lg:grid-cols-2">
      <aside aria-label={`Sobre o ${SITE.name}`} className="hidden flex-col justify-center px-16 py-16 text-white lg:flex">
        <Logo light />
        <p className="mt-12 text-overline text-[#7fe3d4]">Publicações e prazos do DJEN</p>
        <p className="mt-3 max-w-md text-display text-white">Tudo o que chegou.<br />Tudo o que vence.</p>
        <ul className="mt-8 max-w-md space-y-3 text-body text-white/85">
          {[
            "As publicações do DJEN chegam sozinhas e, quando dá para contar, com o prazo sugerido.",
            "Agenda, Board e lembretes de prazo no mesmo lugar.",
            "Aviso no celular quando sai publicação.",
          ].map((t) => (
            <li key={t} className="flex gap-3">
              <Check className="mt-1 size-4 shrink-0 text-[#7fe3d4]" aria-hidden />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </aside>
      <main className="grid place-items-center bg-canvas px-4 py-10 lg:rounded-l-[24px]">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><Logo /></div>
          <Suspense><LoginForm /></Suspense>
        </div>
      </main>
    </div>
  );
}
