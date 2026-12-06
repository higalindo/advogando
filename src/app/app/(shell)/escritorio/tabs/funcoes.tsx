import { Check, Minus } from "lucide-react";
import { SectionHeader } from "@/components/app/bits";
import { PERM_GROUPS, PERM_TAG_LABEL, OWNER_ONLY_PERMS, funcoesDoEscritorio, defaultFunctionKey, type CustomRoleRow } from "@/lib/permissions";
import { NewFunctionButton, FunctionActions, FunctionPreview, type Editavel } from "../funcoes-client";
import type { EscCtx } from "./types";

export async function FuncoesTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, perms } = ctx;
  const canEdit = perms.has("funcoes.editar");
  // "Abrir o app como esta função": só titular e sócios (o papel real, mesmo já em visualização)
  const podeNavegar = ["owner", "admin"].includes(ctx.preview?.realRole ?? ctx.role);
  const [rolesRes, membersRes] = await Promise.all([
    supabase.from("office_roles").select("key, name, description, base_role, perms").eq("office_id", office.id),
    supabase.from("office_members").select("*").eq("office_id", office.id),
  ]);
  const membros = (membersRes.data ?? []) as { role: string; function_key?: string | null }[];
  const conta = (k: string) => membros.filter((m) => m.role !== "owner" && (m.function_key || defaultFunctionKey(m.role)) === k).length;
  const funcoes: Editavel[] = funcoesDoEscritorio(rolesRes.error ? [] : ((rolesRes.data ?? []) as CustomRoleRow[]))
    .map((f) => ({ key: f.key, name: f.name, description: f.description, base: f.base, perms: f.perms, custom: f.custom, overridesPreset: f.overridesPreset, membros: conta(f.key) }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink-2">
          Cada pessoa tem uma função. A função diz o que ela pode fazer; ajustes só para uma pessoa ficam em Equipe › Ajustar acessos.
          O titular sempre pode tudo.
        </p>
        {canEdit && rolesRes.error === null && <NewFunctionButton modelos={funcoes} />}
      </div>
      {rolesRes.error && <p role="status" className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">Funções personalizadas ficam disponíveis após a atualização do banco. Abaixo, as funções padrão.</p>}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {funcoes.map((f) => (
          <li key={f.key} className="card flex flex-col gap-2 p-5 text-sm transition-settle hover:shadow-raised">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-title-3 text-ink">{f.name}</h3>
              {f.base === "admin" && <span className="badge border-line bg-sunken text-ink-2">gerencia o escritório</span>}
              {f.overridesPreset && <span className="badge border-info/30 bg-info-50 text-info">ajustada</span>}
              {f.custom && <span className="badge border-brand/30 bg-brand-50 text-brand-700">criada pelo escritório</span>}
            </div>
            <p className="text-small text-muted">{f.description}</p>
            <p className="text-small text-ink-2"><span className="font-mono tabular-nums">{f.membros}</span> {f.membros === 1 ? "pessoa" : "pessoas"} · <span className="font-mono tabular-nums">{f.perms.length}</span> permissões</p>
            <div className="mt-auto flex flex-wrap items-start gap-1 pt-1">
              <FunctionPreview f={f} navegar={podeNavegar} />
              {canEdit && <FunctionActions f={f} todas={funcoes} />}
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="h-comparar">
        <SectionHeader id="h-comparar" title="Comparar funções" count={funcoes.length} voice="Lado a lado, o que cada função libera." />
        <div className="card relative overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">Permissões de cada função</caption>
            <thead className="border-b border-line bg-sunken text-left text-caption font-semibold uppercase tracking-[0.06em] text-muted">
              <tr>
                <th scope="col" className="sticky left-0 bg-sunken px-3 py-2.5">Permissão</th>
                {funcoes.map((f) => <th key={f.key} scope="col" className="px-3 py-2.5 text-center">{f.name}</th>)}
              </tr>
            </thead>
            {PERM_GROUPS.map((g) => (
              <tbody key={g.key} className="divide-y divide-line">
                <tr className="bg-sunken/60"><th scope="rowgroup" colSpan={funcoes.length + 1} className="eyebrow px-3 pb-1.5 pt-4 text-left">{g.label}</th></tr>
                {g.perms.filter((p) => !OWNER_ONLY_PERMS.includes(p.key)).map((p) => (
                  <tr key={p.key}>
                    <th scope="row" className="sticky left-0 h-11 bg-sheet px-3 py-2 text-left font-normal text-ink">
                      {p.label}
                      {p.tags?.map((t) => <span key={t} className={`badge ml-1.5 ${t === "irreversivel" ? "border-danger/30 text-danger" : "border-line text-muted"}`}>{PERM_TAG_LABEL[t]}</span>)}
                    </th>
                    {funcoes.map((f) => {
                      const has = f.perms.includes(p.key);
                      return (
                        <td key={f.key} className="px-3 py-2 text-center">
                          {has ? <Check size={16} className="inline text-brand" aria-label="Sim" role="img" /> : <Minus size={16} className="inline text-muted" aria-label="Não" role="img" />}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <p className="mt-2 text-small text-muted">Começar do zero é sempre só do titular.</p>
      </section>
    </div>
  );
}
