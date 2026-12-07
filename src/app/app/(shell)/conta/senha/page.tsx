import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/app/bits";
import { SenhaForm } from "@/components/app/senha-form";
import { EmailForm } from "@/components/app/email-form";
import { VerificarEmailAviso } from "@/components/app/verificar-email-aviso";
import { exigeSenhaAtual, senhaDescartada } from "@/lib/conta-avisos";
import { emailConfigurado } from "@/lib/email";
import { ConectarGoogle } from "@/components/app/conectar-google";
import { MENSAGEM_VINCULO, motivoValido } from "@/lib/vinculo-google";

export const metadata: Metadata = { title: "Senha e acesso" };

export default async function SenhaPage({ searchParams }: { searchParams: Promise<{ email?: string; google?: string }> }) {
  const [{ user, profile }, sp] = await Promise.all([requireUser(), searchParams]);
  const email = user.email ?? "";
  const provedores = (user.identities ?? []).map((i) => i.provider);
  // Senha conferida no banco (não no user_metadata); a mesma regra das ações de senha e de troca de e-mail.
  const temSenha = await exigeSenhaAtual(user);
  const descartada = senhaDescartada(user);
  const marca = user.user_metadata?.senha_definida_em;
  const definidaEm = temSenha && marca ? new Date(String(marca)) : null;
  const idGoogle = (user.identities ?? []).find((i) => i.provider === "google");
  const emailGoogle = typeof idGoogle?.identity_data?.email === "string" ? idGoogle.identity_data.email : null;
  const vinculo = motivoValido(sp.google) ? MENSAGEM_VINCULO[sp.google] : null;
  const soGoogle = provedores.includes("google") && !temSenha;
  // Verificação não bloqueante: só com a coluna (migração 20261213000100_1); sem ela, não mostra nada.
  const perfil = (profile ?? {}) as Record<string, unknown>;
  const temColuna = "email_verificado_em" in perfil;
  const verificado = temColuna && typeof perfil.email_verificado_em === "string";
  const naoVerificado = temColuna && perfil.email_verificado_em === null;
  const podeEnviar = emailConfigurado();
  const aviso = sp.email === "verificado" ? "E-mail confirmado. Obrigado!"
    : sp.email === "confirmado" ? "Link aberto. Se ainda houver um link no outro endereço, abra-o também; o e-mail muda depois dos dois cliques."
    : null;

  return (
    <div className="mx-auto max-w-[720px]">
      <PageHeader overline="Sua conta" title="Senha e acesso" sub="Você entra com e-mail e senha ou com a sua conta do Google." />
      {aviso && <p role="status" className="mb-6 rounded-lg bg-success-50 px-4 py-3 text-small text-success-700">{aviso}</p>}

      <section className="card p-6" aria-labelledby="senha-t">
        <h2 id="senha-t" className="text-title-3 text-ink">{temSenha ? "Trocar a senha" : "Criar uma senha"}</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">
          {temSenha
            ? `${definidaEm && !Number.isNaN(definidaEm.getTime()) ? `Última troca em ${definidaEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. ` : ""}Para trocar, confirme a senha atual; as sessões em outros aparelhos serão encerradas.`
            : descartada
            ? "Por segurança, a senha antiga desta conta foi descartada. Crie uma nova senha se quiser entrar também com e-mail e senha."
            : "Crie uma senha para entrar também com e-mail e senha, além do Google."}
        </p>
        <div className="mt-5"><SenhaForm email={email} temSenha={temSenha} /></div>
      </section>

      <section className="card mt-6 p-6" aria-labelledby="email-t">
        <h2 id="email-t" className="text-title-3 text-ink">E-mail de acesso</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">
          Hoje você entra com <strong className="mono text-ink">{email}</strong>
          {verificado ? " (confirmado)." : naoVerificado ? " (ainda não confirmado)." : "."}
        </p>
        {naoVerificado && podeEnviar && <div className="mt-4"><VerificarEmailAviso userId={user.id} email={email} variante="cartao" /></div>}
        <p className="mt-3 text-small text-muted">
          {soGoogle
            ? "Você entra com a conta do Google, e o e-mail é o dela. Se trocar aqui, o Advogando passa a usar o novo e-mail na hora; para continuar entrando pelo Google, use uma conta Google com o novo endereço, ou crie uma senha."
            : temSenha
            ? "Para trocar, confirme a senha atual. O e-mail de acesso muda na hora: enviamos um link para confirmar o novo endereço e um aviso de segurança para o atual."
            : "O e-mail de acesso muda na hora: enviamos um link para confirmar o novo endereço e um aviso de segurança para o atual."}
        </p>
        <div className="mt-5"><EmailForm email={email} temSenha={temSenha} /></div>
      </section>

      <section className="card mt-6 p-6" aria-labelledby="formas-t">
        <h2 id="formas-t" className="text-title-3 text-ink">Formas de entrar</h2>
        <p className="mt-1 text-small text-muted">Conecte a conta do Google para entrar com um clique, sem digitar a senha. Pode ser um Google com outro e-mail.</p>
        {vinculo && <p role={vinculo.ok ? "status" : "alert"} className={`mt-4 rounded-lg px-4 py-3 text-small ${vinculo.ok ? "bg-success-50 text-success-700" : "bg-danger-50 text-danger"}`}>{vinculo.texto}</p>}
        <dl className="mt-4 divide-y divide-line border-y border-line text-ui">
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">E-mail</dt><dd className="mono min-w-0 text-right text-ink [overflow-wrap:anywhere]">{email}</dd></div>
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">Google</dt><dd><ConectarGoogle conectado={!!idGoogle} emailGoogle={emailGoogle} podeDesconectar={temSenha && provedores.length > 1} /></dd></div>
          <div className="flex items-center justify-between gap-4 py-3"><dt className="text-ink-2">Senha</dt><dd className={temSenha ? "text-brand-700" : "text-muted"}>{temSenha ? "criada" : descartada ? "descartada por segurança" : "ainda não criada"}</dd></div>
        </dl>
        <p className="mt-4 text-small text-muted">Esqueceu a senha? Saia e, na tela de entrar, clique em Esqueci a senha: enviamos um link para criar outra.</p>
      </section>
    </div>
  );
}
