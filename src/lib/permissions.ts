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
  | "dados.exportar" | "dados.importar" | "dados.zerar";

export type PermTag = "irreversivel" | "dados_pessoais" | "valores" | "responsabilidade";

export const PERM_TAG_LABEL: Record<PermTag, string> = {
  irreversivel: "Irreversível",
  dados_pessoais: "Dados pessoais",
  valores: "Valores",
  responsabilidade: "Responsabilidade",
};

export type PermDef = { key: Perm; label: string; desc?: string; tags?: PermTag[] };
export type PermGroup = { key: string; label: string; perms: PermDef[] };

export const PERM_GROUPS: PermGroup[] = [
  {
    key: "publicacoes", label: "Publicações", perms: [
      { key: "pub.ver", label: "Ver publicações" },
      { key: "pub.triar", label: "Marcar como lida ou sem providência" },
    ],
  },
  {
    key: "prazos", label: "Prazos", perms: [
      { key: "prazo.lancar", label: "Lançar prazo", desc: "Quem não confirma lança prazo \"a confirmar\"." },
      { key: "prazo.confirmar", label: "Confirmar prazo", desc: "Quem confirma assume a responsabilidade pela data.", tags: ["responsabilidade"] },
      { key: "prazo.ajustar", label: "Ajustar a contagem do prazo" },
      { key: "prazo.baixar", label: "Dar baixa (cumprido)", tags: ["responsabilidade"] },
      { key: "prazo.descartar", label: "Descartar prazo já confirmado", tags: ["irreversivel"] },
    ],
  },
  {
    key: "processos", label: "Processos", perms: [
      { key: "processo.criar", label: "Cadastrar processo" },
      { key: "processo.editar", label: "Editar processo" },
      { key: "processo.excluir", label: "Excluir processo", tags: ["irreversivel"] },
    ],
  },
  {
    key: "clientes", label: "Clientes", perms: [
      { key: "cliente.ver", label: "Ver clientes", tags: ["dados_pessoais"] },
      { key: "cliente.editar", label: "Cadastrar e editar clientes", tags: ["dados_pessoais"] },
      { key: "cliente.excluir", label: "Excluir cliente", tags: ["irreversivel", "dados_pessoais"] },
    ],
  },
  {
    key: "rotina", label: "Agenda e Board", perms: [
      { key: "agenda.editar", label: "Criar e editar compromissos" },
      { key: "tarefa.editar", label: "Criar e mover tarefas" },
      { key: "tarefa.excluir", label: "Excluir tarefas", tags: ["irreversivel"] },
    ],
  },
  {
    key: "financeiro", label: "Financeiro", perms: [
      { key: "fin.ver", label: "Ver o financeiro", tags: ["valores"] },
      { key: "fin.lancar", label: "Lançar receitas e despesas", tags: ["valores"] },
      { key: "fin.baixar", label: "Registrar pagamento", tags: ["valores"] },
      { key: "fin.excluir", label: "Excluir lançamento", tags: ["valores", "irreversivel"] },
    ],
  },
  {
    key: "escritorio", label: "Escritório", perms: [
      { key: "equipe.ver", label: "Ver a equipe" },
      { key: "equipe.convidar", label: "Convidar pessoas" },
      { key: "equipe.gerenciar", label: "Mudar função, ajustar acessos e revogar", tags: ["irreversivel"] },
      { key: "funcoes.editar", label: "Criar e editar funções" },
      { key: "oab.gerenciar", label: "Incluir, pausar e atribuir OABs" },
      { key: "captura.buscar", label: "Buscar publicações agora", desc: "Todas as funções padrão têm. Limite de 4 buscas por hora no escritório." },
      { key: "ia.configurar", label: "Ligar e desligar a IA" },
      { key: "preferencias.editar", label: "Alterar preferências do escritório" },
      { key: "plano.ver", label: "Ver plano e pagamentos", tags: ["valores"] },
      { key: "plano.gerenciar", label: "Assinar ou trocar de plano", tags: ["valores"] },
      { key: "auditoria.ver", label: "Ver a trilha de auditoria", tags: ["dados_pessoais"] },
      { key: "dados.exportar", label: "Exportar os dados", tags: ["dados_pessoais"] },
      { key: "dados.importar", label: "Importar planilhas" },
      { key: "dados.zerar", label: "Começar do zero (apagar por área)", desc: "Só o titular.", tags: ["irreversivel"] },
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
    key: "socio", name: "Sócia", base: "admin",
    description: "Tudo do escritório: equipe, OABs, plano, prazos e financeiro.",
    perms: TODAS_MENOS("dados.zerar"),
  },
  {
    key: "advogado", name: "Advogada", base: "member",
    description: "Trabalha nos processos e confirma prazos. Não mexe em equipe, plano nem OABs.",
    perms: [
      "pub.ver", "pub.triar", "prazo.lancar", "prazo.confirmar", "prazo.ajustar", "prazo.baixar",
      "processo.criar", "processo.editar", "cliente.ver", "cliente.editar",
      "agenda.editar", "tarefa.editar", "tarefa.excluir", "fin.ver", "equipe.ver", "captura.buscar", "plano.ver",
    ],
  },
  {
    key: "estagiario", name: "Estagiária", base: "member",
    description: "Lê publicações e lança prazos \"a confirmar\". Uma advogada ou sócia confirma.",
    perms: [
      "pub.ver", "pub.triar", "prazo.lancar", "processo.criar", "processo.editar", "cliente.ver",
      "agenda.editar", "tarefa.editar", "equipe.ver", "captura.buscar",
    ],
  },
  {
    key: "secretaria", name: "Secretaria", base: "member",
    description: "Agenda, cadastros de clientes e processos, lançamentos do financeiro.",
    perms: [
      "pub.ver", "processo.criar", "processo.editar", "cliente.ver", "cliente.editar",
      "agenda.editar", "tarefa.editar", "fin.ver", "fin.lancar", "equipe.ver", "captura.buscar",
    ],
  },
  {
    key: "financeiro", name: "Financeiro", base: "member",
    description: "Cuida de honorários, despesas e pagamentos. Vê clientes, não mexe em prazos.",
    perms: ["pub.ver", "cliente.ver", "cliente.editar", "fin.ver", "fin.lancar", "fin.baixar", "fin.excluir", "equipe.ver", "captura.buscar", "plano.ver"],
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
