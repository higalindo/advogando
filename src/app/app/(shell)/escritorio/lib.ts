/**
 * Utilidades do Escritório sem dependência de servidor: leitura das configurações estruturadas,
 * próxima conferência do DJEN, textos da trilha de auditoria e áreas do "Começar do zero".
 * Pode ser importado por páginas, componentes cliente e rotas (/api/export).
 */

/* ---------------- Configurações (item 80) ---------------- */

export type AiSettings = { resumo_publicacao: boolean; resumo_processo: boolean };
/** Mesmos valores usados pelo shell (src/app/app/_actions/shell.ts → setDensity). */
export type ProfilePrefs = { densidade: "conforto" | "compacta"; atalhos: boolean };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** IA do escritório. Sem a coluna nova, usa onboarding.ai_disabled (legado). */
export function readAiSettings(office: unknown): AiSettings {
  const o = obj(office);
  const ai = obj(o.ai_settings);
  const legacyOff = !!obj(o.onboarding).ai_disabled;
  return {
    resumo_publicacao: bool(ai.resumo_publicacao, !legacyOff),
    resumo_processo: bool(ai.resumo_processo, true),
  };
}

/** profiles.prefs → valores com padrão. */
export function readProfilePrefs(profile: unknown): ProfilePrefs {
  const p = obj(obj(profile).prefs);
  return {
    densidade: p.densidade === "compacta" ? "compacta" : "conforto",
    atalhos: bool(p.atalhos, true),
  };
}

/* ---------------- Próxima conferência do DJEN (item 77) ---------------- */

// Mesma agenda do vercel.json: dias úteis de hora em hora das 6h às 20h; sábado e domingo às 9h (horário de Brasília, UTC-3).
const BRT_OFFSET_MS = 3 * 3_600_000;
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

function isSlot(brt: Date) {
  const dow = brt.getUTCDay(), h = brt.getUTCHours();
  return dow === 0 || dow === 6 ? h === 9 : h >= 6 && h <= 20;
}

/** Próximo horário de busca automática e frase em linguagem natural ("hoje às 15h", "em 20 minutos", "segunda às 6h"). */
export function proximaConferencia(now = new Date()): { quando: Date; texto: string } {
  const brtNow = new Date(now.getTime() - BRT_OFFSET_MS);
  const c = new Date(brtNow);
  c.setUTCMinutes(0, 0, 0);
  c.setUTCHours(c.getUTCHours() + 1);
  for (let i = 0; i < 24 * 8 && !isSlot(c); i++) c.setUTCHours(c.getUTCHours() + 1);
  const quando = new Date(c.getTime() + BRT_OFFSET_MS);
  const min = Math.round((quando.getTime() - now.getTime()) / 60_000);
  const hora = `${c.getUTCHours()}h`;
  const diaHoje = Date.UTC(brtNow.getUTCFullYear(), brtNow.getUTCMonth(), brtNow.getUTCDate());
  const diaSlot = Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate());
  const dif = Math.round((diaSlot - diaHoje) / 86_400_000);
  let texto: string;
  if (min <= 60) texto = min <= 1 ? "em instantes" : `em ${min} minutos (às ${hora})`;
  else if (dif === 0) texto = `hoje às ${hora}`;
  else if (dif === 1) texto = `amanhã às ${hora}`;
  else texto = `${DIAS[c.getUTCDay()]} às ${hora}`;
  return { quando, texto };
}

/** "há 5 minutos", "há 3 horas", "ontem", "há 4 dias". */
export function haQuanto(ts: string | null | undefined, now = new Date()): string | null {
  if (!ts) return null;
  const ms = now.getTime() - new Date(ts).getTime();
  if (!Number.isFinite(ms)) return null;
  const min = Math.round(ms / 60_000);
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} ${min === 1 ? "minuto" : "minutos"}`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} ${h === 1 ? "hora" : "horas"}`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
}

