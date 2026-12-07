"use client";
import { useState, useTransition } from "react";
import { Mail } from "lucide-react";
import { trocarEmailAction } from "@/app/app/_actions/conta-email";
import { conferirEmails, emailOk, normalizarEmail, sugestaoEmail } from "@/lib/cadastro";
import { SENHA_MAX } from "@/lib/senha";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/app/entrar/turnstile";

type Campo = "novo" | "confirmar" | "atual";

/**
 * Formulário de troca do e-mail de acesso (Senha e acesso). Contas com senha confirmam a senha atual.
 * Acessibilidade: o erro de um campo aparece junto dele (id próprio, ligado por aria-describedby); erros gerais
 * ficam no alerta abaixo dos campos. A dica do novo e-mail é um único <p aria-live> fixo (só o texto muda).
 */
export function EmailForm({ email, temSenha }: { email: string; temSenha: boolean }) {
  const [novo, setNovo] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [atual, setAtual] = useState("");
  const [erro, setErro] = useState<{ text: string; field?: Campo } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const precisaCaptcha = temSenha && !!TURNSTILE_SITE_KEY;
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const dica = sugestaoEmail(novo);

  const erroDe = (campo: Campo) => (erro?.field === campo ? erro.text : null);
  const descrito = (campo: Campo, ...outros: string[]) => [...outros, erroDe(campo) ? `${campo}-email-erro` : ""].filter(Boolean).join(" ") || undefined;
  const erroCampo = (campo: Campo) => {
    const t = erroDe(campo);
    return t ? <p id={`${campo}-email-erro`} className="mt-1 text-small text-danger-700">{t}</p> : null;
  };

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setOk(null);
        const limpo = normalizarEmail(novo);
        if (!emailOk(limpo)) return setErro({ text: "Confira o novo e-mail.", field: "novo" });
        if (limpo === normalizarEmail(email)) return setErro({ text: "Este já é o seu e-mail de acesso.", field: "novo" });
        const difere = conferirEmails(novo, confirmar);
        if (difere) return setErro({ text: difere, field: "confirmar" });
        if (temSenha && !atual) return setErro({ text: "Digite a sua senha atual.", field: "atual" });
        if (precisaCaptcha && !captcha) return setErro({ text: "Confirme a verificação anti-robô." });
        const token = precisaCaptcha ? captcha ?? undefined : undefined;
        if (precisaCaptcha) setCaptchaReset((n) => n + 1);
        setErro(null);
        start(async () => {
          try {
            const r = await trocarEmailAction(limpo, confirmar, temSenha ? atual : undefined, token);
            if (!r.ok) return setErro({ text: r.error, field: r.field });
            setNovo(""); setConfirmar(""); setAtual("");
            setOk(r.imediato
              ? `Pronto: o seu e-mail de acesso agora é ${r.novo}. Enviamos um link para confirmar o novo endereço e um aviso de segurança para o antigo. Recarregue a página para ver a mudança.`
              : `Enviamos um link para ${r.novo}. O e-mail só muda depois que você clicar nele (se chegar um link também no endereço atual, abra os dois).`);
          } catch {
            setErro({ text: "Sem conexão com o servidor. Verifique a internet e tente de novo." });
          }
        });
      }}
    >
      <div>
        <label className="label" htmlFor="novo-email">Novo e-mail</label>
        <input id="novo-email" type="email" autoComplete="email" className="input" maxLength={160} value={novo}
          onChange={(e) => { setNovo(e.target.value); setErro(null); }} aria-invalid={erro?.field === "novo"} aria-describedby={descrito("novo", "novo-email-dica")} />
        {erroCampo("novo")}
        <p id="novo-email-dica" className="hint" aria-live="polite">
          {dica
            ? <>Você quis dizer <button type="button" className="font-semibold text-ink underline" onClick={() => setNovo(dica)}>{dica}</button>?</>
            : "Use um endereço que você acessa: é por ele que você entra e recupera a senha."}
        </p>
      </div>
      <div>
        <label className="label" htmlFor="confirmar-email">Confirme o novo e-mail</label>
        <input id="confirmar-email" type="email" autoComplete="off" className="input" maxLength={160} value={confirmar}
          onChange={(e) => { setConfirmar(e.target.value); setErro(null); }} aria-invalid={erro?.field === "confirmar"} aria-describedby={descrito("confirmar")} />
        {erroCampo("confirmar")}
      </div>
      {temSenha && (
        <div>
          <label className="label" htmlFor="email-senha-atual">Senha atual</label>
          <input id="email-senha-atual" type="password" autoComplete="current-password" className="input" maxLength={SENHA_MAX} value={atual}
            onChange={(e) => { setAtual(e.target.value); setErro(null); }} aria-invalid={erro?.field === "atual"} aria-describedby={descrito("atual")} />
          {erroCampo("atual")}
        </div>
      )}
      {precisaCaptcha && <Turnstile onToken={setCaptcha} resetKey={captchaReset} onError={() => setErro({ text: "A verificação anti-robô não carregou. Recarregue a página." })} />}
      {erro && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-small text-danger-700">{erro.field ? "Confira o campo indicado: " : ""}{erro.text}</p>}
      {ok && <p role="status" className="rounded-lg bg-success-50 px-3 py-2 text-small text-success-700">{ok}</p>}
      <button className="btn-primary" disabled={pending}>
        <Mail className="size-4" aria-hidden />{pending ? "Enviando…" : "Trocar e-mail"}
      </button>
    </form>
  );
}
