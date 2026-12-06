import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MessageCircle, Phone } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { brl } from "@/lib/plans";
import { formatDoc, maskPhone, onlyDigits } from "@/lib/doc";
import { Empty, SectionHeader, dmy, diaBR, addDiasISO, IconeEvento, TIPO_EVENTO } from "@/components/app/bits";
import { Pasta } from "@/components/illustrations";
import { SeloPrazo } from "../../processos/visual";

/** Caixa tracejada para listas vazias dentro de uma seção (mais leve que o estado vazio com desenho). */
const VAZIO_LEVE = "rounded-[14px] border border-dashed border-line px-5 py-5 font-voice text-[0.9375rem] leading-6";
import { CopiarQualificacao } from "./copiar-qualificacao";
import { CAMPOS_QUALIFICACAO, enderecoTexto, estadoCivilLabel, tipoDe, type Qualificacao } from "../qualificacao";
import { ClientForm, DeleteClientButton } from "./editor";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { can } from "@/lib/permissions";
import { SemAcesso } from "../../publicacoes/_components/sem-acesso";

export const metadata: Metadata = { title: "Cliente" };

type Cliente = {
  id: string; name: string; document: string | null; email: string | null; phone: string | null; notes: string | null;
  created_at: string; preferred_channel?: string | null;
} & Qualificacao;
type Ev = { id: string; title: string; kind: string; starts_at: string; all_day: boolean; process_id: string | null };
type Tarefa = { id: string; title: string; col: string; due_date: string | null; process_id: string | null };
const CANAL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", ligacao: "ligação", email: "e-mail", nenhum: "não contatar" };

type Proc = { id: string; numero_mask: string | null; tribunal: string | null; classe: string | null; status: string };
type Fin = { id: string; kind: string; description: string; amount_cents: number; due_date: string | null; paid_at: string | null; open_cents?: number | null; canceled_at?: string | null };
/** Saldo em aberto do título: open_cents (20261206000001) ou, sem a migração, o valor cheio se não pago. */
const saldo = (f: Fin) => (f.canceled_at ? 0 : f.open_cents != null ? Number(f.open_cents) : f.paid_at ? 0 : Number(f.amount_cents || 0));
type Dl = { id: string; title: string; data_fim: string | null; status: string; process_id: string | null; publication_id: string | null };

