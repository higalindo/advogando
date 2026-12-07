"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { GoogleIcon, retornoPara } from "@/app/entrar/auth-ui";
import { desconectarGoogle, iniciarVinculoGoogle } from "@/app/app/_actions/vinculo-google";
import { confirmar } from "@/components/app/confirmar";

/**
 * Formas de entrar › Google: conectar (linkIdentity, volta por /auth/callback com o selo do vínculo) ou desconectar.
 * Desconectar só aparece com senha criada (o servidor confere de novo).
 */
export function ConectarGoogle({ conectado, emailGoogle, podeDesconectar }: { conectado: boolean; emailGoogle: string | null; podeDesconectar: boolean }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [indo, setIndo] = useState(false);
  const router = useRouter();

  function conectar() {
    setErro(null);
    start(async () => {
      const r = await iniciarVinculoGoogle();
      if (!r.ok) return setErro(r.error);
      setIndo(true);
      try {
        const { error } = await createClient().auth.linkIdentity({ provider: "google", options: { redirectTo: retornoPara("/app/conta/senha") } });
        if (error) {
          setIndo(false);
          setErro(/manual.?linking/i.test(error.message)
            ? "A conexão de contas do Google ainda não está liberada. Tente mais tarde ou fale com o suporte."
            : "Não foi possível abrir o Google. Tente de novo.");
        }
      } catch {
        setIndo(false);
        setErro("Sem conexão. Confira sua internet e tente de novo.");
      }
    });
  }

  async function desconectar() {
    if (!(await confirmar("Desconectar a conta do Google? Você continua entrando com e-mail e senha."))) return;
    setErro(null);
    start(async () => {
      const r = await desconectarGoogle();
      if (!r.ok) return setErro(r.error);
      router.replace("/app/conta/senha?google=desconectado#formas-t");
      router.refresh();
    });
  }

  const ocupado = pending || indo;
  return (
    <div className="flex flex-col items-end gap-1.5 text-right">
      {conectado ? (
        <>
          <span className="text-brand-700">conectado{emailGoogle ? <> · <span className="mono text-ink-2">{emailGoogle}</span></> : null}</span>
          {podeDesconectar && (
            <button type="button" onClick={desconectar} disabled={ocupado} className="text-small text-muted underline underline-offset-2 hover:text-ink disabled:opacity-60">
              {pending ? "Desconectando…" : "Desconectar"}
            </button>
          )}
        </>
      ) : (
        <button type="button" onClick={conectar} disabled={ocupado} className="btn-ghost inline-flex items-center gap-2">
          {ocupado ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <GoogleIcon />}
          {ocupado ? "Abrindo o Google…" : "Conectar conta Google"}
        </button>
      )}
      {erro && <p role="alert" className="max-w-[40ch] text-small text-danger">{erro}</p>}
    </div>
  );
}
