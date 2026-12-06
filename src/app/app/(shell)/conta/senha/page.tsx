import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/app/bits";
import { SenhaForm } from "@/components/app/senha-form";

export const metadata: Metadata = { title: "Senha e acesso" };

export default async function SenhaPage() {
  const { user } = await requireUser();
  const email = user.email ?? "";
  const provedores = (user.identities ?? []).map((i) => i.provider);
  const temSenha = !!user.user_metadata?.senha_definida_em;
  const definidaEm = temSenha ? new Date(String(user.user_metadata.senha_definida_em)) : null;

  return (
    <div className="mx-auto max-w-[720px]">
      <PageHeader overline="Sua conta" title="Senha e acesso" sub="Crie uma senha para entrar com e-mail e senha, além do código por e-mail e do Google." />

      <section className="card p-6" aria-labelledby="senha-t">
        <h2 id="senha-t" className="text-title-3 text-ink">{temSenha ? "Trocar a senha" : "Criar uma senha"}</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">
          {temSenha && definidaEm
            ? `Última troca em ${definidaEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Para trocar, confirme a senha atual; as sessões em outros aparelhos serão encerradas.`
            : "Opcional: você continua podendo entrar pelo código enviado ao e-mail."}
        </p>
        <div className="mt-5"><SenhaForm email={email} temSenha={temSenha} /></div>
      </section>

      <section className="card mt-6 p-6" aria-labelledby="formas-t">
        <h2 id="formas-t" className="text-title-3 text-ink">Formas de entrar</h2>
        <dl className="mt-4 divide-y divide-line border-y border-line text-ui">
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">E-mail</dt><dd className="mono text-ink">{email}</dd></div>
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">Código por e-mail</dt><dd className="text-brand-700">sempre disponível</dd></div>
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">Google</dt><dd className={provedores.includes("google") ? "text-brand-700" : "text-muted"}>{provedores.includes("google") ? "conectado" : "não usado"}</dd></div>
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">Senha</dt><dd className={temSenha ? "text-brand-700" : "text-muted"}>{temSenha ? "criada" : "ainda não criada"}</dd></div>
        </dl>
        <p className="mt-4 text-small text-muted">Esqueceu a senha? Saia, entre pelo código enviado ao seu e-mail e crie uma nova aqui.</p>
      </section>
    </div>
  );
}
