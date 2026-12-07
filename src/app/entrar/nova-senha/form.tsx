"use client";
import { useState, useTransition } from "react";
import Link from "@/components/link";
import { Check, Circle, Eye, EyeOff, KeyRound } from "lucide-react";
import { regrasSenha, validarSenha, SENHA_MAX } from "@/lib/senha";
import { redefinirSenhaAction } from "./actions";

/**
 * "Pedir novo link": encerra a sessão antes (a sessão aberta pelo link continuaria valendo, e o /entrar
 * levaria direto ao app sem mostrar o "Esqueci a senha").
 */
export function PedirNovoLink({ className }: { className?: string }) {
  const [saindo, setSaindo] = useState(false);
  return (
    <button type="button" className={className} disabled={saindo} onClick={async () => {
      setSaindo(true);
      await fetch("/auth/sair", { method: "POST", redirect: "manual" }).catch(() => null);
      window.location.assign("/entrar?esqueci=1");
    }}>{saindo ? "Abrindo…" : "Pedir novo link"}</button>
  );
}

/** Formulário da nova senha (link do e-mail de recuperação ou do convite). */
export function NovaSenhaForm({ email, next, convite }: { email: string; next: string; convite: boolean }) {
  const [senha, setSenha] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [ver, setVer] = useState(false);
  const [erro, setErro] = useState<{ text: string; field?: string; expirou?: boolean } | null>(null);
  const [ok, setOk] = useState(false);
  const [pending, start] = useTransition();
  const regras = regrasSenha(senha);

  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const v = validarSenha(senha, email);
        if (v) return setErro({ text: v, field: "senha" });
        if (senha !== confirmar) return setErro({ text: "As duas senhas não são iguais.", field: "confirmar" });
        setErro(null);
        start(async () => {
          try {
            const r = await redefinirSenhaAction(senha, confirmar);
            if (!r.ok) return setErro({ text: r.error, field: r.field, expirou: r.expirou });
            setOk(true);
            window.location.assign(next);
          } catch {
            setErro({ text: "Sem conexão com o servidor. Verifique a internet e tente de novo." });
          }
        });
      }}
    >
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div>
        <label className="label" htmlFor="nova-senha">Nova senha</label>
        <div className="relative">
          <input id="nova-senha" type={ver ? "text" : "password"} autoComplete="new-password" className="input pr-11" maxLength={SENHA_MAX}
            value={senha} onChange={(e) => { setSenha(e.target.value); setErro(null); }} aria-invalid={erro?.field === "senha"} aria-describedby="senha-regras" required />
          <button type="button" onClick={() => setVer((v) => !v)} className="absolute right-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink"
            aria-label={ver ? "Esconder senha" : "Mostrar senha"} aria-pressed={ver}>
            {ver ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </button>
        </div>
        <ul id="senha-regras" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small" aria-label="Requisitos da senha">
          {regras.map((r) => (
            <li key={r.id} className={`inline-flex items-center gap-1.5 ${r.ok ? "text-brand-700" : "text-muted"}`}>
              {r.ok ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />}
              {r.texto}<span className="sr-only">{r.ok ? " (ok)" : " (falta)"}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <label className="label" htmlFor="confirmar-senha">Repita a senha</label>
        <input id="confirmar-senha" type={ver ? "text" : "password"} autoComplete="new-password" className="input" maxLength={SENHA_MAX}
          value={confirmar} onChange={(e) => { setConfirmar(e.target.value); setErro(null); }} aria-invalid={erro?.field === "confirmar"} required />
      </div>
      {erro && (
        <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-small text-danger-700">
          {erro.text}{erro.expirou && <> <PedirNovoLink className="font-semibold underline" /></>}
        </p>
      )}
      {ok && <p role="status" className="rounded-lg bg-success-50 px-3 py-2 text-small text-success-700">Senha salva. Abrindo o app…</p>}
      <button className="btn-primary w-full py-3" disabled={pending || ok}>
        <KeyRound className="size-4" aria-hidden />{pending || ok ? "Salvando…" : "Salvar senha e continuar"}
      </button>
      {convite && <Link href={next} className="btn-link block text-center">Agora não (entro com o Google)</Link>}
    </form>
  );
}
