/**
 * Funções e permissões granulares do escritório (item 113).
 *
 * Regra de resolução, para uma pessoa:
 *  1. Titular (role "owner") pode tudo, sempre. Sócio (role "admin") pode tudo, menos o que é só do titular
 *     (regra de produto: sócio nunca fica trancado fora de uma área do próprio escritório).
 *  2. Parte das permissões da função (office_members.function_key):
 *     - se o escritório ajustou ou criou a função (tabela office_roles), vale a lista de lá;
 *     - senão, vale o padrão de FUNCOES_PADRAO;
 *     - sem função gravada: sócio/admin → "socio"; membro → "advogado".
 *  3. Aplica as exceções da pessoa (tabela member_permissions: allowed true concede, false retira).
 *
 * Sem dependências de servidor: o catálogo pode ser importado por componentes cliente (matriz de funções).
 * `can()` recebe o cliente Supabase do contexto (RLS: membros leem funções e exceções do próprio escritório).
 * Se a migração 20261206000002_equipe ainda não foi aplicada, cai no padrão do papel.
 */

export type Perm =
  // Publicações
  | "pub.ver" | "pub.triar"
  // Prazos
  | "prazo.lancar" | "prazo.confirmar" | "prazo.ajustar" | "prazo.baixar" | "prazo.descartar"
  // Processos
  | "processo.criar" | "processo.editar" | "processo.excluir"
  // Clientes
  | "cliente.ver" | "cliente.editar" | "cliente.excluir"
  // Agenda e Board
  | "agenda.editar" | "tarefa.editar" | "tarefa.excluir"
  // Financeiro
  | "fin.ver" | "fin.lancar" | "fin.baixar" | "fin.excluir"
  // Equipe
  | "equipe.ver" | "equipe.convidar" | "equipe.gerenciar" | "funcoes.editar"
  // Escritório
  | "oab.gerenciar" | "captura.buscar" | "ia.configurar" | "preferencias.editar"
  | "plano.ver" | "plano.gerenciar" | "auditoria.ver"
  | "dados.exportar" | "dados.importar" | "dados.zerar"
  // Paridade (20261210000800): permissões finas por ação
  | "processo.cliente" | "processo.responsavel_cadastro" | "processo.responsavel"
  | "documento.enviar" | "documento.gerir_outros" | "peca.selar"
  | "cliente.consentimento" | "cliente.juntar" | "cliente.exportar" | "cliente.anonimizar" | "anotacao.remover_outros" | "cliente.whatsapp"
  | "pub.decidir" | "prazo.responsavel" | "prazo.reabrir" | "prazo.passar"
  | "board.conferir" | "board.protocolar_direto" | "board.configurar" | "tarefa.outros" | "board.modelos"
  | "fin.despesas" | "fin.contratos" | "fin.exportar" | "fin.configurar"
  | "equipe.acompanhar" | "captura.todas" | "importacao.desfazer" | "equipe.email"
  // Fluxos de trabalho por tipo de ato (20261215000500_1): só sócios por padrão
  | "fluxos.editar"
  // Aviso de processo parado (20261215000300_1): sócio(a), advogado(a) e secretaria por padrão
  | "processo.silenciar_parado"
  // Regras da caixa de publicações (20261215000200_1): só sócios por padrão
  | "caixa.regras"
  // Indicadores (20261215000400_1): números de toda a equipe (só sócios por padrão; cada pessoa sempre vê os próprios)
  | "indicadores.ver";

export type PermTag = "irreversivel" | "dados_pessoais" | "valores" | "responsabilidade";

export const PERM_TAG_LABEL: Record<PermTag, string> = {
  irreversivel: "Irreversível",
  dados_pessoais: "Dados pessoais",
  valores: "Valores do escritório",
  responsabilidade: "Responsabilidade",
};

export type PermDef = { key: Perm; label: string; desc?: string; tags?: PermTag[] };
export type PermGroup = { key: string; label: string; perms: PermDef[] };

