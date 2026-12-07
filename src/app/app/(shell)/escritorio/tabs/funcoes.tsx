import { funcoesDoEscritorio, funcaoPadrao, defaultFunctionKey, type CustomRoleRow } from "@/lib/permissions";
import { FuncoesToolbar, VerAcessos, type Editavel } from "../funcoes-client";
import type { EscCtx } from "./types";

/** Equipe e acessos › Funções: cartões das funções, "Ver acessos" (gaveta), "Comparar funções" e "Nova função". */
export async function FuncoesTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, perms } = ctx;
  const canEdit = perms.has("funcoes.editar");
  // "Ver o app como esta função": só titular e sócios (o papel real, mesmo já em visualização)
  const realRole = ctx.preview?.realRole ?? ctx.role;
  const podeNavegar = ["owner", "admin"].includes(realRole);
  const souSocio = ctx.role === "owner" || ctx.role === "admin";
  const [rolesRes, membersRes] = await Promise.all([
    supabase.from("office_roles").select("key, name, description, base_role, perms").eq("office_id", office.id),
    supabase.from("office_members").select("*").eq("office_id", office.id),
  ]);
  const membros = (membersRes.data ?? []) as { role: string; function_key?: string | null }[];
  // o titular conta como Sócio(a)
  const conta = (k: string) => membros.filter((m) => (m.role === "owner" ? "socio" : m.function_key || defaultFunctionKey(m.role)) === k).length;
  const funcoes: Editavel[] = funcoesDoEscritorio(rolesRes.error ? [] : ((rolesRes.data ?? []) as CustomRoleRow[]))
    .map((f) => ({
      key: f.key, name: f.name, description: f.description, base: f.base, perms: f.perms, custom: f.custom, overridesPreset: f.overridesPreset,
      membros: conta(f.key), padrao: funcaoPadrao(f.key)?.perms ?? null,
    }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink-2">
          Cada pessoa tem uma função, e a função diz o que ela pode fazer. Ajustes só para uma pessoa ficam em Pessoas › Ajustar acessos.
        </p>
        <FuncoesToolbar funcoes={funcoes} canEdit={canEdit && rolesRes.error === null} />
      </div>
      {rolesRes.error && <p role="status" className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">Funções personalizadas ficam disponíveis após a atualização do banco. Abaixo, as funções padrão.</p>}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {funcoes.map((f) => (
          <li key={f.key} className="card flex flex-col gap-2 p-5 text-sm transition-settle hover:shadow-raised">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-title-3 text-ink">{f.name}</h3>
              {!f.custom && <span className="badge border-line bg-sunken text-ink-2">Padrão</span>}
              {f.overridesPreset && <span className="badge border-info/30 bg-info-50 text-info">ajustada</span>}
              {f.custom && <span className="badge border-brand/30 bg-brand-50 text-brand-700">criada pelo escritório</span>}
            </div>
            <p className="text-small text-muted">{f.description}</p>
            <p className="text-small text-ink-2"><span className="font-mono tabular-nums">{f.membros}</span> {f.membros === 1 ? "pessoa" : "pessoas"}{f.base === "admin" ? " · todos os acessos" : <> · <span className="font-mono tabular-nums">{f.perms.length}</span> acessos</>}</p>
            <div className="mt-auto pt-1">
              <VerAcessos f={f} todas={funcoes} canEdit={canEdit && rolesRes.error === null} navegar={podeNavegar} souSocio={souSocio} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
