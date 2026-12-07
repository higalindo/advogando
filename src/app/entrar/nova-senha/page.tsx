import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Logo } from "@/components/logo";
import { createClient } from "@/lib/supabase/server";
import { APP_URL } from "@/lib/site";
import { safeNext } from "@/app/entrar/safe-next";
import { RECUPERACAO_COOKIE, conferirRecuperacao, segredoRecuperacao } from "@/lib/recuperacao";
import { NovaSenhaForm, PedirNovoLink } from "./form";

export const metadata: Metadata = { title: "Nova senha", robots: { index: false } };
// Dinâmica: depende da sessão e do cookie do link (e da CSP com nonce do middleware).
export const dynamic = "force-dynamic";

/** Tela aberta pelo link de nova senha (e pelo convite de equipe). Ver /auth/callback. */
export default async function NovaSenhaPage({ searchParams }: { searchParams: Promise<{ next?: string; convite?: string }> }) {
  const sp = await searchParams;
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  const valido = !!user && conferirRecuperacao((await cookies()).get(RECUPERACAO_COOKIE)?.value, user.id, Date.now(), segredoRecuperacao());
  const next = safeNext(sp.next, APP_URL);
  const convite = sp.convite === "1";

  return (
    <main className="force-light paper-glow grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <Logo className="mb-6" />
        <div className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-9">
          {valido && user ? (
            <>
              <p className="overline-rule text-overline text-muted">{convite ? "Convite aceito" : "Nova senha"}</p>
              <h1 className="mt-4 font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">{convite ? "Crie a sua senha" : "Crie uma nova senha"}</h1>
              <p className="mt-2 text-small text-ink-2">Para a conta <strong>{user.email}</strong>. Depois, você entra com este e-mail e a senha.</p>
              <NovaSenhaForm email={user.email ?? ""} next={next} convite={convite} />
            </>
          ) : (
            <>
              <h1 className="font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">Link expirado</h1>
              <p className="mt-3 text-body text-ink-2">O link de nova senha vale por pouco tempo e só uma vez. Peça outro na tela de entrar, abrindo o e-mail neste mesmo aparelho.</p>
              <PedirNovoLink className="btn-primary mt-6 w-full py-3" />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
