/**
 * O que entra na exportação (item 127): tabelas, colunas e permissão para ver cada área.
 * Usado pela rota /api/export e pela parte Exportar. Sem dependências de servidor.
 * Nada de IDs de cobrança, tokens ou dados de outras contas.
 */
import type { Perm } from "@/lib/permissions";

export type ExportTable =
  | "clients" | "processes" | "process_parties" | "publications" | "deadlines" | "events" | "tasks"
  | "financial_entries" | "fin_payments" | "fin_contracts" | "fin_expenses" | "fin_levantamentos";

export type ExportSpec = {
  label: string;
  /** nome do arquivo no pacote, sem extensão */
  file: string;
  /** colunas lidas do banco (inclui ids para ligar as tabelas no dados.json) */
  select: string;
  /**
   * Colunas de migrações recentes, lidas junto com `select`. Se o banco ainda não as tem, a rota lê só `select`
   * (a exportação não perde a tabela inteira) e essas colunas saem vazias.
   */
  selectNovas?: string;
  /** colunas da planilha; "cliente", "processo" e "titulo" são preenchidas pela rota */
  csv: string[];
  /** tabelas usadas para preencher "cliente", "processo" e "titulo" */
  needs: ExportTable[];
  /** permissão para ver esta área (além de "dados.exportar") */
  perm?: Perm;
};

export const EXPORT_TABLES: ExportTable[] = [
  "clients", "processes", "process_parties", "publications", "deadlines", "events", "tasks",
  "financial_entries", "fin_payments", "fin_contracts", "fin_expenses", "fin_levantamentos",
];

export const EXPORT_SPECS: Record<ExportTable, ExportSpec> = {
  clients: {
    label: "Clientes", file: "clientes", perm: "cliente.ver", needs: [],
    select: "id, name, document, email, phone, notes, created_at",
    csv: ["name", "document", "email", "phone", "notes", "created_at"],
  },
  processes: {
    label: "Processos", file: "processos", needs: ["clients"],
    select: "id, numero_mask, tribunal, classe, orgao, polo, status, notes, client_id, created_at",
    csv: ["numero_mask", "cliente", "tribunal", "classe", "orgao", "polo", "status", "notes", "created_at"],
  },
  process_parties: {
    label: "Partes", file: "partes", perm: "cliente.ver", needs: ["processes", "clients"],
    select: "id, nome, polo, documento, process_id, client_id, created_at",
    csv: ["processo", "nome", "polo", "documento", "cliente", "created_at"],
  },
  publications: {
    label: "Publicações", file: "publicacoes", perm: "pub.ver", needs: ["processes"],
    select: "id, data_disponibilizacao, tribunal, orgao, numero_processo_mask, tipo_comunicacao, ai_title, ai_summary, status, texto, process_id, created_at",
    csv: ["data_disponibilizacao", "tribunal", "orgao", "numero_processo_mask", "tipo_comunicacao", "ai_title", "ai_summary", "status", "texto"],
  },
  deadlines: {
    label: "Prazos", file: "prazos", needs: ["processes"],
    select: "id, title, prazo_dias, contagem, em_dobro, data_inicio, data_fim, meta_interna, status, fundamento, conferido_tribunal, confirmed_at, done_at, process_id, publication_id, created_at",
    // Prazo agendado automaticamente e a revisão dele (migração 20261217000100_1)
    selectNovas: "auto_agendado, revisado_em",
    csv: ["processo", "title", "prazo_dias", "contagem", "em_dobro", "data_inicio", "data_fim", "meta_interna", "status", "fundamento", "conferido_tribunal", "confirmed_at", "auto_agendado", "revisado_em", "done_at"],
  },
  events: {
    label: "Agenda", file: "agenda", needs: ["processes"],
    select: "id, title, kind, starts_at, ends_at, all_day, provisional, description, process_id, deadline_id, created_at",
    csv: ["starts_at", "ends_at", "all_day", "title", "kind", "processo", "provisional", "description"],
  },
  tasks: {
    label: "Tarefas", file: "tarefas", needs: ["processes"],
    select: "id, title, description, col, due_date, priority, process_id, deadline_id, created_at",
    csv: ["title", "col", "due_date", "priority", "processo", "description", "created_at"],
  },
  financial_entries: {
    label: "Financeiro: lançamentos", file: "financeiro-lancamentos", perm: "fin.ver", needs: ["clients", "processes"],
    select: "id, kind, tipo, description, category, amount_cents, paid_cents, open_cents, status, due_date, paid_at, canceled_at, client_id, process_id, created_at",
    csv: ["kind", "tipo", "description", "category", "cliente", "processo", "amount_cents", "paid_cents", "open_cents", "status", "due_date", "paid_at", "canceled_at", "created_at"],
  },
  fin_payments: {
    label: "Financeiro: pagamentos recebidos", file: "financeiro-pagamentos", perm: "fin.ver", needs: ["financial_entries"],
    select: "id, entry_id, amount_cents, paid_on, method, notes, receipt_no, receipt_seq, created_at",
    csv: ["paid_on", "titulo", "amount_cents", "method", "receipt_seq", "receipt_no", "notes"],
  },
  fin_contracts: {
    label: "Financeiro: contratos de honorários", file: "financeiro-contratos", perm: "fin.ver", needs: ["clients", "processes"],
    select: "id, kind, description, total_cents, installments, monthly_cents, first_due, due_day, end_date, success_pct, status, notes, client_id, process_id, created_at",
    csv: ["description", "cliente", "processo", "kind", "total_cents", "installments", "monthly_cents", "first_due", "due_day", "end_date", "success_pct", "status", "notes"],
  },
  fin_expenses: {
    label: "Financeiro: despesas", file: "financeiro-despesas", perm: "fin.ver", needs: ["clients", "processes"],
    select: "id, description, category, amount_cents, spent_on, paid_by, reimbursable, client_id, process_id, created_at",
    csv: ["spent_on", "description", "category", "cliente", "processo", "amount_cents", "paid_by", "reimbursable"],
  },
  fin_levantamentos: {
    label: "Financeiro: levantamentos", file: "financeiro-levantamentos", perm: "fin.ver", needs: ["clients", "processes"],
    select: "id, kind, received_on, gross_cents, fee_cents, expenses_cents, client_cents, transfer_status, transferred_on, notes, client_id, process_id, created_at",
    csv: ["received_on", "kind", "cliente", "processo", "gross_cents", "fee_cents", "expenses_cents", "client_cents", "transfer_status", "transferred_on", "notes"],
  },
};