/* ---------------- Trilha de auditoria (item 82) ---------------- */

export const AUDIT_ACTIONS: Record<string, string> = {
  "office.created": "Criou o escritório",
  "export.requested": "Pediu o arquivo de exportação",
  "office.updated": "Alterou dados do escritório",
  "office.profile": "Corrigiu nome e cidade do escritório",
  "office.meta_dias": "Alterou a meta interna de prazos",
  "office.settings": "Alterou preferências do escritório",
  "office.ai": "Alterou a IA do escritório",
  "office.reset": "Apagou dados do escritório (começar do zero)",
  "publication.read": "Marcou publicação como lida",
  "publication.dismissed": "Marcou publicação sem providência",
  "inbox_rule.created": "Criou regra da caixa",
  "inbox_rule.updated": "Alterou regra da caixa",
  "inbox_rule.deleted": "Excluiu regra da caixa",
  "inbox_rule.toggled": "Ligou ou desligou regra da caixa",
  "inbox_rule.reordered": "Mudou a ordem das regras da caixa",
  "inbox_rule.applied": "Aplicou as regras da caixa às pendentes",
  "inbox_rule.auto": "Regras da caixa aplicadas às publicações que chegaram",
  "inbox_rule.reopened": "Publicação voltou à caixa porque a leitura achou prazo",
  "process.created": "Cadastrou processo",
  "process.updated": "Alterou processo",
  "process.deleted": "Excluiu processo",
  "client.created": "Cadastrou cliente",
  "client.updated": "Alterou cliente",
  "client.deleted": "Excluiu cliente",
  "client.name_watch_on": "Passou a vigiar o nome do cliente no DJEN",
  "client.name_watch_off": "Deixou de vigiar o nome do cliente no DJEN",
  "possible_publication.accepted": "Aceitou uma possível publicação",
  "deadline.confirmed": "Confirmou prazo",
  "deadline.done": "Marcou prazo como cumprido",
  "deadline.recalculated": "Recalculou prazo",
  "deadline.discarded": "Descartou prazo",
  "deadline.manual": "Lançou prazo manual",
  "deadline.reopened": "Reabriu prazo",
  "deadline.assigned": "Mudou o responsável do prazo",
  "deadline.etapa": "Mudou a etapa do prazo",
  "deadline.conferido": "Conferiu o prazo",
  "deadline.conferido_desfeito": "Desfez a conferência do prazo",
  "deadline.confirmed_batch": "Confirmou prazos em lote",
  "deadline.segunda_conferencia": "Fez a segunda conferência do prazo",
  "deadline.segunda_conferencia_desfeita": "Desfez a segunda conferência do prazo",
  "deadline.process_linked": "Ligou o prazo a um processo",
  "deadline.devolvido": "Devolveu o prazo para ajuste",
  "publication.categoria": "Classificou publicação",
  "publication.undo": "Desfez a triagem da publicação",
  "process.batch_created": "Cadastrou processos em lote",
  "process.area": "Mudou a área do processo",
  "process.etapa": "Mudou a etapa do processo",
  "process.party_added": "Incluiu parte no processo",
  "process.party_removed": "Tirou parte do processo",
  "process.client_from_party": "Cadastrou cliente a partir da parte",
  "process.djen_lookup": "Buscou o processo no DJEN",
  "process.ai_suggest": "Pediu sugestão da IA para o processo",
  "process.ai_applied": "Aplicou sugestão da IA no processo",
  "task.created": "Criou tarefa",
  "task.updated": "Alterou tarefa",
  "task.moved": "Moveu tarefa",
  "task.archived": "Arquivou tarefa",
  "task.deleted": "Excluiu tarefa",
  "task.restored": "Restaurou tarefa",
  "event.created": "Criou compromisso",
  "event.updated": "Alterou compromisso",
  "event.deleted": "Excluiu compromisso",
  "event.moved": "Mudou a data do compromisso",
  "calendar_feed.created": "Criou link da agenda para outro calendário",
  "calendar_feed.revoked": "Cancelou link da agenda",
  "board.config": "Configurou o Board",
  "support.ticket_created": "Abriu chamado no suporte",
  "fin.entry.created": "Lançou no financeiro",
  "fin.entry.updated": "Alterou lançamento",
  "fin.entry.deleted": "Excluiu lançamento",
  "fin.entry.canceled": "Cancelou lançamento",
  "fin.entry.reopened": "Reabriu lançamento",
  "fin.payment.created": "Registrou pagamento",
  "fin.payment.undone": "Desfez pagamento",
  "fin.charge.contact": "Registrou cobrança ao cliente",
  "fin.contract.created": "Criou contrato de honorários",
  "fin.contract.status": "Mudou a situação do contrato",
  "fin.contract.deleted": "Excluiu contrato de honorários",
  "fin.expense.created": "Lançou despesa do processo",
  "fin.expense.deleted": "Excluiu despesa do processo",
  "fin.levantamento.created": "Registrou levantamento",
  "fin.levantamento.deleted": "Excluiu levantamento",
  "fin.settings.updated": "Alterou configurações do financeiro",
  "referral.rewarded": "Ganhou 1 mês por indicação",
  "oab.sync_manual": "Buscou publicações agora",
  "oab.paused": "Pausou OAB",
  "oab.reactivated": "Reativou OAB",
  "oab.added": "Incluiu OAB",
  "oab.owner": "Mudou a pessoa da OAB",
  "member.invited": "Convidou pessoa",
  "member.invite_resent": "Gerou novo link de convite",
  "member.invite_revoked": "Cancelou convite",
  "member.joined": "Entrou no escritório",
  "member.function": "Mudou a função de uma pessoa",
  "member.permissions": "Ajustou acessos de uma pessoa",
  "member.oab": "Editou a OAB de uma pessoa",
  "member.revoked": "Revogou o acesso de uma pessoa",
  "role.saved": "Salvou uma função",
  "role.deleted": "Excluiu ou restaurou uma função",
  "role.preview_started": "Abriu o app como outra função",
  "role.preview_ended": "Saiu da visualização como função",
  "referral.terms_accepted": "Aceitou as regras do programa de indicação",
  "referral.credit_used": "Usou 1 mês de crédito de indicação",
  "referral.credit_refunded": "Crédito de indicação devolvido ao saldo",
  "fin.repasse.done": "Marcou repasse ao cliente",
  "fin.repasse.undone": "Desfez repasse ao cliente",
  "import.done": "Importou planilha",
  "import.undone": "Desfez importação",
  "subscription.created": "Assinou plano",
  "subscription.canceled": "Cancelou assinatura",
  "export.downloaded": "Exportou dados",
  "financial.created": "Lançou no financeiro",
  "financial.paid": "Registrou pagamento",
};

