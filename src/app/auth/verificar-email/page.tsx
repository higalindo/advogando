import type { Metadata } from "next";
import Link from "@/components/link";
import { Logo } from "@/components/logo";
import { mascararEmail } from "@/lib/verificacao-email";
import { rateLimit } from "@/lib/security";
import { contaDoSelo } from "./selo";
import { confirmarEmailAction, naoFuiEuAction } from "./actions";

export const metadata: Metadata = { title: "Confirmar e-mail", robots: { index: false } };
// Dinâmica: confere o selo a cada abertura (e a CSP com nonce do middleware).
export const dynamic = "force-dynamic";

/**
 * Link do e-mail "confirme que este e-mail é seu" (/auth/verificar-email?t=...). Abrir o link NÃO marca nada: a
 * pessoa escolhe "Sim, criei esta conta" (grava profiles.email_verificado_em) ou "Não fui eu" (tira o acesso de quem
 * criou a conta com este e-mail). Assim, um clique distraído num link enviado por quem pré-cadastrou o e-mail não
 * promove a conta dele. O selo é assinado no servidor, vale 7 dias e só para o e-mail atual da conta.
 * Não precisa estar logado. Não bloqueia nada no app.
 */
export default async function VerificarEmailPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const selo = typeof t === "string" ? t.slice(0, 300) : "";
  const conta = selo && (await rateLimit("verificar-email-ver", 60, 3600)) ? await contaDoSelo(selo) : null;

  return (
    <main className="force-light paper-glow grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <Logo className="mb-6" />
        <div className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-9">
          {conta ? (
            <>
              <p className="overline-rule text-overline text-muted">Confirmar e-mail</p>
              <h1 className="mt-4 font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">Foi você quem criou esta conta?</h1>
              <p className="mt-3 text-body text-ink-2">
                Uma conta no Advogando usa o e-mail <strong className="mono text-ink">{mascararEmail(conta.email)}</strong>. Confirme só se foi você que a criou.
              </p>
              <form className="mt-6 space-y-3">
                <input type="hidden" name="t" value={selo} />
                <button formAction={confirmarEmailAction} className="btn-primary w-full py-3">Sim, criei esta conta</button>
                <button formAction={naoFuiEuAction} className="btn-ghost w-full py-3">Não fui eu</button>
              </form>
              <p className="mt-4 text-small text-muted">
                “Não fui eu” descarta a senha da conta e encerra todas as sessões abertas: quem usou o seu e-mail perde o acesso.
                Depois, se quiser, você entra com o Google deste e-mail ou usa “Esqueci a senha”.
              </p>
            </>
          ) : (
            <>
              <h1 className="font-display text-[1.875rem] leading-[2.25rem] font-semibold tracking-[-0.02em] text-ink">Link expirado</h1>
              <p className="mt-3 text-body text-ink-2">
                O link de confirmação do e-mail vale por 7 dias e só para o e-mail atual da conta. Entre e peça outro em Senha e acesso.
              </p>
              <Link href="/entrar" className="btn-primary mt-6 inline-flex w-full justify-center py-3">Ir para entrar</Link>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