export default async function ClienteDetalhe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Inexistente ou de outro escritório: 404 de verdade (app/not-found.tsx), como em processos/[id].
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requireOffice();
  // cliente.ver: sem a permissão, nem consulta (documento, e-mail e telefone são dados pessoais).
  if (!(await can(ctx, "cliente.ver"))) return <SemAcesso titulo="Sem acesso aos clientes" texto="Sua função não permite ver clientes. Peça acesso a um sócio." />;
  const { supabase, office, role } = ctx;
  const base = "id, name, document, email, phone, notes, created_at";
  // Com a qualificação (20261208000500_1); sem ela, só com o canal preferido; sem ele, o básico.
  const r0 = await supabase.from("clients").select(`${base}, preferred_channel, ${CAMPOS_QUALIFICACAO.join(", ")}`).eq("id", id).eq("office_id", office.id).maybeSingle();
  const r1 = r0.error ? await supabase.from("clients").select(`${base}, preferred_channel`).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const r2 = r1?.error ? await supabase.from("clients").select(base).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const c = ((r2 ? r2.data : r1 ? r1.data : r0.data) ?? null) as Cliente | null;
  const qualifDisponivel = !r0.error;
  if (!c) notFound();
  // "Vigiar o nome no DJEN" (clients.vigiar_nome, 20261208000700_1); sem a coluna, o interruptor não aparece.
  const rv = await supabase.from("clients").select("vigiar_nome").eq("id", id).eq("office_id", office.id).maybeSingle();
  const vigiarNome = rv.error ? null : !!(rv.data as { vigiar_nome?: boolean | null } | null)?.vigiar_nome;
  const canal = c.preferred_channel ?? null;
  const fone = onlyDigits(c.phone);
  const foneIntl = fone.length >= 10 && !fone.startsWith("55") ? `55${fone}` : fone;
  type Contato = { key: string; label: string; href: string; icon: typeof Mail; externo: boolean };
  const contatos: Contato[] = [];
  if (fone.length >= 10) contatos.push({ key: "whatsapp", label: "WhatsApp", href: `https://wa.me/${foneIntl}`, icon: MessageCircle, externo: true });
  if (fone.length >= 8) contatos.push({ key: "ligacao", label: "Ligar", href: foneIntl.length >= 12 ? `tel:+${foneIntl}` : `tel:${fone}`, icon: Phone, externo: false });
  if (c.email) contatos.push({ key: "email", label: "E-mail", href: `mailto:${c.email}`, icon: Mail, externo: false });
  const hoje = hojeBR();

  // Títulos em aberto: com o financeiro novo, open_cents > 0 (desconta parciais, ignora cancelados); sem ele, paid_at nulo.
  const finsQ = async (): Promise<Fin[]> => {
    const fb = () => supabase.from("financial_entries").select("id, kind, description, amount_cents, due_date, paid_at")
      .eq("office_id", office.id).eq("client_id", id).eq("kind", "receita").is("paid_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(200);
    const r = await supabase.from("financial_entries").select("id, kind, description, amount_cents, due_date, paid_at, open_cents, canceled_at")
      .eq("office_id", office.id).eq("client_id", id).eq("kind", "receita").gt("open_cents", 0).is("canceled_at", null)
      .order("due_date", { ascending: true, nullsFirst: false }).limit(200);
    if (!r.error) return (r.data ?? []) as Fin[];
    const r2 = await fb();
    return (r2.data ?? []) as Fin[];
  };
  const [{ data: procsRaw }, fins, verFin, podeExcluir] = await Promise.all([
    supabase.from("processes").select("id, numero_mask, tribunal, classe, status").eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(200),
    finsQ(),
    podeVerFinanceiro(ctx).catch(() => true),
    role === "owner" || role === "admin" ? Promise.resolve(true) : can(ctx, "cliente.excluir"),
  ]);
  const procs = (procsRaw ?? []) as Proc[];

  // Próximos prazos dos processos do cliente (abertos: sugerido ou confirmado)
  let dls: Dl[] = [];
  if (procs.length) {
    const { data } = await supabase.from("deadlines").select("id, title, data_fim, status, process_id, publication_id")
      .eq("office_id", office.id).in("process_id", procs.map((p) => p.id)).in("status", ["sugerido", "confirmado"]).is("done_at", null)
      .order("data_fim", { ascending: true, nullsFirst: false }).limit(50);
    dls = (data ?? []) as Dl[];
  }
  // Agenda (atendimentos, audiências) e tarefas: ligados ao cliente ou a um processo dele.
  const procIds = procs.map((p) => p.id);
  const nomeProc = new Map(procs.map((p) => [p.id, p.numero_mask ?? "processo"]));
  const desde = `${addDiasISO(hoje, -180)}T00:00:00-03:00`;
  const evCols = "id, title, kind, starts_at, all_day, process_id";
  const inicioHoje = Date.parse(`${hoje}T00:00:00-03:00`);
  const inicioHojeISO = `${hoje}T00:00:00-03:00`;
  // Próximos e passados em consultas separadas: com muitos eventos, os próximos não podem ficar de fora do limite.
  const semEv = Promise.resolve({ data: [] as Ev[], error: null });
  const [evCliProx, evCliPass, evProcProx, evProcPass, tkCli, tkProc] = await Promise.all([
    supabase.from("events").select(evCols).eq("office_id", office.id).eq("client_id", id).gte("starts_at", inicioHojeISO).order("starts_at").limit(50),
    supabase.from("events").select(evCols).eq("office_id", office.id).eq("client_id", id).gte("starts_at", desde).lt("starts_at", inicioHojeISO).order("starts_at", { ascending: false }).limit(10),
    procIds.length ? supabase.from("events").select(evCols).eq("office_id", office.id).in("process_id", procIds).gte("starts_at", inicioHojeISO).order("starts_at").limit(50) : semEv,
    procIds.length ? supabase.from("events").select(evCols).eq("office_id", office.id).in("process_id", procIds).gte("starts_at", desde).lt("starts_at", inicioHojeISO).order("starts_at", { ascending: false }).limit(10) : semEv,
    supabase.from("tasks").select("id, title, col, due_date, process_id").eq("office_id", office.id).eq("client_id", id).neq("col", "feito").is("archived_at", null).limit(100),
    procIds.length ? supabase.from("tasks").select("id, title, col, due_date, process_id").eq("office_id", office.id).in("process_id", procIds).neq("col", "feito").is("archived_at", null).limit(100)
      : Promise.resolve({ data: [] as Tarefa[], error: null }),
  ]);
  const unicos = <T extends { id: string }>(...ls: (T[] | null | undefined)[]) => { const m = new Map<string, T>(); for (const l of ls) for (const x of l ?? []) m.set(x.id, x); return [...m.values()]; };
  // events.client_id só existe depois da migração; sem ela, ficam os eventos dos processos.
  const eventos = unicos<Ev>(
    evCliProx.error ? [] : (evCliProx.data as Ev[]), evCliPass.error ? [] : (evCliPass.data as Ev[]),
    evProcProx.data as Ev[], evProcPass.data as Ev[],
  ).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const proximos = eventos.filter((e) => Date.parse(e.starts_at) >= inicioHoje);
  const passados = eventos.filter((e) => !proximos.includes(e)).reverse().slice(0, 10);
  const tarefas = unicos<Tarefa>(tkCli.error ? [] : (tkCli.data as Tarefa[]), tkProc.data as Tarefa[])
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const horaBR = (ts: string) => new Date(ts).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  const tipo = tipoDe(c);
  const endereco = enderecoTexto(c);

  const proxPorProc = new Map<string, Dl>();
  for (const d of dls) if (d.process_id && !proxPorProc.has(d.process_id)) proxPorProc.set(d.process_id, d);

  const vencidos = fins.filter((f) => f.due_date && f.due_date < hoje);
  const aVencer = fins.filter((f) => !f.due_date || f.due_date >= hoje);
  const soma = (xs: Fin[]) => xs.reduce((s, f) => s + saldo(f), 0);

  return (
    <div className="space-y-6">
      <Link href="/app/clientes" className="btn-link inline-flex items-center gap-1 text-ink-2"><ArrowLeft size={14} strokeWidth={1.75} aria-hidden />Clientes</Link>
      <header className="card flex flex-wrap items-end gap-4 p-6 max-sm:p-5">
        <span aria-hidden className="grid size-14 shrink-0 place-items-center self-start rounded-full border border-brand-100 bg-brand-50 font-display text-2xl font-semibold text-brand-700">{c.name.trim().charAt(0).toUpperCase() || "?"}</span>
        <div className="min-w-0">
          <p className="eyebrow">Cliente · {tipo === "pj" ? "Pessoa jurídica" : "Pessoa física"}</p>
          <h1 className="mt-1.5 text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{c.name}</h1>
          <p className="mt-1.5 font-mono text-[0.8125rem] leading-5 tabular-nums text-ink-2">
            {[c.document ? formatDoc(c.document) : "", c.phone ? maskPhone(c.phone) : "", c.email].filter(Boolean).join(" · ") || <span className="font-sans text-muted">Sem contato cadastrado</span>}
          </p>
          {((tipo === "pj" && c.razao_social && c.razao_social !== c.name) || (tipo === "pf" && [c.nacionalidade, estadoCivilLabel(c.estado_civil), c.profissao].some(Boolean))) && (
            <p className="mt-1 text-small text-muted">
              {tipo === "pj" && c.razao_social && c.razao_social !== c.name ? c.razao_social : ""}
              {tipo === "pf" ? [c.nacionalidade, estadoCivilLabel(c.estado_civil)?.toLowerCase(), c.profissao].filter(Boolean).join(", ") : ""}
            </p>
          )}
          {endereco && <p className="mt-0.5 text-small text-muted">{endereco}</p>}
          {canal && (
            <p className={`mt-1 text-small ${canal === "nenhum" ? "font-semibold text-warn" : "text-muted"}`}>
              {canal === "nenhum" ? "O cliente pediu para não ser contatado." : `Prefere ${CANAL_LABEL[canal] ?? canal}.`}
            </p>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {canal !== "nenhum" && contatos.map(({ key, label, href, icon: Icon, externo }) => (
            <a key={key} href={href} className={canal === key ? "btn-brand" : "btn-ghost"}
              {...(externo ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              aria-label={`${label}${canal === key ? " (canal preferido)" : ""}${externo ? " (abre em nova aba)" : ""}`}>
              <Icon size={15} aria-hidden />{label}
            </a>
          ))}
          <Link href={`/app/processos?novo=1&cliente=${c.id}`} className="btn-ghost">Cadastrar processo</Link>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <section>
            <SectionHeader title="Processos" count={procs.length} voice={procs.length ? "Os casos deste cliente e o próximo prazo de cada um." : undefined} />
            {procs.length ? (
              <ul className="card divide-y divide-line">
                {procs.map((p) => {
                  const d = proxPorProc.get(p.id);
                  return (
                    <li key={p.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-3.5">
                      <div className="min-w-0 flex-1">
                        <Link href={`/app/processos/${p.id}`} className="text-data font-semibold text-ink underline-offset-2 hover:underline">{p.numero_mask}</Link>
                        <span className="mt-0.5 block text-caption text-muted">{[p.tribunal, p.classe].filter(Boolean).join(" · ")}{p.status !== "ativo" ? ` · ${p.status}` : ""}</span>
                      </div>
                      <span className="flex flex-wrap items-center justify-end gap-1.5 text-small text-ink-2">
                        {d ? <><span className="max-w-[22ch] truncate">{d.title}</span><SeloPrazo iso={d.data_fim} hoje={hoje} />{d.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}</> : <span className="text-muted">sem prazo aberto</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty ilustracao={<Pasta size={112} />} title="Nenhum processo ligado a este cliente."
                action={<Link href={`/app/processos?novo=1&cliente=${c.id}`} className="btn-ghost">Cadastrar processo</Link>}>
                Cadastre um processo já com este cliente ou escolha o cliente na ficha de um processo existente.
              </Empty>
            )}
          </section>

          <section aria-labelledby="cli-prazos">
            <SectionHeader id="cli-prazos" title="Prazos em aberto" count={dls.length} voice={dls.length ? "Do mais próximo para o mais distante." : undefined} />
            {dls.length ? (
              <ul className="card divide-y divide-line text-ui font-normal">
                {dls.slice(0, 20).map((d) => (
                  <li key={d.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-3">
                    <span className="min-w-0 flex-1">
                      {d.publication_id ? <Link href={`/app/publicacoes/${d.publication_id}`} className="hover:underline">{d.title}</Link> : d.title}
                      {d.process_id && <span className="mt-0.5 block text-data text-muted">{nomeProc.get(d.process_id)}</span>}
                    </span>
                    <span className="flex items-center gap-1.5 text-small"><SeloPrazo iso={d.data_fim} hoje={hoje} />{d.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}</span>
                  </li>
                ))}
              </ul>
            ) : <p className={VAZIO_LEVE}>Nenhum prazo em aberto nos processos deste cliente.</p>}
          </section>

          <section aria-labelledby="cli-agenda">
            <SectionHeader id="cli-agenda" title="Atendimentos e agenda" count={eventos.length} voice="O que já aconteceu nos últimos 6 meses e o que vem por aí." />
            {eventos.length ? (
              <div className="card divide-y divide-line text-ui font-normal">
                {[["Próximos", proximos], ["Anteriores", passados]].map(([rot, lista]) => (lista as Ev[]).length > 0 && (
                  <div key={rot as string} className="px-5 py-4">
                    <h3 className="eyebrow mb-2">{rot as string}</h3>
                    <ul className="space-y-2">
                      {(lista as Ev[]).map((e) => (
                        <li key={e.id} className="flex items-start gap-2">
                          <IconeEvento kind={e.kind} size={14} className="mt-0.5 text-brand-700" />
                          <span className="min-w-0">
                            <Link href={`/app/agenda?v=dia&d=${diaBR(e.starts_at)}`} className="hover:underline">{e.title}</Link>
                            <span className="mt-0.5 block text-caption tabular text-muted">
                              {(TIPO_EVENTO[e.kind] ?? TIPO_EVENTO.outro).label} · <span className="font-mono">{dmy(diaBR(e.starts_at))}{e.all_day ? "" : ` ${horaBR(e.starts_at)}`}</span>
                              {e.process_id && nomeProc.get(e.process_id) ? <> · <span className="mono">{nomeProc.get(e.process_id)}</span></> : null}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : <p className={VAZIO_LEVE}>Nada marcado com este cliente. Audiências e atendimentos ligados a ele ou aos processos dele aparecem aqui.</p>}
          </section>

          <section aria-labelledby="cli-tarefas">
            <SectionHeader id="cli-tarefas" title="Tarefas em aberto" count={tarefas.length} />
            {tarefas.length ? (
              <ul className="card divide-y divide-line text-ui font-normal">
                {tarefas.slice(0, 20).map((t) => (
                  <li key={t.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-3">
                    <span className="min-w-0 flex-1">
                      <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className="hover:underline">{t.title}</Link>
                      {t.process_id && nomeProc.get(t.process_id) && <span className="mt-0.5 block text-data text-muted">{nomeProc.get(t.process_id)}</span>}
                    </span>
                    <span className="text-small">{t.due_date ? <SeloPrazo iso={t.due_date} hoje={hoje} /> : <span className="text-muted">sem data</span>}</span>
                  </li>
                ))}
              </ul>
            ) : <p className={VAZIO_LEVE}>Nenhuma tarefa em aberto para este cliente.</p>}
          </section>

          {verFin && <section>
            <SectionHeader title="A receber" count={fins.length} />
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <div className={`card p-5 ${vencidos.length ? "border-deadline-critical-line bg-deadline-critical-bg" : ""}`}>
                <p className="eyebrow">Vencido</p>
                <p className={`mono mt-1.5 text-[1.5rem] leading-8 font-semibold ${vencidos.length ? "text-danger" : "text-ink"}`}>{brl(soma(vencidos))}</p>
                <p className="hint"><span className="font-mono tabular-nums">{vencidos.length}</span> lançamento{vencidos.length === 1 ? "" : "s"}</p>
              </div>
              <div className="card p-5">
                <p className="eyebrow">A vencer</p>
                <p className="mono mt-1.5 text-[1.5rem] leading-8 font-semibold text-ink">{brl(soma(aVencer))}</p>
                <p className="hint"><span className="font-mono tabular-nums">{aVencer.length}</span> lançamento{aVencer.length === 1 ? "" : "s"}</p>
              </div>
            </div>
            {fins.length > 0 && (
              <ul className="card divide-y divide-line text-ui font-normal">
                {fins.map((f) => {
                  const venc = !!f.due_date && f.due_date < hoje;
                  return (
                    <li key={f.id} className="flex min-h-11 items-center gap-3 px-5 py-2.5">
                      <span className="min-w-0 flex-1 truncate">{f.description}</span>
                      <span className={`text-caption ${venc ? "font-semibold text-danger" : "text-muted"}`}>{f.due_date ? <>{venc ? "venceu" : "vence"} <span className="font-mono tabular-nums">{dmy(f.due_date)}</span></> : "sem vencimento"}</span>
                      <strong className="text-data font-semibold text-ink">{brl(saldo(f))}</strong>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="hint mt-2"><Link href={`/app/financeiro?tab=receber&cliente=${c.id}`} className="btn-link">Abrir financeiro</Link></p>
          </section>}
        </div>

        <aside className="space-y-4">
          <section className="card p-5">
            <h2 className="mb-3 text-overline text-ink-2">Qualificação para petição</h2>
            <CopiarQualificacao cliente={c} />
            {!qualifDisponivel && <p className="hint mt-2">RG, endereço e PF/PJ ficam disponíveis depois da atualização do banco.</p>}
          </section>
          <section className="card p-5">
            <h2 className="mb-3 text-overline text-ink-2">Dados do cliente</h2>
            <ClientForm id={c.id} initial={c} vigiarNome={vigiarNome} />
          </section>
          {podeExcluir && (
            <section className="card p-5">
              <h2 className="mb-2 text-overline text-danger">Excluir</h2>
              <p className="mb-3 text-sm text-ink-2">Processos e lançamentos deste cliente continuam no sistema, sem cliente.</p>
              <DeleteClientButton id={c.id} name={c.name} />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
