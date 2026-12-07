import type { Metadata } from "next";
import Link from "@/components/link";
import { KeyRound } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/app/bits";
import { ActionForm } from "@/components/app/action";
import { salvarMeusDados } from "@/app/app/_actions/meus-dados";

export const metadata: Metadata = { title: "Meus dados" };

/** Celular guardado só com dígitos → (11) 91234-5678 para exibir no campo. */
function formatarCelular(v: string) {
  const d = v.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return v;
}

export default async function MeusDadosPage() {
  const { user, profile } = await requireUser();
  const p = (profile ?? {}) as Record<string, unknown>;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const nome = String(p.full_name || meta.full_name || meta.name || "");
  const celular = typeof p.phone === "string" ? formatarCelular(p.phone) : "";
  const roleType = ["advogado", "escritorio", "nao_advogado"].includes(String(p.role_type)) ? String(p.role_type) : "advogado";

  return (
    <div className="mx-auto max-w-[720px]">
      <PageHeader overline="Sua conta" title="Meus dados" sub="Como você aparece para a equipe e como falamos com você." />

      <section className="card p-6" aria-labelledby="dados-t">
        <h2 id="dados-t" className="text-title-3 text-ink">Dados pessoais</h2>
        <ActionForm action={salvarMeusDados} submitLabel="Salvar dados" className="mt-5 space-y-4">
          <div>
            <label htmlFor="md-nome" className="label">Nome completo</label>
            <input id="md-nome" name="fullName" required minLength={2} maxLength={120} defaultValue={nome} autoComplete="name" className="input w-full" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="md-cel" className="label">Celular com DDD</label>
              <input id="md-cel" name="phone" type="tel" inputMode="tel" required defaultValue={celular} autoComplete="tel-national" placeholder="(11) 91234-5678" className="input w-full" />
            </div>
            <div>
              <label htmlFor="md-tipo" className="label">Você é</label>
              <select id="md-tipo" name="roleType" defaultValue={roleType} className="input w-full">
                <option value="advogado">Advogado(a)</option>
                <option value="escritorio">Gestor(a) do escritório</option>
                <option value="nao_advogado">Equipe de apoio (não advogado(a))</option>
              </select>
            </div>
          </div>
        </ActionForm>
      </section>

      <section className="card mt-6 p-6" aria-labelledby="email-t">
        <h2 id="email-t" className="text-title-3 text-ink">E-mail de acesso</h2>
        <p className="mt-1 text-ui text-ink-2">Você entra com <strong className="mono text-ink">{user.email}</strong>.</p>
        <p className="mt-1 text-small text-muted">Por segurança, a troca do e-mail pede confirmação (senha atual e link no novo endereço).</p>
        <Link href="/app/conta/senha#email-t" className="btn-ghost mt-4 inline-flex items-center gap-1.5"><KeyRound size={14} aria-hidden />Trocar e-mail ou senha</Link>
      </section>
    </div>
  );
}