/** Grupos para o filtro "O quê" (chave do filtro, rótulo). Os prefixos de ação de cada grupo ficam em AUDIT_GROUP_PREFIXES. */
export const AUDIT_GROUPS: [string, string][] = [
  ["publication", "Publicações"], ["deadline", "Prazos"], ["process", "Processos"], ["client", "Clientes"],
  ["task", "Tarefas e Board"], ["event", "Agenda"], ["financial", "Financeiro"], ["member", "Equipe"], ["role", "Funções"],
  ["oab", "OABs e captura"], ["office", "Escritório"], ["import", "Importação"], ["export", "Exportação"],
  ["subscription", "Plano e indicações"],
];

const AUDIT_GROUP_PREFIXES: Record<string, string[]> = {
  task: ["task", "board"],
  event: ["event", "calendar_feed"],
  financial: ["financial", "fin"],
  subscription: ["subscription", "referral"],
  office: ["office", "support"],
};

/** Prefixos de ação de um grupo do filtro (vazio se o grupo não existe). */
export function auditPrefixes(group: string | null | undefined): string[] {
  if (!group || !AUDIT_GROUPS.some(([k]) => k === group)) return [];
  return AUDIT_GROUP_PREFIXES[group] ?? [group];
}

/** Filtro PostgREST para .or(): ação começa com algum dos prefixos do grupo. */
export function auditOrFilter(group: string | null | undefined): string | null {
  const ps = auditPrefixes(group);
  return ps.length ? ps.map((p) => `action.like.${p}.*`).join(",") : null;
}

