"use client";
import { useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Plus } from "lucide-react";
import type { FinOption } from "@/app/app/_actions/financeiro";
import { EntryForm } from "@/components/app/financeiro/entry-forms";
import { ContractForm, LevantamentoForm } from "@/components/app/financeiro/process-forms";
import { Modal } from "../_components/modal";
import { MenuSuspenso } from "../_components/menu";

type Qual = "contrato" | "receber" | "levantamento" | null;

const TITULO: Record<Exclude<Qual, null>, { t: string; sub: string }> = {
  contrato: { t: "Novo contrato de honorários", sub: "As parcelas entram em A receber, cada uma com o seu vencimento." },
  receber: { t: "Novo valor a receber", sub: "Para o que não vem de contrato: consulta, acordo, multa ou outro valor." },
  levantamento: { t: "Registrar levantamento", sub: "Dinheiro de alvará, RPV ou precatório que entrou na conta: separa honorário, despesas e a parte do cliente." },
};

/**
 * "+ Novo lançamento" na aba Financeiro da ficha: contrato de honorários, valor a receber ou levantamento,
 * em janela, já com este cliente (e com o processo, quando ele tem um só). Ao fechar, a ficha se atualiza.
 */
export function NovoLancamentoCliente({ cliente, processo, hoje, podeBaixar, podeLancar, podeContratos }: {
  cliente: FinOption; processo: FinOption | null; hoje: string; podeBaixar: boolean;
  /** Valor a receber (fin.lancar). */
  podeLancar: boolean;
  /** Contrato de honorários e levantamento (fin.contratos). */
  podeContratos: boolean;
}) {
  const router = useRouter();
  const [qual, setQual] = useState<Qual>(null);
  const fechar = () => { setQual(null); router.refresh(); };
  return (
    <>
      <MenuSuspenso label="Novo lançamento" className="btn-primary inline-flex items-center gap-1.5"
        trigger={<><Plus size={16} aria-hidden />Novo lançamento</>}
        items={[
          ...(podeContratos ? [{ key: "contrato", label: "Contrato de honorários", onSelect: () => setQual("contrato") }] : []),
          ...(podeLancar ? [{ key: "receber", label: "Valor a receber", onSelect: () => setQual("receber") }] : []),
          ...(podeContratos ? [{ key: "levantamento", label: "Levantamento (alvará, RPV, precatório)", onSelect: () => setQual("levantamento") }] : []),
        ]} />
      <Modal open={qual !== null} onClose={fechar} title={qual ? TITULO[qual].t : ""} sub={qual ? TITULO[qual].sub : undefined} wide>
        {() => qual === "contrato" ? <ContractForm hoje={hoje} defaultClient={cliente} />
          : qual === "receber" ? <EntryForm kind="receita" hoje={hoje} defaultClient={cliente} defaultProcess={processo} podeBaixar={podeBaixar} />
          : qual === "levantamento" ? <LevantamentoForm hoje={hoje} defaultProcess={processo} />
          : null}
      </Modal>
    </>
  );
}
