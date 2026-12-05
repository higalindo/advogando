import type { Metadata } from "next";
import { Suspense } from "react";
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
      <aside aria-label={`Sobre o ${SITE.name}`} className="hidden flex-col justify-center px-16 text-white lg:flex">
        <Logo light />
        <p className="mt-8 font-display text-5xl leading-tight">Tudo o que chegou.<br />Tudo o que vence.</p>
        <ul className="mt-6 space-y-2 text-white/80">
          <li>• As publicações do DJEN chegam sozinhas e, quando dá para contar, com o prazo sugerido.</li>
          <li>• Agenda, Board e lembretes de prazo no mesmo lugar.</li>
          <li>• Aviso no celular quando sai publicação.</li>
        </ul>
      </aside>
      <main className="grid place-items-center bg-canvas px-4 py-10 lg:rounded-l-[32px]">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><Logo /></div>
          <Suspense><LoginForm /></Suspense>
        </div>
      </main>
    </div>
  );
}