const FUNCAO_NOME: Record<string, string> = { socio: "Sócio(a)", advogado: "Advogado(a)", estagiario: "Estagiário(a)", secretaria: "Secretaria", financeiro: "Financeiro", admin: "Sócio(a)", member: "Membro" };

export function auditTitle(action: string) {
  return AUDIT_ACTIONS[action] ?? action;
}

/** Detalhe legível a partir de meta/entidade. Nunca devolve dados sensíveis crus (ex.: tokens). */
export function auditDetail(l: { action: string; entity?: string | null; entity_id?: string | null; meta?: unknown }): string {
  const m = obj(l.meta);
  const s = (k: string) => (typeof m[k] === "string" || typeof m[k] === "number" ? String(m[k]) : null);
  const br = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().join("/") : iso);
  switch (l.action) {
    case "oab.sync_manual": { const n = Number(m.novas ?? 0); return `${l.entity_id === "todas" ? "Todas as OABs" : "Uma OAB"} · ${n === 1 ? "1 publicação nova" : `${n} publicações novas`}`; }
    case "oab.added": return l.entity_id ? `OAB ${l.entity_id}` : "";
    case "member.invited": case "member.invite_resent": case "member.invite_revoked":
      return [l.entity_id, FUNCAO_NOME[s("function_key") ?? s("role") ?? ""]].filter(Boolean).join(" · ");
    case "member.joined": return FUNCAO_NOME[s("function_key") ?? s("role") ?? ""] ?? "";
    case "member.function": return [s("nome"), s("de") && s("para") ? `${FUNCAO_NOME[s("de")!] ?? s("de")} → ${FUNCAO_NOME[s("para")!] ?? s("para")}` : null].filter(Boolean).join(" · ");
    case "member.revoked": case "member.permissions": case "member.oab": return s("nome") ?? "";
    case "deadline.manual": return s("data_fim") ? `Vence em ${br(s("data_fim"))}` : "";
    case "deadline.recalculated": return s("dias") ? `${s("dias")} dias ${m.contagem === "corridos" ? "corridos" : "úteis"}${m.emDobro ? ", em dobro" : ""}` : "";
    case "office.meta_dias": return s("meta_dias") != null ? `${s("meta_dias")} dia(s) útil(eis) antes · ${s("atualizados") ?? 0} prazo(s) atualizados` : "";
    case "export.downloaded": return [s("format")?.toUpperCase(), s("table")].filter(Boolean).join(" · ");
    case "import.done": case "import.undone": return [s("kind"), s("arquivo"), s("criados") != null ? `${s("criados")} criado(s)` : null].filter(Boolean).join(" · ");
    case "office.reset": {
      const ap = obj(m.apagados);
      return Object.entries(ap).map(([k, v]) => `${AREA_LABEL[k as Area] ?? k}: ${v}`).join(" · ");
    }
    case "role.saved": case "role.deleted": case "role.preview_started": return s("nome") ?? s("key") ?? "";
    case "referral.credit_used": return s("novo_fim") ? `Mensalidade adiada para ${br(s("novo_fim"))}` : "";
    case "referral.rewarded": return s("lado") === "indicou" ? "Um escritório indicado por vocês assinou" : "Vocês vieram por indicação";
    default: return s("from") === "publication" ? "a partir de publicação" : "";
  }
}

