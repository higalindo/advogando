"use client";
import { useEffect, useState, useTransition } from "react";
import { X } from "lucide-react";
import { reenviarVerificacaoAction } from "@/app/app/_actions/conta-email";

const DISPENSADO_PREFIXO = "adv-verificar-email-dispensado";

/** Chave do "dispensado" por conta e por e-mail: trocar o e-mail (ou entrar com outra conta) mostra o aviso de novo. */
function chaveDispensado(userId: string, email: string) {
  let h = 5381;
  for (const c of email.trim().toLowerCase()) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `${DISPENSADO_PREFIXO}:${userId}:${h.toString(36)}`;
}

/**
 * Aviso discreto "Confirme seu e-mail" (não bloqueia nada). Some ao dispensar (neste aparelho, por 7 dias, para esta
 * conta e este e-mail) ou quando o e-mail é verificado. variante "faixa": topo do app; "cartao": tela Senha e acesso
 * (não dispensável). Só aparece com o envio de e-mails configurado (RESEND_API_KEY): o texto não afirma que um link
 * já foi enviado (membro convidado, por exemplo, não recebe as boas-vindas), só oferece o envio.
 */
export function VerificarEmailAviso({ userId, email, variante = "faixa" }: { userId: string; email: string; variante?: "faixa" | "cartao" }) {
  const [oculto, setOculto] = useState(variante === "faixa");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [pending, start] = useTransition();
  const chave = chaveDispensado(userId, email);

  useEffect(() => {
    if (variante !== "faixa") return;
    try {
      const em = Number(localStorage.getItem(chave) ?? 0);
      setOculto(Number.isFinite(em) && em > 0 && Date.now() - em < 7 * 24 * 3600_000);
    } catch { setOculto(false); }
  }, [variante, chave]);

  if (oculto) return null;

  const enviar = () => start(async () => {
    try {
      const r = await reenviarVerificacaoAction();
      if (!r.ok) return setMsg({ tipo: "erro", texto: r.error });
      setMsg({ tipo: "ok", texto: r.jaVerificado ? "Seu e-mail já está confirmado." : `Enviamos o link para ${email}. Confira também o spam.` });
    } catch {
      setMsg({ tipo: "erro", texto: "Sem conexão com o servidor. Tente de novo." });
    }
  });

  const botao = (
    <button type="button" onClick={enviar} disabled={pending} className="font-semibold underline underline-offset-2 disabled:opacity-60">
      {pending ? "Enviando…" : "Enviar o link de confirmação"}
    </button>
  );

  if (variante === "cartao") {
    return (
      <div className="rounded-lg border border-line bg-sunken px-4 py-3 text-small text-ink-2">
        <p className="[overflow-wrap:anywhere]"><strong className="text-ink">Confirme seu e-mail.</strong> Não bloqueia nada, mas ajuda a proteger a conta. O link chega em {email}. {botao}</p>
        <p role="status" className={`mt-1 empty:hidden ${msg?.tipo === "erro" ? "text-danger" : "text-brand-700"}`}>{msg?.texto ?? ""}</p>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center gap-3 border-b border-line bg-sunken px-4 py-2 text-small text-ink-2">
      <p className="min-w-0 [overflow-wrap:anywhere]">
        <strong className="text-ink">Confirme seu e-mail</strong> ({email}) para proteger a conta. {botao}
        <span role="status" className={`ml-2 empty:hidden ${msg?.tipo === "erro" ? "text-danger" : "text-brand-700"}`}>{msg?.texto ?? ""}</span>
      </p>
      <button type="button" aria-label="Dispensar o aviso" className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-canvas hover:text-ink"
        onClick={() => { try { localStorage.setItem(chave, String(Date.now())); } catch { /* ok */ } setOculto(true); }}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
