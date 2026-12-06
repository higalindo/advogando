"use client";
import { useState, useTransition } from "react";
import { Check, Circle, Eye, EyeOff, KeyRound } from "lucide-react";
import { definirSenhaAction } from "@/app/app/_actions/senha";
import { regrasSenha, validarSenha, SENHA_MAX } from "@/lib/senha";

/** Formulário de criar/trocar senha (perfil e primeiro acesso). */
export function SenhaForm({ email, temSenha, onPronto, textoBotao }: {
  email: string; temSenha: boolean; onPronto?: () => void; textoBotao?: string;
}) {
  const [senha, setSenha] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [ver, setVer] = useState(false);
  const [erro, setErro] = useState<{ text: string; field?: string } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const regras = regrasSenha(senha);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setOk(null);
        const v = validarSenha(senha, email);
        if (v) return setErro({ text: v, field: "senha" });
        if (senha !== confirmar) return setErro({ text: "As duas senhas não são iguais.", field: "confirmar" });
        setErro(null);
        start(async () => {
          const r = await definirSenhaAction(senha, confirmar);
          if (!r.ok) return setErro({ text: r.error, field: r.field });
          setSenha(""); setConfirmar("");
          setOk(r.criada ? "Senha criada. Agora você também pode entrar com e-mail e senha." : "Senha trocada.");
          onPronto?.();
        });
      }}
    >
      {/* Para gerenciadores de senha associarem a senha ao e-mail certo. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div>
        <label className="label" htmlFor="nova-senha">{temSenha ? "Nova senha" : "Crie uma senha"}</label>
        <div className="relative">
          <input id="nova-senha" type={ver ? "text" : "password"} autoComplete="new-password" className="input pr-11" maxLength={SENHA_MAX}
            value={senha} onChange={(e) => { setSenha(e.target.value); setErro(null); }}
            aria-invalid={erro?.field === "senha"} aria-describedby="senha-regras" required />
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
          value={confirmar} onChange={(e) => { setConfirmar(e.target.value); setErro(null); }}
          aria-invalid={erro?.field === "confirmar"} required />
      </div>
      {erro && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-small text-danger-700">{erro.text}</p>}
      {ok && <p role="status" className="rounded-lg bg-success-50 px-3 py-2 text-small text-success-700">{ok}</p>}
      <button className="btn-primary" disabled={pending}>
        <KeyRound className="size-4" aria-hidden />{pending ? "Salvando…" : textoBotao ?? (temSenha ? "Trocar senha" : "Criar senha")}
      </button>
    </form>
  );
}