/** Link para o item da trilha, quando houver página. */
export function auditHref(l: { entity?: string | null; entity_id?: string | null }): string | null {
  const id = l.entity_id ?? "";
  const isUuid = /^[0-9a-f-]{36}$/i.test(id);
  switch (l.entity) {
    case "process": return isUuid ? `/app/processos/${id}` : null;
    case "publication": return isUuid ? `/app/publicacoes/${id}` : null;
    case "client": return isUuid ? `/app/clientes/${id}` : null;
    case "oab": return "/app/escritorio?aba=captura";
    case "invite": case "user": case "member": return "/app/escritorio";
    case "role": return "/app/escritorio?parte=funcoes";
    case "import": return "/app/escritorio?aba=importacao";
    case "subscription": return "/app/escritorio?aba=plano";
    case "referral": return "/app/escritorio?aba=indique";
    case "event": return "/app/agenda";
    case "task": return "/app/board?tab=tarefas";
    default: return null;
  }
}

/* ---------------- Começar do zero (item 133) ---------------- */

export type Area = "publicacoes" | "prazos" | "agenda" | "tarefas" | "processos" | "clientes" | "financeiro" | "documentos" | "importacoes";
/** Ordem da tela. */
export const AREAS: Area[] = ["tarefas", "publicacoes", "prazos", "agenda", "processos", "clientes", "financeiro", "documentos", "importacoes"];
export const AREA_LABEL: Record<Area, string> = {
  publicacoes: "Publicações", prazos: "Prazos e Board", agenda: "Agenda", tarefas: "Tarefas",
  processos: "Processos", clientes: "Clientes", financeiro: "Financeiro", documentos: "Documentos", importacoes: "Histórico de importações",
};
export const AREA_TABLE: Record<Area, string> = {
  publicacoes: "publications", prazos: "deadlines", agenda: "events", tarefas: "tasks",
  processos: "processes", clientes: "clients", financeiro: "financial_entries",
  documentos: "process_documents", importacoes: "import_batches",
};
export const AREA_NOTA: Partial<Record<Area, string>> = {
  tarefas: "Tarefas do Board, com checklists e etiquetas aplicadas.",
  publicacoes: "A caixa de publicações e os resumos da IA. Os prazos ficam e só perdem o vínculo com a publicação; para apagá-los, marque também Prazos.",
  prazos: "Prazos e os cartões deles no Board. Também tira da Agenda os eventos dos prazos.",
  agenda: "Compromissos e audiências.",
  processos: "Processos, partes, andamentos, resumo da IA e anotações. Publicações, prazos e lançamentos ficam sem processo.",
  clientes: "Clientes, autorizações de contato e avisos de duplicado. Processos e lançamentos ficam sem cliente.",
  financeiro: "Lançamentos, pagamentos, contratos, despesas e levantamentos.",
  documentos: "Arquivos enviados nas fichas de processos e de clientes.",
  importacoes: "A lista da parte Importação. O que foi importado continua no app.",
};

/** Tabelas contadas em cada área (a primeira é a principal; as demais podem não existir ainda). */
export const AREA_TABLES_EXTRA: Partial<Record<Area, string[]>> = {
  financeiro: ["fin_contracts", "fin_expenses", "fin_levantamentos"],
  documentos: ["client_documents"],
};

/** Buckets do Storage com os arquivos de cada tabela de documentos (caminho `${officeId}/...`). */
export const DOC_STORAGE: { table: string; bucket: string }[] = [
  { table: "process_documents", bucket: "processos-documentos" },
  { table: "client_documents", bucket: "clientes-documentos" },
];

/* ---------------- Exportar: pedidos ---------------- */

/** Pedidos de arquivo completo por escritório e por dia (Brasília). */
export const EXPORT_PEDIDOS_DIA = 3;
/** Por quantos dias o link do pedido continua valendo. */
export const EXPORT_VALIDADE_DIAS = 7;