export const PERM_GROUPS: PermGroup[] = [
  {
    key: "publicacoes", label: "Publicações", perms: [
      { key: "pub.ver", label: "Ver publicações" },
      { key: "pub.triar", label: "Marcar como lida ou sem providência" },
      { key: "pub.decidir", label: "Decidir publicações", desc: "Conferir no tribunal, confirmar audiência, reabrir descartada e arquivar qualquer uma." },
      { key: "caixa.regras", label: "Criar e aplicar regras da caixa", desc: "Regras que dão responsável, etiqueta ou urgência às publicações que chegam." },
    ],
  },
  {
    key: "prazos", label: "Prazos", perms: [
      { key: "prazo.lancar", label: "Lançar prazo", desc: "Quem não confirma lança prazo \"a confirmar\"." },
      { key: "prazo.confirmar", label: "Confirmar prazo", desc: "Quem confirma assume a responsabilidade pela data.", tags: ["responsabilidade"] },
      { key: "prazo.ajustar", label: "Ajustar a contagem do prazo" },
      { key: "prazo.baixar", label: "Dar baixa (cumprido)", tags: ["responsabilidade"] },
      { key: "prazo.descartar", label: "Dispensar prazo ou registrar que não foi cumprido", tags: ["irreversivel"] },
      { key: "prazo.responsavel", label: "Ser responsável por prazo", desc: "Aparece na lista de responsáveis de prazos e processos." },
      { key: "prazo.reabrir", label: "Reabrir prazo encerrado" },
      { key: "prazo.passar", label: "Passar o prazo para outra pessoa responsável" },
    ],
  },
  {
    key: "processos", label: "Processos", perms: [
      { key: "processo.criar", label: "Cadastrar processo" },
      { key: "processo.editar", label: "Editar processo" },
      { key: "processo.excluir", label: "Excluir processo", desc: "Só sem honorários, recebimentos, prazo confirmado ou documentos.", tags: ["irreversivel"] },
      { key: "processo.cliente", label: "Ligar ou trocar o cliente do processo" },
      { key: "processo.responsavel_cadastro", label: "Escolher outra pessoa como responsável ao cadastrar" },
      { key: "processo.responsavel", label: "Trocar o responsável de um processo" },
      { key: "documento.enviar", label: "Enviar documentos", desc: "Anexar arquivos a processos e clientes." },
      { key: "documento.gerir_outros", label: "Renomear ou remover documento enviado por outra pessoa", tags: ["irreversivel"] },
      { key: "peca.selar", label: "Selar peça escrita com a IA", desc: "Quem sela revisou a peça e assume a responsabilidade por ela.", tags: ["responsabilidade"] },
      { key: "processo.silenciar_parado", label: "Silenciar o aviso de processo parado", desc: "Por alguns dias, num processo parado por motivo conhecido (ex.: aguardando julgamento)." },
    ],
  },
  {
    key: "clientes", label: "Clientes", perms: [
      { key: "cliente.ver", label: "Ver clientes", tags: ["dados_pessoais"] },
      { key: "cliente.editar", label: "Cadastrar e editar clientes", tags: ["dados_pessoais"] },
      { key: "cliente.excluir", label: "Excluir cliente", tags: ["irreversivel", "dados_pessoais"] },
      { key: "cliente.consentimento", label: "Registrar autorização de contato do cliente, com prova", tags: ["dados_pessoais"] },
      { key: "cliente.juntar", label: "Juntar clientes duplicados e dispensar sugestões", tags: ["irreversivel"] },
      { key: "cliente.exportar", label: "Exportar os dados de um cliente (pedido do titular, LGPD)", tags: ["dados_pessoais"] },
      { key: "cliente.anonimizar", label: "Anonimizar um cliente", tags: ["irreversivel", "dados_pessoais"] },
      { key: "anotacao.remover_outros", label: "Remover anotação escrita por outra pessoa" },
      { key: "cliente.whatsapp", label: "Avisar o cliente pelo WhatsApp", desc: "O app prepara a mensagem e você envia pelo WhatsApp. Inclui as respostas salvas e o \"Explicar ao cliente\" (a IA sugere, você aprova)." },
    ],
  },
  {
    key: "rotina", label: "Agenda e Board", perms: [
      { key: "agenda.editar", label: "Criar e editar compromissos" },
      { key: "tarefa.editar", label: "Criar e mover tarefas" },
      { key: "tarefa.excluir", label: "Excluir tarefas", tags: ["irreversivel"] },
      { key: "board.conferir", label: "Marcar \"Conferido\" no cartão", desc: "Revisar a peça no Board antes do protocolo." },
      { key: "board.protocolar_direto", label: "Protocolar sem conferência de outra pessoa", tags: ["responsabilidade"] },
      { key: "board.configurar", label: "Configurar o Board", desc: "Colunas, dias no quadro e a regra de conferência antes do protocolo." },
      { key: "tarefa.outros", label: "Mudar tarefas de outras pessoas" },
      { key: "board.modelos", label: "Mudar modelos de checklist e etiquetas" },
      { key: "fluxos.editar", label: "Criar e ligar fluxos de trabalho", desc: "Modelos que criam tarefas no Board quando um prazo de certo tipo é confirmado." },
    ],
  },
  {
    key: "financeiro", label: "Financeiro", perms: [
      { key: "fin.ver", label: "Ver o financeiro", tags: ["valores"] },
      { key: "fin.lancar", label: "Lançar receitas e despesas", tags: ["valores"] },
      { key: "fin.baixar", label: "Registrar recebimentos, mensagens e contatos de cobrança", tags: ["valores"] },
      { key: "fin.excluir", label: "Excluir lançamento", tags: ["valores", "irreversivel"] },
      { key: "fin.despesas", label: "Lançar e ver despesas e custas dos processos" },
      { key: "fin.contratos", label: "Cuidar de contratos de honorários, levantamentos e repasses", tags: ["valores"] },
      { key: "fin.exportar", label: "Exportar relatórios do financeiro", tags: ["valores", "dados_pessoais"] },
      { key: "fin.configurar", label: "Configurar o financeiro", desc: "Chave Pix, recibo e lembretes de cobrança.", tags: ["valores"] },
    ],
  },
  {
    key: "escritorio", label: "Escritório", perms: [
      { key: "equipe.ver", label: "Ver a equipe" },
      { key: "equipe.convidar", label: "Convidar pessoas" },
      { key: "equipe.gerenciar", label: "Mudar função, ajustar acessos e revogar", tags: ["irreversivel"] },
      { key: "funcoes.editar", label: "Criar e editar funções" },
      { key: "oab.gerenciar", label: "Incluir, pausar e atribuir OABs" },
      { key: "captura.buscar", label: "Buscar publicações agora", desc: "Todas as funções padrão têm. Limite de 1 busca manual por dia no escritório." },
      { key: "ia.configurar", label: "Ligar e desligar a IA" },
      { key: "preferencias.editar", label: "Alterar preferências do escritório" },
      { key: "plano.ver", label: "Ver plano e pagamentos", tags: ["valores"] },
      { key: "plano.gerenciar", label: "Assinar ou trocar de plano", tags: ["valores"] },
      { key: "auditoria.ver", label: "Ver a trilha de auditoria", tags: ["dados_pessoais"] },
      { key: "dados.exportar", label: "Exportar os dados", tags: ["dados_pessoais"] },
      { key: "dados.importar", label: "Importar planilhas e o backup do Astrea", desc: "Prévia, importação e histórico." },
      { key: "dados.zerar", label: "Começar do zero (apagar por área)", desc: "Só o titular.", tags: ["irreversivel"] },
      { key: "equipe.acompanhar", label: "Acompanhar a equipe", desc: "Carga de trabalho por pessoa, a agenda de todos no Hoje e o trabalho de quem saiu." },
      { key: "captura.todas", label: "Ver a captura de todas as OABs", desc: "Situação da busca de cada OAB e alertas de falha." },
      { key: "importacao.desfazer", label: "Desfazer importação", tags: ["irreversivel"] },
      { key: "equipe.email", label: "Ver o e-mail das pessoas da equipe", tags: ["dados_pessoais"] },
      { key: "indicadores.ver", label: "Ver os indicadores de toda a equipe", desc: "Tempo de triagem, prazos cumpridos e vencidos por pessoa e por tribunal. Sem isso, cada pessoa vê só os próprios números." },
    ],
  },
];

