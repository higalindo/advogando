import type { Metadata } from "next";
import Link from "next/link";
import { requireOffice } from "@/lib/auth";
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
import { FluxosTab } from "./tabs/fluxos";
import { RegrasCaixaTab } from "./tabs/regras-caixa";
import type { EscCtx, EscSearch } from "./tabs/types";

export const metadata: Metadata = { title: "Escritório" };
// "Buscar agora" (syncOabNowAction) roda o sync do DJEN dentro da requisição e pode levar dezenas de segundos.
export const maxDuration = 300;

type Aba = { key: string; label: string; perm?: Perm; owner?: boolean };
/** Áreas do escritório, na ordem da barra. A chave é o valor de `?aba=` (Equipe e acessos é a padrão, sem parâmetro). */
const ABAS: Aba[] = [
  { key: "equipe", label: "Equipe e acessos" },
  { key: "plano", label: "Plano", perm: "plano.ver" },
  { key: "captura", label: "Captura" },
  { key: "resumos-ia", label: "IA" },
  { key: "regras-caixa", label: "Regras da caixa", perm: "caixa.regras" },
  { key: "importacao", label: "Importação", perm: "dados.importar" },
  { key: "auditoria", label: "Trilha de auditoria", perm: "auditoria.ver" },
  { key: "primeiros-passos", label: "Primeiros passos" },
  { key: "fluxos", label: "Fluxos de trabalho" },
  { key: "preferencias", label: "Preferências" },
  { key: "indique", label: "Indique um colega" },
  { key: "exportar", label: "Exportar", perm: "dados.exportar" },
  { key: "comecar-do-zero", label: "Começar do zero", owner: true },
];

/** Nomes antigos (`?parte=` e `?tab=`) que ainda chegam por links salvos e por outras telas. */
const LEGADO: Record<string, string> = { ia: "resumos-ia", passos: "primeiros-passos", zerar: "comecar-do-zero", funcoes: "equipe" };

const hrefAba = (key: string) => (key === "equipe" ? "/app/escritorio" : `/app/escritorio?aba=${key}`);

/**
 * Escritório. A área aberta vem de `?aba=`; a sub-área de Equipe e acessos, de `?parte=funcoes`.
 * Aceita os links antigos (`?parte=captura`, `?tab=plano`, `?parte=ia`…).
 * Áreas sem permissão não aparecem; o servidor confere de novo em cada ação.
 */
export default async function Escritorio({ searchParams }: { searchParams: Promise<EscSearch> }) {
  const sp = await searchParams;
  const base = await requireOffice();
  const perms = await permsFor(base);
  const ctx: EscCtx = { ...base, perms };
  const { office, role } = ctx;

  const visiveis = ABAS.filter((p) => (!p.perm || perms.has(p.perm)) && (!p.owner || role === "owner"));
  const legado = sp.parte ?? sp.tab;
  const pedida = sp.aba ?? (legado ? LEGADO[legado] ?? legado : undefined);
  const atual = visiveis.find((p) => p.key === pedida)?.key ?? visiveis[0]?.key ?? "equipe";
  // Equipe e acessos: Pessoas | Funções
  const verPessoas = perms.has("equipe.ver");
  const parte = legado === "funcoes" || !verPessoas ? "funcoes" : "pessoas";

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
    funcao = (nome ?? (role === "admin" ? "Sócio(a)" : "Equipe")).toLowerCase();
  }
  const sub = <>{[office.name, office.city].filter(Boolean).join(", ")}<span className="text-muted"> · você: {funcao}</span></>;

  const subAbas: [string, string, string][] = [
    ...(verPessoas ? [["pessoas", "Pessoas", "/app/escritorio"] as [string, string, string]] : []),
    ["funcoes", "Funções", "/app/escritorio?parte=funcoes"],
  ];

  return (
    <>
      <PageHeader title="Escritório" sub={sub}>
        {perms.has("preferencias.editar") && <OfficeHeaderEdit name={office.name} city={office.city ?? ""} />}
      </PageHeader>
      <EscritorioTabs current={atual} tabs={visiveis.map((p) => [p.key, p.label, hrefAba(p.key)] as [string, string, string])} />
      {atual === "equipe" && (
        <>
          <nav aria-label="Partes de Equipe e acessos" data-abas="linha" className="-mt-2 mb-5 flex gap-5 border-b border-line">
            {subAbas.map(([k, label, href]) => (
              <Link key={k} href={href} scroll={false} aria-current={parte === k ? "page" : undefined}
                className={`-mb-px border-b-2 px-0.5 pb-2 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${parte === k ? "border-brand text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
                {label}
              </Link>
            ))}
          </nav>
          {parte === "pessoas" ? <EquipeTab ctx={ctx} convidar={sp.convidar === "1"} /> : <FuncoesTab ctx={ctx} />}
        </>
      )}
      {atual === "plano" && <PlanoTab ctx={ctx} semTeste={!!sp.semteste} />}
      {atual === "captura" && <CapturaTab ctx={ctx} />}
      {atual === "resumos-ia" && <IaTab ctx={ctx} />}
      {atual === "regras-caixa" && <RegrasCaixaTab ctx={ctx} />}
      {atual === "importacao" && <ImportacaoTab ctx={ctx} />}
      {atual === "auditoria" && <AuditoriaTab ctx={ctx} sp={sp} />}
      {atual === "primeiros-passos" && <PassosTab ctx={ctx} />}
      {atual === "fluxos" && <FluxosTab ctx={ctx} />}
      {atual === "preferencias" && <PreferenciasTab ctx={ctx} />}
      {atual === "indique" && <IndiqueTab ctx={ctx} />}
      {atual === "exportar" && <ExportarTab ctx={ctx} />}
      {atual === "comecar-do-zero" && <ZerarTab ctx={ctx} />}
    </>
  );
}
