"use client";
/**
 * Botões "+ Novo ..." do financeiro, cada um com o seu formulário em modal.
 * Ficam no cliente porque o conteúdo do modal é uma função (não passa de componente de servidor para o cliente).
 */
import type { FinOption } from "@/app/app/_actions/financeiro";
import { EntryForm } from "@/components/app/financeiro/entry-forms";
import { FinModal } from "./modal";
import { ContratoForm, DespesaForm, LevantamentoForm, NovoLancamentoForm } from "./forms";

type Base = { triggerClass?: string; defaultOpen?: boolean; hoje: string };

export function NovoLancamentoModal({ triggerClass, defaultOpen, hoje, podeBaixar, defaultProcess, defaultClient }: Base & {
  podeBaixar: boolean; defaultProcess?: FinOption | null; defaultClient?: FinOption | null;
}) {
  return (
    <FinModal label="Novo lançamento" title="Novo lançamento a receber" triggerClass={triggerClass} defaultOpen={defaultOpen}
      intro="Para valores que não vêm de contrato: consulta, acordo, multa contratual e outros.">
      {(api) => <NovoLancamentoForm api={api} hoje={hoje} podeBaixar={podeBaixar} defaultProcess={defaultProcess} defaultClient={defaultClient} />}
    </FinModal>
  );
}

export function ContaPagarModal({ triggerClass, defaultOpen, hoje, podeBaixar }: Base & { podeBaixar: boolean }) {
  return (
    <FinModal label="Nova conta a pagar" title="Nova conta a pagar" triggerClass={triggerClass} defaultOpen={defaultOpen}
      intro="Aluguel, assinaturas e outras contas do escritório.">
      {() => <EntryForm kind="despesa" hoje={hoje} podeBaixar={podeBaixar} />}
    </FinModal>
  );
}

export function ContratoModal({ triggerClass, defaultOpen, hoje, defaultClient, defaultProcess }: Base & {
  defaultClient?: FinOption | null; defaultProcess?: FinOption | null;
}) {
  return (
    <FinModal label="Novo contrato" title="Novo contrato de honorários" triggerClass={triggerClass} defaultOpen={defaultOpen}
      intro="As parcelas entram em A receber com os vencimentos assim que o contrato é criado.">
      {(api) => <ContratoForm api={api} hoje={hoje} defaultClient={defaultClient} defaultProcess={defaultProcess} />}
    </FinModal>
  );
}

export function DespesaModal({ triggerClass, defaultOpen, hoje, defaultProcess, reembolsoPadrao, podeReembolso = true }: Base & {
  defaultProcess?: FinOption | null; reembolsoPadrao: string; podeReembolso?: boolean;
}) {
  return (
    <FinModal label="Lançar despesa" title="Lançar despesa" triggerClass={triggerClass} defaultOpen={defaultOpen}
      intro={podeReembolso ? "Custas e gastos do processo. Se o escritório adiantou, dá para cobrar o reembolso do cliente." : "Custas e gastos do processo, com o comprovante."}>
      {(api) => <DespesaForm api={api} hoje={hoje} defaultProcess={defaultProcess} reembolsoPadrao={reembolsoPadrao} podeReembolso={podeReembolso} />}
    </FinModal>
  );
}

export function LevantamentoModal({ triggerClass, defaultOpen, hoje, defaultProcess }: Base & { defaultProcess?: FinOption | null }) {
  return (
    <FinModal label="Registrar levantamento" title="Registrar levantamento" triggerClass={triggerClass} defaultOpen={defaultOpen}
      intro="Separa o honorário, as despesas retidas e a parte do cliente.">
      {(api) => <LevantamentoForm api={api} hoje={hoje} defaultProcess={defaultProcess} />}
    </FinModal>
  );
}