export const ALL_PERMS: Perm[] = PERM_GROUPS.flatMap((g) => g.perms.map((p) => p.key));
const PERM_SET = new Set<string>(ALL_PERMS);
export const isPerm = (s: unknown): s is Perm => typeof s === "string" && PERM_SET.has(s);

/** Permissões que só pessoas de base sócio/admin podem receber (o banco também exige is_office_admin). */
export const ADMIN_ONLY_PERMS: Perm[] = ["equipe.gerenciar", "funcoes.editar", "plano.gerenciar"];
/** Só o titular. Nunca concedida por função ou exceção. */
export const OWNER_ONLY_PERMS: Perm[] = ["dados.zerar"];

export type BaseRole = "admin" | "member";
export type FuncaoPreset = { key: string; name: string; description: string; base: BaseRole; perms: Perm[] };

const TODAS_MENOS = (...fora: Perm[]) => ALL_PERMS.filter((p) => !fora.includes(p));

export const FUNCOES_PADRAO: FuncaoPreset[] = [
  {
    key: "socio", name: "Sócio(a)", base: "admin",
    description: "Comanda o escritório e tem todos os acessos.",
    perms: TODAS_MENOS("dados.zerar"),
  },
  {
    key: "advogado", name: "Advogado(a)", base: "member",
    description: "Confirma prazos, decide as publicações, confere e protocola as peças.",
    perms: [
      "pub.ver", "pub.triar", "pub.decidir",
      "prazo.lancar", "prazo.confirmar", "prazo.ajustar", "prazo.baixar", "prazo.descartar", "prazo.responsavel", "prazo.reabrir",
      "processo.criar", "processo.editar", "processo.cliente", "processo.responsavel_cadastro", "processo.silenciar_parado",
      "cliente.ver", "cliente.editar", "cliente.consentimento", "cliente.whatsapp",
      "documento.enviar", "peca.selar",
      "agenda.editar", "tarefa.editar", "tarefa.excluir", "tarefa.outros",
      "board.conferir", "board.protocolar_direto", "board.modelos",
      "fin.despesas", "equipe.ver", "captura.buscar", "dados.importar",
    ],
  },
  {
    key: "estagiario", name: "Estagiário(a)", base: "member",
    description: "Faz a triagem das publicações, lança prazos para alguém confirmar e registra os cumpridos.",
    perms: [
      "pub.ver", "pub.triar", "prazo.lancar", "prazo.baixar",
      "processo.criar", "processo.editar", "cliente.ver", "cliente.editar", "documento.enviar",
      "agenda.editar", "tarefa.editar", "fin.despesas", "equipe.ver", "captura.buscar",
    ],
  },
  {
    key: "secretaria", name: "Secretaria", base: "member",
    description: "Cadastra processos e clientes, cuida da agenda e envia documentos. Não decide prazos.",
    perms: [
      "pub.ver", "prazo.lancar", "processo.criar", "processo.editar", "processo.cliente", "processo.responsavel_cadastro", "processo.silenciar_parado",
      "cliente.ver", "cliente.editar", "documento.enviar",
      "agenda.editar", "tarefa.editar", "fin.despesas", "equipe.ver", "captura.buscar",
    ],
  },
  {
    key: "financeiro", name: "Financeiro", base: "member",
    description: "Cuida de honorários, recebimentos e repasses. Não mexe em prazos.",
    perms: [
      "pub.ver", "cliente.ver", "cliente.editar", "documento.enviar",
      "fin.ver", "fin.lancar", "fin.baixar", "fin.despesas", "fin.contratos", "fin.exportar", "fin.configurar",
      "equipe.ver", "captura.buscar",
    ],
  },
];

