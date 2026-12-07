/**
 * Composição do total da calculadora judicial (para a barra colorida na tela e no PDF).
 * Pura: usada pelo cliente (calculadora.tsx) e pelo PDF (calculo-pdf.ts), testada em tests/calculo-pdf.test.ts.
 */
import type { EntradaCalculo, ResultadoCalculo } from "@/lib/calculo-judicial";

export type ParteTotal = {
  chave: "principal" | "correcao" | "juros" | "multa" | "honorarios" | "pagamentos";
  rotulo: string;
  valor: number;
  /** Cor da marca (hex), a mesma na tela e no PDF. */
  cor: string;
  /** Fração do total bruto (só partes positivas; pagamentos fora da barra). */
  fracao: number;
};

export const CORES_TOTAL: Record<ParteTotal["chave"], string> = {
  principal: "#0a7d70",
  correcao: "#0e9f8e",
  juros: "#b54708",
  multa: "#7c3aed",
  honorarios: "#2563eb",
  pagamentos: "#b42318",
};

export function composicaoTotal(e: Pick<EntradaCalculo, "multaPct" | "honorariosPct">, r: ResultadoCalculo): ParteTotal[] {
  const correcao = r.corrigido - r.principal;
  const base: Omit<ParteTotal, "fracao" | "cor">[] = [
    { chave: "principal", rotulo: "Principal", valor: r.principal },
    { chave: "correcao", rotulo: correcao < 0 ? "Deflação" : "Correção monetária", valor: correcao },
    { chave: "juros", rotulo: "Juros de mora", valor: r.juros },
    ...(Number(e.multaPct) ? [{ chave: "multa" as const, rotulo: "Multa", valor: r.multa }] : []),
    ...(Number(e.honorariosPct) ? [{ chave: "honorarios" as const, rotulo: "Honorários", valor: r.honorarios }] : []),
    ...(r.pagamentos ? [{ chave: "pagamentos" as const, rotulo: "Pagamentos abatidos", valor: -Math.abs(r.pagamentos) }] : []),
  ];
  const positivos = base.filter((p) => p.chave !== "pagamentos" && p.valor > 0).reduce((s, p) => s + p.valor, 0);
  return base.map((p) => ({
    ...p,
    cor: CORES_TOTAL[p.chave],
    fracao: p.chave !== "pagamentos" && p.valor > 0 && positivos > 0 ? p.valor / positivos : 0,
  }));
}
