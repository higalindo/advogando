/**
 * Catálogo de permissões como o Escritório mostra: 7 grupos por assunto (Processos e clientes, Publicações e prazos,
 * Board e tarefas, Equipe e importação, Financeiro, Comunicação com o cliente, Administração).
 * As definições (rótulo, descrição, etiquetas) continuam em src/lib/permissions.ts (PERM_GROUPS);
 * aqui só a ordem e o agrupamento da tela. Chave nova que não esteja listada aqui cai em "Outras permissões",
 * então nada some da tela se outra área criar uma permissão.
 * Sem dependências de servidor: usado por componentes cliente (gavetas e matriz).
 */
import { PERM_GROUPS, ALL_PERMS, OWNER_ONLY_PERMS, ADMIN_ONLY_PERMS, type Perm, type PermDef, type PermTag } from "@/lib/permissions";

export type GrupoTela = { key: string; label: string; perms: PermDef[] };

const ORDEM: { key: string; label: string; perms: Perm[] }[] = [
  {
    key: "processos_clientes", label: "Processos e clientes", perms: [
      "processo.criar", "processo.editar", "processo.cliente", "processo.responsavel_cadastro", "processo.responsavel",
      "cliente.ver", "cliente.editar", "cliente.consentimento", "cliente.juntar", "cliente.exportar", "cliente.anonimizar", "cliente.excluir",
      "anotacao.remover_outros", "documento.enviar", "documento.gerir_outros", "peca.selar",
    ],
  },
  {
    key: "publicacoes_prazos", label: "Publicações e prazos", perms: [
      "pub.ver", "pub.triar", "pub.decidir", "caixa.regras", "prazo.lancar", "prazo.confirmar", "prazo.ajustar", "prazo.responsavel",
      "prazo.baixar", "prazo.descartar", "prazo.reabrir", "prazo.passar",
    ],
  },
  {
    key: "board", label: "Board, tarefas e agenda", perms: [
      "agenda.editar", "tarefa.editar", "tarefa.excluir", "board.conferir", "board.protocolar_direto", "board.configurar", "tarefa.outros", "board.modelos",
    ],
  },
  {
    key: "equipe_importacao", label: "Equipe e importação", perms: [
      "equipe.ver", "equipe.acompanhar", "oab.gerenciar", "captura.buscar", "captura.todas", "dados.importar", "importacao.desfazer", "auditoria.ver", "equipe.email",
    ],
  },
  {
    key: "financeiro", label: "Financeiro", perms: [
      "fin.despesas", "fin.ver", "fin.lancar", "fin.baixar", "fin.contratos", "fin.excluir", "fin.exportar", "fin.configurar",
    ],
  },
  { key: "comunicacao", label: "Comunicação com o cliente", perms: ["cliente.whatsapp"] },
  {
    key: "administracao", label: "Administração", perms: [
      "equipe.convidar", "equipe.gerenciar", "funcoes.editar", "preferencias.editar", "ia.configurar",
      "plano.ver", "plano.gerenciar", "processo.excluir", "dados.exportar", "dados.zerar",
    ],
  },
];

const DEFS = new Map<string, PermDef>(PERM_GROUPS.flatMap((g) => g.perms).map((p) => [p.key, p]));

/** Grupos da tela, já com as definições. `incluirTitular` mostra também "Começar do zero" (só do titular). */
export function gruposDaTela(incluirTitular = false): GrupoTela[] {
  const usados = new Set<string>();
  const out: GrupoTela[] = ORDEM.map((g) => ({
    key: g.key, label: g.label,
    perms: g.perms.filter((k) => DEFS.has(k) && (incluirTitular || !OWNER_ONLY_PERMS.includes(k))).map((k) => { usados.add(k); return DEFS.get(k)!; }),
  }));
  const resto = ALL_PERMS.filter((k) => !usados.has(k) && !ORDEM.some((g) => g.perms.includes(k)) && DEFS.has(k)).map((k) => DEFS.get(k)!);
  if (resto.length) out.push({ key: "outras", label: "Outras permissões", perms: resto });
  return out.filter((g) => g.perms.length);
}

export const TAG_CLS: Record<PermTag, string> = {
  dados_pessoais: "border-info/30 bg-info-50 text-info",
  irreversivel: "border-danger/30 bg-danger-50 text-danger",
  valores: "border-warn/40 bg-warn-50 text-ink-2",
  responsabilidade: "border-line text-muted",
};

/** Só funções de sócio podem ter (equipe, funções, plano). */
export const soDeSocio = (p: Perm) => ADMIN_ONLY_PERMS.includes(p);
