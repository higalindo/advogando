import type { Metadata } from "next";
import { Demo } from "@/components/demo/demo";
import { montarDados } from "@/components/demo/dados";
import { hojeEmBrasilia } from "@/components/demo/formato";
import { Breadcrumb, SectionHeader } from "@/components/marketing/section";
import { JsonLd } from "@/components/json-ld";
import { SITE } from "@/lib/site";
import { breadcrumbLd, pageMeta, webPageLd } from "@/lib/seo";

const PATH = "/demonstracao";
const TITLE = "Demonstração: veja o painel funcionando";
const DESCRIPTION = "Navegue pelo painel do Advogando sem criar conta: publicações do DJEN, prazos com a conta, agenda, board, processos, clientes e financeiro, com dados fictícios, no computador e no celular.";

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH });

/**
 * Demonstração navegável do painel, sem conta e sem rede. Página estática (revalidate do layout do site):
 * os dados fictícios são montados aqui, no servidor, com datas relativas ao dia de hoje em Brasília, e seguem
 * para o cliente como props. Como o HTML estático pode ter sido gerado em outro dia, <Demo> confere a data no
 * navegador e refaz os dados se o dia mudou. O que a pessoa faz na demonstração fica só na memória da aba.
 */
export default function DemonstracaoPage() {
  const dados = montarDados(hojeEmBrasilia());
  return (
    <div className="mx-auto max-w-6xl px-4 pb-8 pt-12 sm:pt-16">
      <JsonLd data={[breadcrumbLd([{ name: "Demonstração", path: PATH }]), webPageLd({ name: TITLE, description: DESCRIPTION, path: PATH })]} />
      <Breadcrumb items={[{ href: "/", label: "Início" }, { label: "Demonstração" }]} />
      <SectionHeader
        as="h1"
        size="lg"
        eyebrow="Demonstração"
        title={`Veja o ${SITE.name} funcionando`}
        lead="Um escritório fictício, com publicações, prazos, agenda e financeiro, para você clicar à vontade. Sem cadastro, no computador ou no celular."
        className="mt-10 max-w-3xl"
      />
      <div className="mt-10"><Demo dados={dados} /></div>
    </div>
  );
}