export const funcaoPadrao = (key: string | null | undefined) => FUNCOES_PADRAO.find((f) => f.key === key) ?? null;

/** Função usada quando a pessoa não tem função gravada. */
export const defaultFunctionKey = (role: string) => (role === "owner" || role === "admin" ? "socio" : "advogado");

export type MemberRole = "owner" | "admin" | "member";
export type CustomRoleRow = { key: string; name: string; description: string | null; base_role: string; perms: string[] | null };
export type FuncaoEfetiva = FuncaoPreset & { custom: boolean; overridesPreset: boolean };

/** Junta as funções padrão com as do escritório (ajustes e novas). Ordem: padrão primeiro, depois as novas por nome. */
export function funcoesDoEscritorio(rows: CustomRoleRow[] | null | undefined): FuncaoEfetiva[] {
  const byKey = new Map((rows ?? []).map((r) => [r.key, r]));
  const fromRow = (r: CustomRoleRow, overridesPreset: boolean): FuncaoEfetiva => ({
    key: r.key, name: r.name, description: r.description ?? "", base: r.base_role === "admin" ? "admin" : "member",
    perms: (r.perms ?? []).filter(isPerm).filter((p) => !OWNER_ONLY_PERMS.includes(p)), custom: !overridesPreset, overridesPreset,
  });
  const out: FuncaoEfetiva[] = FUNCOES_PADRAO.map((f) => {
    const r = byKey.get(f.key);
    // ajuste de função padrão: mantém a base original
    return r ? { ...fromRow(r, true), base: f.base } : { ...f, custom: false, overridesPreset: false };
  });
  const extras = (rows ?? []).filter((r) => !funcaoPadrao(r.key)).map((r) => fromRow(r, false)).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return [...out, ...extras];
}

