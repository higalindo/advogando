import "server-only";
import type { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { fromISO, toISO } from "@/lib/prazos";
import { normalizeBusca, onlyDigits } from "@/lib/doc";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { CAMPOS_QUALIFICACAO, type Qualificacao } from "./qualificacao";

/**
 * Lista de clientes com os mesmos filtros da tela (busca q e filtro f). Usada pela página e pela exportação.
 * Quem chama confere antes a permissão cliente.ver.
 */

type Ctx = Awaited<ReturnType<typeof requireOffice>>;

export type Filtro = "todos" | "prazo7" | "vencido" | "sem_contato" | "sem_processo";
export const FILTROS: [Filtro, string][] = [
  ["todos", "Todos"],
  ["prazo7", "Prazo em 7 dias"],
  ["vencido", "Com valor vencido"],
  ["sem_contato", "Sem contato"],
  ["sem_processo", "Sem processo"],
];

/** Mesmo formato de clients.search_text: sem acento; documento e telefone só com caracteres. */
function needleBusca(q: string) {
  const term = q.trim().slice(0, 60);
  const digits = onlyDigits(term);
  const letters = term.replace(/[\d\s().\-/+]/g, "");
  if (digits.length >= 3 && letters.length === 0) return digits;
  if (!/\s|@/.test(term) && /[./-]/.test(term) && digits.length >= 3) return normalizeBusca(term).replace(/[^0-9a-z]/g, "");
  return normalizeBusca(term).replace(/[%_,()\\]/g, " ").replace(/\s+/g, " ").trim();
}

type Row = {
  id: string; name: string; document: string | null; email: string | null; phone: string | null; notes: string | null;
  created_at?: string; preferred_channel?: string | null;
  processes: { id: string; numero_mask: string | null }[] | null;
  financial_entries: { kind: string; amount_cents: number; paid_at: string | null; due_date: string | null; open_cents?: number | null; canceled_at?: string | null }[] | null;
} & Qualificacao;

export type ClienteLista = Row & {
  procs: { id: string; numero_mask: string | null }[];
  vencido: number; aVencer: number; prazo: string | null; semContato: boolean;
};

export function lerFiltro(sp: { f?: string; sem?: string }): Filtro {
  return FILTROS.some(([k]) => k === sp.f) ? (sp.f as Filtro) : sp.sem === "processo" ? "sem_processo" : "todos";
}

/**
 * Busca os clientes em blocos de 1.000 (até `limite`, padrão 5.000) e calcula prazo em 7 dias, valores e
 * contadores por filtro sobre o conjunto inteiro. `truncado`: havia mais clientes que o limite (a tela avisa).
 * `extras`: inclui created_at, canal e qualificação (exportação). Sem as colunas novas, cai para o básico.
 */
export async function listarClientes(ctx: Ctx, opts: { q: string; filtro: Filtro; extras?: boolean; limite?: number }) {
  const { supabase, office } = ctx;
  const verFin = await podeVerFinanceiro(ctx).catch(() => true);
  const hoje = hojeBR();
  const em7 = toISO(new Date(fromISO(hoje).getTime() + 7 * 86_400_000));
  const q = opts.q.slice(0, 60);
  const needle = q ? needleBusca(q) : "";

  // Saldo em aberto: open_cents (gerada, 20261206000001_financeiro) já desconta pagamentos parciais e ignora cancelados.
  // Sem a migração, cai para paid_at (título inteiro ou nada).
  const colsFin = "financial_entries(kind, amount_cents, paid_at, due_date, open_cents, canceled_at)";
  const colsFinAntigo = "financial_entries(kind, amount_cents, paid_at, due_date)";
  const colsExtras = opts.extras ? `, created_at, preferred_channel, ${CAMPOS_QUALIFICACAO.join(", ")}` : "";
  const BLOCO = 1000;
  const limite = Math.max(BLOCO, opts.limite ?? 5000);
  const buscar = async (fin: string, extras: string) => {
    const base = () => supabase.from("clients").select(`id, name, document, email, phone, notes${extras}, processes(id, numero_mask), ${fin}`).eq("office_id", office.id);
    // Desempate pelo id: nomes iguais não podem trocar de ordem entre um bloco e outro.
    const bloco = (de: number, porNome: boolean) => {
      const b = porNome ? base().ilike("name", `%${q.replace(/[%_,()\\]/g, " ")}%`) : needle.length >= 2 ? base().ilike("search_text", `%${needle}%`) : base();
      return b.order("name").order("id").range(de, de + BLOCO - 1);
    };
    // Lê até limite + 1 linha: a linha a mais só serve para saber se a lista foi cortada.
    const ler = async (porNome: boolean) => {
      const data: unknown[] = [];
      for (let de = 0; de <= limite; de += BLOCO) {
        const r = await bloco(de, porNome);
        if (r.error) return { data: null, error: r.error };
        data.push(...(r.data ?? []));
        if ((r.data ?? []).length < BLOCO) break;
      }
      return { data, error: null };
    };
    let r = await ler(false);
    // Sem a coluna search_text (migração não aplicada): cai para busca simples por nome.
    if (r.error && needle.length >= 2 && /search_text/.test(r.error.message)) r = await ler(true);
    return r;
  };
  let res = await buscar(colsFin, colsExtras);
  if (res.error && colsExtras) res = await buscar(colsFin, opts.extras ? ", created_at" : "");
  if (res.error && /open_cents|canceled_at/.test(res.error.message)) res = await buscar(colsFinAntigo, opts.extras ? ", created_at" : "");

  const prazoPorProc = new Map<string, string>();
  for (let de = 0; de < 20_000; de += BLOCO) {
    const { data: dls } = await supabase.from("deadlines").select("id, process_id, data_fim").eq("office_id", office.id)
      .in("status", ["sugerido", "confirmado"]).is("done_at", null).not("process_id", "is", null)
      .gte("data_fim", hoje).lte("data_fim", em7).order("data_fim").order("id").range(de, de + BLOCO - 1);
    const lote = (dls ?? []) as { process_id: string; data_fim: string }[];
    for (const d of lote) if (!prazoPorProc.has(d.process_id)) prazoPorProc.set(d.process_id, d.data_fim);
    if (lote.length < BLOCO) break;
  }

  const lidos = (res.data ?? []) as unknown as Row[];
  const truncado = lidos.length > limite;
  const all: ClienteLista[] = lidos.slice(0, limite).map((c) => {
    const procs = c.processes ?? [];
    // Sem acesso ao financeiro a RLS devolve a lista vazia: não mostramos valores (nem "R$ 0").
    const saldo = (f: NonNullable<Row["financial_entries"]>[number]) =>
      f.canceled_at ? 0 : f.open_cents != null ? Number(f.open_cents) : f.paid_at ? 0 : Number(f.amount_cents || 0);
    const abertos = verFin ? (c.financial_entries ?? []).filter((f) => f.kind === "receita" && saldo(f) > 0) : [];
    const vencido = abertos.filter((f) => f.due_date && f.due_date < hoje).reduce((s, f) => s + saldo(f), 0);
    const aVencer = abertos.filter((f) => !f.due_date || f.due_date >= hoje).reduce((s, f) => s + saldo(f), 0);
    let prazo: string | null = null;
    for (const p of procs) { const d = prazoPorProc.get(p.id); if (d && (!prazo || d < prazo)) prazo = d; }
    return { ...c, procs, vencido, aVencer, prazo, semContato: !c.phone && !c.email };
  });
  const passa = (f: Filtro, c: ClienteLista) =>
    f === "prazo7" ? !!c.prazo : f === "vencido" ? c.vencido > 0 : f === "sem_contato" ? c.semContato : f === "sem_processo" ? c.procs.length === 0 : true;
  const contagem = Object.fromEntries(FILTROS.map(([k]) => [k, all.filter((c) => passa(k, c)).length])) as Record<Filtro, number>;
  const rows = all.filter((c) => passa(opts.filtro, c));
  // Com busca, "contagem" vale só para os resultados: o total da carteira vem de uma contagem à parte.
  const totalCarteira = needle.length >= 2 && !opts.extras
    ? ((await supabase.from("clients").select("id", { count: "exact", head: true }).eq("office_id", office.id)).count ?? null)
    : null;
  return { rows, contagem, totalCarteira, verFin, hoje, q, erro: !!res.error, truncado, limite };
}
