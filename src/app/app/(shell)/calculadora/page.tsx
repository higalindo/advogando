import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { PageHeader } from "@/components/app/bits";
import { AVISO_GERAL } from "@/lib/calculo-judicial";
import { Calculadora } from "./calculadora";

export const metadata: Metadata = { title: "Calculadora judicial" };

/** Data de hoje em Brasília (AAAA-MM-DD). */
function hojeBrasilia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/**
 * Calculadora de atualização de débitos judiciais. Ferramenta de consulta: não grava nada no banco
 * (o último cálculo fica só no navegador), então qualquer pessoa do escritório pode usar.
 */
export default async function CalculadoraPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  await requireOffice();
  const sp = await searchParams;
  const referencia = typeof sp.ref === "string" ? sp.ref.slice(0, 120) : "";
  return (
    <div className="mx-auto max-w-5xl">
      <div className="print:hidden">
        <PageHeader
          overline="Ferramentas"
          title="Calculadora judicial"
          sub={<>Atualize débitos com correção monetária (IPCA-E, INPC, IGP-M, IPCA ou Selic), juros de mora, multa e honorários, com memória de cálculo mês a mês. Índices do Banco Central. {AVISO_GERAL}</>}
        />
      </div>
      <Calculadora hoje={hojeBrasilia()} referenciaInicial={referencia} />
    </div>
  );
}
