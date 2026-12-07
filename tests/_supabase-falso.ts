/**
 * Cliente Supabase falso, em memória, para testes (não é teste: o glob é tests/*.test.ts).
 * Cobre o que o código usa: from().select/insert/upsert/update/delete com eq, neq, in, not(..., "is", null),
 * gt, gte, lt, lte, is, order, limit, maybeSingle, single, select({count, head}) e rpc().
 * A projeção de colunas é ignorada (devolve a linha inteira); relações embutidas ("tabela(col)") vêm do
 * próprio campo da linha, se o teste o colocar.
 */

export type Linha = Record<string, unknown>;
export type Erro = { message: string; code?: string };
type Res = { data: unknown; error: Erro | null; count?: number | null };

export type OpcoesFalso = {
  /** Colunas únicas por tabela (insert repetido devolve erro 23505). */
  unicos?: Record<string, string[]>;
  /** Tabela que falha em qualquer operação (ex.: migração não aplicada). */
  falhar?: Record<string, Erro>;
  /** Funções RPC. */
  rpc?: Record<string, (args: Record<string, unknown>, db: Record<string, Linha[]>) => Res | Promise<Res>>;
};

export type Operacao = { tabela: string; op: string; payload?: unknown; filtros: string[] };

let seq = 0;
const novoId = () => `id_${++seq}`;

export function supabaseFalso(inicial: Record<string, Linha[]> = {}, opts: OpcoesFalso = {}) {
  const db: Record<string, Linha[]> = {};
  for (const [t, rows] of Object.entries(inicial)) db[t] = rows.map((r) => ({ ...r }));
  const log: Operacao[] = [];
  const tabela = (t: string) => (db[t] ??= []);

  class Q implements PromiseLike<Res> {
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private payload: unknown;
    private filtros: ((r: Linha) => boolean)[] = [];
    private desc: string[] = [];
    private retorna = false;
    private head = false;
    private contar = false;
    private um: "maybe" | "single" | null = null;
    private lim: number | null = null;
    private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
    private t: string;
    constructor(t: string) { this.t = t; }

    select(_cols?: string, o?: { count?: string; head?: boolean }) {
      if (this.op === "select") { this.head = !!o?.head; this.contar = !!o?.count; } else this.retorna = true;
      return this;
    }
    insert(p: unknown) { this.op = "insert"; this.payload = p; return this; }
    upsert(p: unknown, o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) { this.op = "upsert"; this.payload = p; this.upsertOpts = o; return this; }
    update(p: unknown) { this.op = "update"; this.payload = p; return this; }
    delete() { this.op = "delete"; return this; }
    private f(desc: string, fn: (r: Linha) => boolean) { this.filtros.push(fn); this.desc.push(desc); return this; }
    eq(c: string, v: unknown) { return this.f(`${c}=${String(v)}`, (r) => r[c] === v); }
    neq(c: string, v: unknown) { return this.f(`${c}!=${String(v)}`, (r) => r[c] !== v); }
    in(c: string, vs: readonly unknown[]) { return this.f(`${c} in ${vs.join(",")}`, (r) => vs.includes(r[c])); }
    is(c: string, v: unknown) { return this.f(`${c} is ${String(v)}`, (r) => (r[c] ?? null) === v); }
    not(c: string, op: string, v: unknown) {
      if (op !== "is") throw new Error(`supabaseFalso: not(${op}) não suportado`);
      return this.f(`${c} not is ${String(v)}`, (r) => (r[c] ?? null) !== v);
    }
    gt(c: string, v: string | number) { return this.f(`${c}>${v}`, (r) => r[c] != null && (r[c] as string | number) > v); }
    gte(c: string, v: string | number) { return this.f(`${c}>=${v}`, (r) => r[c] != null && (r[c] as string | number) >= v); }
    lt(c: string, v: string | number) { return this.f(`${c}<${v}`, (r) => r[c] != null && (r[c] as string | number) < v); }
    lte(c: string, v: string | number) { return this.f(`${c}<=${v}`, (r) => r[c] != null && (r[c] as string | number) <= v); }
    order() { return this; }
    limit(n: number) { this.lim = n; return this; }
    maybeSingle() { this.um = "maybe"; return this; }
    single() { this.um = "single"; return this; }

    private casa(r: Linha) { return this.filtros.every((fn) => fn(r)); }
    /** Linhas devolvidas por insert/upsert/update/delete com .select() (e .maybeSingle()/.single()). */
    private saida(rows: Linha[]) { return !this.retorna ? null : this.um ? rows[0] ?? null : rows; }

    private executar(): Res {
      log.push({ tabela: this.t, op: this.op, payload: this.payload, filtros: this.desc });
      const erro = opts.falhar?.[this.t];
      if (erro) return { data: null, error: erro };
      const rows = tabela(this.t);
      const lista = (p: unknown) => (Array.isArray(p) ? p : [p]) as Linha[];

      if (this.op === "select") {
        let out = rows.filter((r) => this.casa(r)).map((r) => ({ ...r }));
        const total = out.length;
        if (this.lim != null) out = out.slice(0, this.lim);
        if (this.head) return { data: null, error: null, count: total };
        if (this.um) {
          if (this.um === "single" && out.length !== 1) return { data: null, error: { message: "nenhuma linha", code: "PGRST116" } };
          return { data: out[0] ?? null, error: null };
        }
        return { data: out, error: null, count: this.contar ? total : null };
      }
      if (this.op === "insert") {
        const novos: Linha[] = [];
        for (const p of lista(this.payload)) {
          const r: Linha = { id: novoId(), ...p };
          const cols = opts.unicos?.[this.t];
          if (cols && rows.some((x) => cols.every((c) => x[c] === r[c]))) {
            return { data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } };
          }
          rows.push(r); novos.push({ ...r });
        }
        return { data: this.saida(novos), error: null };
      }
      if (this.op === "upsert") {
        const cols = (this.upsertOpts.onConflict ?? "id").split(",").map((s) => s.trim());
        const afetados: Linha[] = [];
        for (const p of lista(this.payload)) {
          const ex = rows.find((x) => cols.every((c) => x[c] === p[c]));
          if (ex) {
            if (this.upsertOpts.ignoreDuplicates) continue;
            Object.assign(ex, p); afetados.push({ ...ex });
          } else {
            const r = { id: novoId(), ...p }; rows.push(r); afetados.push({ ...r });
          }
        }
        return { data: this.saida(afetados), error: null };
      }
      if (this.op === "update") {
        const alvo = rows.filter((r) => this.casa(r));
        for (const r of alvo) Object.assign(r, this.payload as Linha);
        return { data: this.saida(alvo.map((r) => ({ ...r }))), error: null };
      }
      // delete
      const ficam = rows.filter((r) => !this.casa(r));
      const saem = rows.filter((r) => this.casa(r));
      db[this.t] = ficam;
      return { data: this.saida(saem), error: null };
    }

    then<A = Res, B = never>(ok?: ((v: Res) => A | PromiseLike<A>) | null, err?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
      return Promise.resolve().then(() => this.executar()).then(ok, err);
    }
  }

  const sb = {
    from: (t: string) => new Q(t),
    rpc: async (nome: string, args: Record<string, unknown>) => {
      log.push({ tabela: `rpc:${nome}`, op: "rpc", payload: args, filtros: [] });
      const fn = opts.rpc?.[nome];
      if (!fn) return { data: null, error: { message: `function ${nome} does not exist`, code: "42883" } };
      return fn(args, db);
    },
  };
  return { sb, db, log };
}