/** Resolução pura (sem banco). */
export function resolvePerms(input: {
  role: MemberRole;
  functionPerms: readonly string[] | null;
  exceptions?: { perm: string; allowed: boolean }[] | null;
}): Set<Perm> {
  if (input.role === "owner") return new Set(ALL_PERMS);
  // Sócio sempre com acesso: função e exceções não retiram nada (só "dados.zerar", que é do titular).
  if (input.role === "admin") return new Set(ALL_PERMS.filter((p) => !OWNER_ONLY_PERMS.includes(p)));
  const base = (input.functionPerms ?? funcaoPadrao(defaultFunctionKey(input.role))!.perms).filter(isPerm);
  const set = new Set<Perm>(base);
  for (const e of input.exceptions ?? []) {
    if (!isPerm(e.perm)) continue;
    if (e.allowed) set.add(e.perm); else set.delete(e.perm);
  }
  for (const p of OWNER_ONLY_PERMS) set.delete(p);
  // Aqui a pessoa é membro (owner e admin já retornaram): permissões de sócio não se aplicam.
  for (const p of ADMIN_ONLY_PERMS) set.delete(p);
  return set;
}

type PermCtx = { supabase: any; office: { id: string }; user: { id: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any

// Cache por requisição: o cliente Supabase do contexto é criado a cada requisição.
const cache = new WeakMap<object, Map<string, Promise<Set<Perm>>>>();

async function loadPerms(ctx: PermCtx): Promise<Set<Perm>> {
  const sb = ctx.supabase;
  const oid = ctx.office.id, uid = ctx.user.id;
  let m = await sb.from("office_members").select("role, function_key").eq("office_id", oid).eq("user_id", uid).maybeSingle();
  if (m.error) m = await sb.from("office_members").select("role").eq("office_id", oid).eq("user_id", uid).maybeSingle();
  const row = m.data as { role?: string; function_key?: string | null } | null;
  if (!row?.role) return new Set();
  const role = (row.role === "owner" || row.role === "admin" ? row.role : "member") as MemberRole;
  if (role === "owner") return new Set(ALL_PERMS);

  const key = row.function_key || defaultFunctionKey(role);
  const [custom, exc] = await Promise.all([
    sb.from("office_roles").select("perms").eq("office_id", oid).eq("key", key).maybeSingle(),
    sb.from("member_permissions").select("perm, allowed").eq("office_id", oid).eq("user_id", uid),
  ]);
  let functionPerms: string[] | null = null;
  if (!custom.error && custom.data) functionPerms = ((custom.data as { perms: string[] | null }).perms ?? []);
  else functionPerms = funcaoPadrao(key)?.perms ?? funcaoPadrao(defaultFunctionKey(role))!.perms;
  const exceptions = exc.error ? [] : ((exc.data ?? []) as { perm: string; allowed: boolean }[]);
  return resolvePerms({ role, functionPerms, exceptions });
}

/** Conjunto de permissões da pessoa logada no escritório do contexto. */
export async function permsFor(ctx: PermCtx): Promise<Set<Perm>> {
  const holder = (ctx.supabase && typeof ctx.supabase === "object" ? ctx.supabase : ctx) as object;
  let map = cache.get(holder);
  if (!map) { map = new Map(); cache.set(holder, map); }
  const k = `${ctx.office.id}:${ctx.user.id}`;
  let p = map.get(k);
  if (!p) {
    p = loadPerms(ctx).catch(() => new Set<Perm>());
    map.set(k, p);
  }
  return p;
}

/** A pessoa logada pode fazer isto? Nunca lança. */
export async function can(ctx: { supabase: any; office: { id: string }; user: { id: string } }, perm: Perm): Promise<boolean> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    return (await permsFor(ctx)).has(perm);
  } catch {
    return false;
  }
}

/** Descarta o cache desta requisição (use depois de mudar funções/exceções na mesma ação). */
export function forgetPerms(ctx: PermCtx) {
  if (ctx.supabase && typeof ctx.supabase === "object") cache.delete(ctx.supabase as object);
}
