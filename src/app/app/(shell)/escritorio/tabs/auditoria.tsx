import Link from "next/link";
import { Download } from "lucide-react";
import { Empty } from "@/components/app/bits";
import { Escudo, Lupa } from "@/components/illustrations";
import { createAdminClient } from "@/lib/supabase/server";
import { AUDIT_GROUPS, auditTitle, auditDetail, auditHref, auditOrFilter } from "../lib";
import { NEGADO, type EscCtx, type EscSearch } from "./types";

const POR_PAGINA = 50;
const ymdBr = (s: string) => s.split("-").reverse().join("/");
const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isUuid = (s?: string) => !!s && /^[0-9a-f-]{36}$/i.test(s);

export async function AuditoriaTab({ ctx, sp }: { ctx: EscCtx; sp: EscSearch }) {
  const { office, perms } = ctx;
  if (!perms.has("auditoria.ver")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const page = Math.max(1, Math.min(1000, Number.parseInt(sp.p ?? "1", 10) || 1));
  const quem = isUuid(sp.quem) ? sp.quem! : "";
  const acao = AUDIT_GROUPS.some(([k]) => k === sp.acao) ? sp.acao! : "";
  const de = isDate(sp.de) ? sp.de! : "";
  const ate = isDate(sp.ate) ? sp.ate! : "";

  // leitura pela service role com filtro explícito (a permissão foi conferida acima)
  const admin = createAdminClient();
  let q = admin.from("activity_log").select("id, action, entity, entity_id, meta, created_at, user_id", { count: "exact" }).eq("office_id", office.id);
  if (quem) q = q.eq("user_id", quem);
  const filtroAcao = auditOrFilter(acao);
  if (filtroAcao) q = q.or(filtroAcao);
  if (de) q = q.gte("created_at", `${de}T00:00:00-03:00`);
  if (ate) q = q.lte("created_at", `${ate}T23:59:59.999-03:00`);
  const from = (page - 1) * POR_PAGINA;
  const [{ data: logs, count }, { data: members }] = await Promise.all([
    q.order("created_at", { ascending: false }).range(from, from + POR_PAGINA - 1),
    admin.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id),
  ]);
  const pessoas = ((members ?? []) as unknown as { user_id: string; profiles: { full_name: string | null; email: string } | null }[])
    .map((m) => ({ id: m.user_id, name: m.profiles?.full_name || m.profiles?.email || "Pessoa" }));
  const faltam = [...new Set((logs ?? []).map((l) => l.user_id).filter((id): id is string => !!id && !pessoas.some((p) => p.id === id)))];
  const { data: antigos } = faltam.length ? await admin.from("profiles").select("id, full_name, email").in("id", faltam) : { data: [] as { id: string; full_name: string | null; email: string }[] };
  const nome = (id: string | null) => {
    if (!id) return "Sistema";
    const p = pessoas.find((x) => x.id === id);
    if (p) return p.name;
    const a = (antigos ?? []).find((x) => x.id === id);
    return a ? `${a.full_name || a.email} (saiu)` : "Pessoa removida";
  };
  const total = count ?? 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const qs = (extra: Record<string, string | number>) => {
    const u = new URLSearchParams({ parte: "auditoria" });
    if (quem) u.set("quem", quem); if (acao) u.set("acao", acao); if (de) u.set("de", de); if (ate) u.set("ate", ate);
    for (const [k, v] of Object.entries(extra)) u.set(k, String(v));
    return `/app/escritorio?${u.toString()}`;
  };
  const csv = new URLSearchParams({ format: "csv", table: "activity_log" });
  if (quem) csv.set("quem", quem); if (acao) csv.set("acao", acao); if (de) csv.set("de", de); if (ate) csv.set("ate", ate);
  const filtrado = !!(quem || acao || de || ate);
  // "De" depois de "Até": nenhuma data cabe no período; avisa em vez de só mostrar a lista vazia.
  const periodoInvalido = !!(de && ate && de > ate);

  return (
    <div className="space-y-4">
      <form method="get" action="/app/escritorio" className="card grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto_auto_auto] sm:items-end" aria-label="Filtrar a trilha">
        <input type="hidden" name="parte" value="auditoria" />
        <div>
          <label className="label" htmlFor="au-quem">Quem</label>
          <select id="au-quem" name="quem" className="input" defaultValue={quem}>
            <option value="">Todas as pessoas</option>
            {pessoas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="au-acao">O quê</label>
          <select id="au-acao" name="acao" className="input" defaultValue={acao}>
            <option value="">Tudo</option>
            {AUDIT_GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="au-de">De</label>
          <input id="au-de" name="de" type="date" className="input" defaultValue={de}
            aria-invalid={periodoInvalido || undefined} aria-describedby={periodoInvalido ? "au-periodo" : undefined} />
        </div>
        <div>
          <label className="label" htmlFor="au-ate">Até</label>
          <input id="au-ate" name="ate" type="date" className="input" defaultValue={ate}
            aria-invalid={periodoInvalido || undefined} aria-describedby={periodoInvalido ? "au-periodo" : undefined} />
        </div>
        <div className="flex gap-2">
          <button className="btn-primary">Filtrar</button>
          {filtrado && <Link href="/app/escritorio?parte=auditoria" className="btn-ghost">Limpar</Link>}
        </div>
      </form>
      {periodoInvalido && (
        <p id="au-periodo" role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">
          Período inválido: a data “De” ({ymdBr(de)}) é depois da data “Até” ({ymdBr(ate)}). Ajuste as datas e filtre de novo.
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3 text-sm">
        <div className="mr-auto">
          <h2 className="text-overline text-ink-2">Trilha de auditoria <span className="font-mono font-medium tracking-normal text-muted" role="status">· <span className="tabular-nums">{total.toLocaleString("pt-BR")}</span><span className="sr-only"> registro(s){filtrado ? " com estes filtros" : ""}</span></span></h2>
          <p className="mt-1 font-voice text-[1.0625rem] leading-6">Quem fez o quê, e quando. Nada se apaga daqui.</p>
        </div>
        <a className="btn-ghost" href={`/api/export?${csv.toString()}`}><Download size={15} aria-hidden /> Baixar CSV</a>
      </div>

      {logs?.length ? (
        <div className="card relative overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Trilha de auditoria, mais recentes primeiro</caption>
            <thead><tr><th scope="col" className="px-3 py-2.5">Quando</th><th scope="col" className="px-3 py-2.5">Quem</th><th scope="col" className="px-3 py-2.5">O quê</th></tr></thead>
            <tbody>
              {logs.map((l) => {
                const href = auditHref(l);
                const det = auditDetail(l);
                return (
                  <tr key={l.id} className="align-top transition-quick">
                    <td className="text-data whitespace-nowrap p-3 text-ink-2">{new Date(l.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="p-3">{nome(l.user_id)}</td>
                    <td className="p-3">
                      {href ? <Link href={href} className="font-medium hover:underline">{auditTitle(l.action)}</Link> : <span className="font-medium">{auditTitle(l.action)}</span>}
                      {det && <span className="block text-small font-normal text-muted">{det}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        filtrado ? (
          <Empty ilustracao={<Lupa size={120} />} title="Nada com estes filtros" action={<Link className="btn-ghost" href="/app/escritorio?parte=auditoria">Ver tudo</Link>} />
        ) : (
          <Empty ilustracao={<Escudo size={120} />} title="Nada registrado ainda">
            Cadastros, alterações, exclusões e acessos da equipe aparecem aqui, com data e autor.
          </Empty>
        )
      )}

      {paginas > 1 && (
        <nav aria-label="Páginas da trilha" className="flex items-center justify-between text-sm">
          {page > 1 ? <Link className="btn-ghost" href={qs({ p: page - 1 })} rel="prev">Anteriores</Link> : <span />}
          <span className="text-muted">Página <span className="font-mono tabular-nums text-ink-2">{page}</span> de <span className="font-mono tabular-nums text-ink-2">{paginas}</span></span>
          {page < paginas ? <Link className="btn-ghost" href={qs({ p: page + 1 })} rel="next">Próximos</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
