import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { PLANS } from "@/lib/plans";
import { permsFor, funcaoPadrao, defaultFunctionKey, type Perm } from "@/lib/permissions";
import { PageHeader } from "@/components/app/bits";
import { EscritorioTabs, OfficeHeaderEdit } from "./client";
import { EquipeTab } from "./tabs/equipe";
import { FuncoesTab } from "./tabs/funcoes";
import { PlanoTab } from "./tabs/plano";
import { CapturaTab } from "./tabs/captura";
import { IaTab } from "./tabs/ia";
import { PreferenciasTab } from "./tabs/preferencias";
import { ImportacaoTab } from "./tabs/importacao";
import { AuditoriaTab } from "./tabs/auditoria";
import { ExportarTab } from "./tabs/exportar";
import { IndiqueTab } from "./tabs/indique";
import { ZerarTab } from "./tabs/zerar";
import { PassosTab } from "./tabs/passos";
import type { EscCtx, EscSearch } from "./tabs/types";

export const metadata: Metadata = { title: "Escritório" };
// "Buscar agora" (syncOabNowAction) roda o sync do DJEN dentro da requisição e pode levar dezenas de segundos.
export const maxDuration = 300;

type Parte = { key: string; label: string; perm?: Perm; owner?: boolean };
const PARTES: Parte[] = [
  { key: "equipe", label: "Equipe e acessos", perm: "equipe.ver" },
  { key: "funcoes", label: "Funções" },
  { key: "plano", label: "Plano", perm: "plano.ver" },
  { key: "captura", label: "Captura" },
  { key: "ia", label: "IA" },
  { key: "preferencias", label: "Preferências" },
  { key: "passos", label: "Primeiros passos" },
  { key: "importacao", label: "Importação", perm: "dados.importar" },
  { key: "auditoria", label: "Trilha de auditoria", perm: "auditoria.ver" },
  { key: "indique", label: "Indique um colega" },
  { key: "exportar", label: "Exportar", perm: "dados.exportar" },
  { key: "zerar", label: "Começar do zero", owner: true },
];

/**
 * Escritório. A parte aberta vem de `?parte=` (aceita também o antigo `?tab=`).
 * Partes sem permissão não aparecem; o servidor confere de novo em cada ação.
 */
export default async function Escritorio({ searchParams }: { searchParams: Promise<EscSearch> }) {
  const sp = await searchParams;
  const base = await requireOffice();
  const perms = await permsFor(base);
  const ctx: EscCtx = { ...base, perms };
  const { office, role } = ctx;

  const visiveis = PARTES.filter((p) => (!p.perm || perms.has(p.perm)) && (!p.owner || role === "owner"));
  const pedida = sp.parte ?? sp.tab;
  const atual = visiveis.find((p) => p.key === pedida)?.key ?? visiveis[0]?.key ?? "funcoes";

  // nome da função de quem está logado (para o subtítulo)
  let funcao = role === "owner" ? "titular" : "";
  if (!funcao) {
    const { data: me } = await ctx.supabase.from("office_members").select("*").eq("office_id", office.id).eq("user_id", ctx.user.id).maybeSingle();
    const fk = (me as { function_key?: string | null } | null)?.function_key || defaultFunctionKey(role);
    let nome = funcaoPadrao(fk)?.name ?? null;
    if (!funcaoPadrao(fk)) {
      const { data: r } = await ctx.supabase.from("office_roles").select("name").eq("office_id", office.id).eq("key", fk).maybeSingle();
      nome = (r as { name?: string } | null)?.name ?? null;
    }
    funcao = (nome ?? (role === "admin" ? "Sócia" : "Equipe")).toLowerCase();
  }
  const sub = [office.city, `plano ${PLANS[office.plan].name}`, `você: ${funcao}`].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader title={office.name} sub={sub}>
        {perms.has("preferencias.editar") && <OfficeHeaderEdit name={office.name} city={office.city ?? ""} />}
      </PageHeader>
      <EscritorioTabs current={atual} tabs={visiveis.map((p) => [p.key, p.label] as [string, string])} />
      {atual === "equipe" && <EquipeTab ctx={ctx} />}
      {atual === "funcoes" && <FuncoesTab ctx={ctx} />}
      {atual === "plano" && <PlanoTab ctx={ctx} semTeste={!!sp.semteste} />}
      {atual === "captura" && <CapturaTab ctx={ctx} />}
      {atual === "ia" && <IaTab ctx={ctx} />}
      {atual === "preferencias" && <PreferenciasTab ctx={ctx} />}
      {atual === "passos" && <PassosTab ctx={ctx} />}
      {atual === "importacao" && <ImportacaoTab ctx={ctx} />}
      {atual === "auditoria" && <AuditoriaTab ctx={ctx} sp={sp} />}
      {atual === "indique" && <IndiqueTab ctx={ctx} />}
      {atual === "exportar" && <ExportarTab ctx={ctx} />}
      {atual === "zerar" && <ZerarTab ctx={ctx} />}
    </>
  );
}
