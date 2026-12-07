import Link from "@/components/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MessageCircle, Phone } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { brl } from "@/lib/plans";
import { formatDoc, maskPhone, onlyDigits } from "@/lib/doc";
import { Empty, SectionHeader, dmy, diaBR, addDiasISO, IconeEvento, TIPO_EVENTO } from "@/components/app/bits";
import { Moeda, Pasta } from "@/components/illustrations";
import { TIPO_CONTRATO, TIPO_LEVANTAMENTO } from "@/components/app/financeiro/money";
import { SeloPrazo } from "../../processos/visual";
import { areaLabel, POLO_CURTO, type Polo } from "../../processos/dados";
import { CopiarQualificacao } from "./copiar-qualificacao";
import { CAMPOS_QUALIFICACAO, enderecoTexto, estadoCivilLabel, tipoDe, type Qualificacao } from "../qualificacao";
import { iniciais, lerBloqueios, tituloPorPartes, type Bloqueios } from "../regras";
import { AcoesCliente } from "./acoes";
import { Anotacoes, type Anotacao } from "./anotacoes";
import { DocumentosCliente, type DocCliente } from "./docs-cliente";
import { Privacidade } from "./privacidade";
import { NovoLancamentoCliente } from "./financeiro-cliente";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { permsFor } from "@/lib/permissions";
import { SemAcesso } from "../../publicacoes/_components/sem-acesso";
import { HistoricoExplicacoes } from "@/components/app/explicar-cliente/servidor";

export const metadata: Metadata = { title: "Cliente" };

/** Caixa tracejada para listas vazias dentro de uma seção (mais leve que o estado vazio com desenho). */
const VAZIO_LEVE = "break-words rounded-[14px] border border-dashed border-line px-5 py-5 font-voice text-[0.9375rem] leading-6";

type Cliente = {
  id: string; name: string; document: string | null; email: string | null; phone: string | null; notes: string | null;
  created_at: string; preferred_channel?: string | null;
} & Qualificacao;
type Ev = { id: string; title: string; kind: string; starts_at: string; all_day: boolean; process_id: string | null };
type Tarefa = { id: string; title: string; col: string; due_date: string | null; process_id: string | null };
const CANAL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", ligacao: "ligação", email: "e-mail", nenhum: "não contatar" };

type Proc = { id: string; numero_mask: string | null; tribunal: string | null; classe: string | null; status: string; area?: string | null; polo?: string | null };
type Fin = { id: string; kind: string; description: string; amount_cents: number; due_date: string | null; paid_at: string | null; open_cents?: number | null; canceled_at?: string | null };
/** Saldo em aberto do título: open_cents (20261206000001) ou, sem a migração, o valor cheio se não pago. */
const saldo = (f: Fin) => (f.canceled_at ? 0 : f.open_cents != null ? Number(f.open_cents) : f.paid_at ? 0 : Number(f.amount_cents || 0));
type Dl = { id: string; title: string; data_fim: string | null; status: string; process_id: string | null; publication_id: string | null };
type Pub = { id: string; tipo_comunicacao: string | null; tipo_documento: string | null; data_disponibilizacao: string; orgao: string | null; status: string; process_id: string | null };
type Contrato = { id: string; kind: string; description: string; total_cents: number | null; monthly_cents: number | null; installments: number | null; success_pct: number | null; status: string };
type Lev = { id: string; kind: string; received_on: string; gross_cents: number; client_cents: number; transfer_status: string };

const ABAS = [["visao", "Visão geral"], ["anotacoes", "Anotações"], ["documentos", "Documentos"], ["financeiro", "Financeiro"], ["privacidade", "Privacidade"]] as const;
type Aba = (typeof ABAS)[number][0];
const STATUS_PUB: Record<string, string> = { nova: "Nova", lida: "Lida", arquivada: "Arquivada" };
const ERRO_EXPORTAR: Record<string, string> = {
  negado: "Sua função não permite exportar os dados. Fale com um(a) sócio(a).",
  limite: "Muitas exportações nesta hora. Tente de novo mais tarde.",
  falha: "Não foi possível gerar a exportação agora. Tente de novo em instantes.",
};
type DbErr = { code?: string; message?: string } | null;
const faltaNoBanco = (e: DbErr) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42883" || /does not exist|could not find/i.test(e.message ?? ""));

export default async function ClienteDetalhe({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aba?: string; editar?: string; exportar?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  // Inexistente ou de outro escritório: 404 de verdade (app/not-found.tsx), como em processos/[id].
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requireOffice();
  const perms = await permsFor(ctx);
  // cliente.ver: sem a permissão, nem consulta (documento, e-mail e telefone são dados pessoais).
  if (!perms.has("cliente.ver")) return <SemAcesso titulo="Sem acesso aos clientes" texto="Sua função não permite ver clientes. Peça acesso a um(a) sócio(a)." />;
  const { supabase, office, role } = ctx;
  const socio = role === "owner" || role === "admin";
  const podeEditar = socio || perms.has("cliente.editar");
  const podeExcluir = socio || perms.has("cliente.excluir");
  const podeExportar = perms.has("cliente.exportar") || perms.has("dados.exportar");
  const podeJuntar = socio || perms.has("cliente.juntar");
  const podeAnonimizar = socio || perms.has("cliente.anonimizar");
  const podeConsentimento = socio || perms.has("cliente.consentimento");
  const podeEnviarDoc = socio || perms.has("documento.enviar");
  const podeCriarProcesso = socio || perms.has("processo.criar");
  const podeAgenda = socio || perms.has("agenda.editar");

  const base = "id, name, document, email, phone, notes, created_at";
  // Com a qualificação (20261208000500_1); sem ela, só com o canal preferido; sem ele, o básico.
  const r0 = await supabase.from("clients").select(`${base}, preferred_channel, ${CAMPOS_QUALIFICACAO.join(", ")}`).eq("id", id).eq("office_id", office.id).maybeSingle();
  const r1 = r0.error ? await supabase.from("clients").select(`${base}, preferred_channel`).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const r2 = r1?.error ? await supabase.from("clients").select(base).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const c = ((r2 ? r2.data : r1 ? r1.data : r0.data) ?? null) as Cliente | null;
  const qualifDisponivel = !r0.error;
  if (!c) notFound();
  // Colunas mais novas: vigiar_nome (20261208000700_1); canais_bloqueados e anonymized_at (20261210000600_1).
  const rx = await supabase.from("clients").select("vigiar_nome, canais_bloqueados, anonymized_at").eq("id", id).eq("office_id", office.id).maybeSingle();
  const rv = rx.error ? await supabase.from("clients").select("vigiar_nome").eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const extra = ((rv ? rv.data : rx.data) ?? {}) as { vigiar_nome?: boolean | null; canais_bloqueados?: unknown; anonymized_at?: string | null };
  const vigiarNome = (rv ? rv.error : rx.error) ? null : !!extra.vigiar_nome;
  const lgpdDisponivel = !rx.error;
  const bloqueios: Bloqueios = lerBloqueios(extra.canais_bloqueados);
  const anonimizadoEm = extra.anonymized_at ?? null;

  const verFin = await podeVerFinanceiro(ctx).catch(() => true);
  const abasVisiveis = ABAS.filter(([k]) => verFin || k !== "financeiro");
  const aba: Aba = (abasVisiveis.find(([k]) => k === sp.aba)?.[0] ?? "visao") as Aba;

  const canal = c.preferred_channel ?? null;
  const fone = onlyDigits(c.phone);
  const foneIntl = fone.length >= 10 && !fone.startsWith("55") ? `55${fone}` : fone;
  type Contato = { key: "whatsapp" | "ligacao" | "email"; label: string; href: string; icon: typeof Mail; externo: boolean };
  const contatos: Contato[] = [];
  if (fone.length >= 10) contatos.push({ key: "whatsapp", label: "WhatsApp", href: `https://wa.me/${foneIntl}`, icon: MessageCircle, externo: true });
  if (fone.length >= 8) contatos.push({ key: "ligacao", label: "Ligar", href: foneIntl.length >= 12 ? `tel:+${foneIntl}` : `tel:${fone}`, icon: Phone, externo: false });
  if (c.email) contatos.push({ key: "email", label: "E-mail", href: `mailto:${c.email}`, icon: Mail, externo: false });
  // Canal bloqueado a pedido do titular (aba Privacidade) não aparece como botão.
  const contatosLiberados = contatos.filter((x) => !bloqueios[x.key]);
  const hoje = hojeBR();
  const semContato = !c.phone && !c.email;
  const primeiroNome = c.name.trim().split(/\s+/)[0] ?? c.name;

  // Processos (com área e polo, se as colunas existirem)
  const rp = await supabase.from("processes").select("id, numero_mask, tribunal, classe, status, area, polo").eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(200);
  const procsRaw = rp.error
    ? (await supabase.from("processes").select("id, numero_mask, tribunal, classe, status").eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(200)).data
    : rp.data;
  const procs = (procsRaw ?? []) as Proc[];
  const procIds = procs.map((p) => p.id);
  const nomeProc = new Map(procs.map((p) => [p.id, p.numero_mask ?? "processo"]));

  // Títulos em aberto: com o financeiro novo, open_cents > 0 (desconta parciais, ignora cancelados); sem ele, paid_at nulo.
  const finsQ = async (): Promise<Fin[]> => {
    if (!verFin) return [];
    const r = await supabase.from("financial_entries").select("id, kind, description, amount_cents, due_date, paid_at, open_cents, canceled_at")
      .eq("office_id", office.id).eq("client_id", id).eq("kind", "receita").gt("open_cents", 0).is("canceled_at", null)
      .order("due_date", { ascending: true, nullsFirst: false }).limit(200);
    if (!r.error) return (r.data ?? []) as Fin[];
    const r2 = await supabase.from("financial_entries").select("id, kind, description, amount_cents, due_date, paid_at")
      .eq("office_id", office.id).eq("client_id", id).eq("kind", "receita").is("paid_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(200);
    return (r2.data ?? []) as Fin[];
  };
  const fins = aba === "visao" || aba === "financeiro" ? await finsQ() : [];
  const vencidos = fins.filter((f) => f.due_date && f.due_date < hoje);
  const aVencer = fins.filter((f) => !f.due_date || f.due_date >= hoje);
  const soma = (xs: Fin[]) => xs.reduce((s, f) => s + saldo(f), 0);
  const tipo = tipoDe(c);

  /* ---------------- Cabeçalho e abas ---------------- */
  const cabecalho = (
    <>
      <Link href="/app/clientes" className="btn-link inline-flex items-center gap-1 text-ink-2 max-sm:min-h-10"><ArrowLeft size={14} strokeWidth={1.75} aria-hidden />Clientes</Link>
      <header className="card flex flex-wrap items-start gap-4 p-6 max-sm:p-5">
        <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 font-display text-xl font-semibold text-brand-700">{iniciais(c.name)}</span>
        <div className="min-w-0 flex-1 basis-64">
          <p className="eyebrow">Cliente · {tipo === "pj" ? "Pessoa jurídica" : "Pessoa física"}</p>
          <h1 className="mt-1.5 text-title-1 text-ink max-sm:text-[1.625rem] max-sm:leading-8">{c.name}</h1>
          <p className="mt-1 text-small text-muted">Cliente desde <time dateTime={c.created_at} className="font-mono tabular-nums">{dmy(diaBR(c.created_at))}</time></p>
          {anonimizadoEm ? (
            <p className="mt-1.5 text-small font-semibold text-ink-2">Dados pessoais anonimizados em <span className="font-mono tabular-nums">{dmy(diaBR(anonimizadoEm))}</span>.</p>
          ) : semContato ? (
            <p className="mt-1.5 text-small italic text-danger">Falta o contato de {primeiroNome}: sem telefone nem e-mail não dá para avisar. {podeEditar && <Link href={`/app/clientes/${c.id}?${new URLSearchParams({ ...(aba !== "visao" ? { aba } : {}), editar: "1" })}`} className="btn-link not-italic">Completar contato</Link>}</p>
          ) : canal ? (
            <p className={`mt-1.5 text-small ${canal === "nenhum" ? "font-semibold text-warn" : "text-muted"}`}>
              {canal === "nenhum" ? "O cliente pediu para não ser contatado." : `Prefere ${CANAL_LABEL[canal] ?? canal}.`}
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex flex-col items-end gap-2 max-sm:ml-0 max-sm:items-start">
          <AcoesCliente id={c.id} nome={c.name} initial={c} vigiarNome={vigiarNome} abrirEdicao={sp.editar === "1"}
            semEditarHref={aba === "visao" ? `/app/clientes/${c.id}` : `/app/clientes/${c.id}?aba=${aba}`}
            podeEditar={podeEditar} podeJuntar={podeJuntar} podeExportar={podeExportar} podeExcluir={podeExcluir} />
          <div className="flex flex-wrap justify-end gap-2 max-sm:justify-start">
            {canal !== "nenhum" && contatosLiberados.map(({ key, label, href, icon: Icon, externo }) => (
              <a key={key} href={href} className={`${canal === key ? "btn-brand" : "btn-ghost"} px-3 py-1.5`}
                {...(externo ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                aria-label={`${label}${canal === key ? " (canal preferido)" : ""}${externo ? " (abre em nova aba)" : ""}`}>
                <Icon size={15} aria-hidden />{label}
              </a>
            ))}
            {podeCriarProcesso && <Link href={`/app/processos?novo=1&cliente=${c.id}`} className="btn-ghost px-3 py-1.5">Cadastrar processo</Link>}
          </div>
        </div>
      </header>
      <nav className="relative flex gap-1 overflow-x-auto border-b border-line" data-abas="linha" aria-label="Seções da ficha do cliente">
        {abasVisiveis.map(([k, label]) => (
          <Link key={k} href={k === "visao" ? `/app/clientes/${c.id}` : `/app/clientes/${c.id}?aba=${k}`} aria-current={aba === k ? "page" : undefined} scroll={false}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-ui ${aba === k ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );

  /* ---------------- Aba Anotações ---------------- */
  if (aba === "anotacoes") {
    const { data, error } = await supabase.from("client_notes").select("id, body, author_name, created_by, created_at")
      .eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(300);
    return (
      <div className="space-y-6">
        {cabecalho}
        <div className="max-w-3xl">
          <Anotacoes clientId={c.id} notas={(error ? [] : data ?? []) as Anotacao[]} podeAnotar={podeEditar} userId={ctx.user.id}
            removerOutros={socio || perms.has("anotacao.remover_outros")} indisponivel={faltaNoBanco(error)} />
          {c.notes && (
            <section className="mt-6">
              <h2 className="text-overline text-ink-2">Observações do cadastro</h2>
              <p className="card mt-2 whitespace-pre-wrap px-5 py-4 text-body text-ink-2">{c.notes}</p>
            </section>
          )}
        </div>
      </div>
    );
  }

  /* ---------------- Aba Documentos ---------------- */
  if (aba === "documentos") {
    const [{ data, error }, uso] = await Promise.all([
      supabase.from("client_documents").select("id, name, mime, size_bytes, created_at, created_by").eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(500),
      supabase.rpc("office_storage_bytes", { p_office: office.id }),
    ]);
    return (
      <div className="space-y-6">
        {cabecalho}
        <div className="max-w-3xl">
          <DocumentosCliente clientId={c.id} docs={(error ? [] : data ?? []) as DocCliente[]} usado={uso.error ? 0 : Number(uso.data ?? 0) || 0}
            podeEnviar={podeEnviarDoc} gerirOutros={socio || perms.has("documento.gerir_outros")} userId={ctx.user.id} indisponivel={faltaNoBanco(error)} />
        </div>
      </div>
    );
  }

  /* ---------------- Aba Privacidade ---------------- */
  if (aba === "privacidade") {
    const { count: partesLigadas } = await supabase.from("process_parties").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("client_id", id);
    return (
      <div className="space-y-6">
        {cabecalho}
        <div className="max-w-3xl">
          <Privacidade clientId={c.id} nome={c.name} temTelefone={fone.length >= 10} temEmail={!!c.email} bloqueios={bloqueios}
            podeEditar={podeConsentimento} podeExportar={podeExportar} podeAnonimizar={podeAnonimizar} podeExcluir={podeExcluir} processosLigados={procs.length + (partesLigadas ?? 0)}
            anonimizadoEm={anonimizadoEm} indisponivel={!lgpdDisponivel}
            avisoExportar={sp.exportar && Object.prototype.hasOwnProperty.call(ERRO_EXPORTAR, sp.exportar) ? ERRO_EXPORTAR[sp.exportar] : null} />
        </div>
      </div>
    );
  }

  /* ---------------- Aba Financeiro ---------------- */
  if (aba === "financeiro") {
    const ano = hoje.slice(0, 4);
    // Valor recebido = original + multa + juros − desconto (received_cents, migração dos encargos), como no recibo e no financeiro.
    // Sem a coluna, a consulta falha e é refeita só com amount_cents.
    const lerSoma = (cols: string) => supabase.from("fin_payments").select(cols).eq("office_id", office.id)
      .eq("financial_entries.client_id", id).eq("financial_entries.kind", "receita").gte("paid_on", `${ano}-01-01`).lte("paid_on", hoje).limit(5000);
    const lerLista = (cols: string) => supabase.from("fin_payments").select(cols).eq("office_id", office.id)
      .eq("financial_entries.client_id", id).eq("financial_entries.kind", "receita").gte("paid_on", `${ano}-01-01`).lte("paid_on", hoje)
      .order("paid_on", { ascending: false }).order("created_at", { ascending: false }).limit(20);
    const SOMA_COLS = "amount_cents, financial_entries!inner(client_id, kind)";
    const LISTA_COLS = "id, amount_cents, paid_on, financial_entries!inner(client_id, kind, description)";
    const [rc, rl, rpg, rrec] = await Promise.all([
      supabase.from("fin_contracts").select("id, kind, description, total_cents, monthly_cents, installments, success_pct, status").eq("office_id", office.id).eq("client_id", id).order("created_at", { ascending: false }).limit(100),
      supabase.from("fin_levantamentos").select("id, kind, received_on, gross_cents, client_cents, transfer_status").eq("office_id", office.id).eq("client_id", id).order("received_on", { ascending: false }).limit(100),
      lerSoma(`received_cents, ${SOMA_COLS}`).then((r) => (r.error ? lerSoma(SOMA_COLS) : r)),
      // Lista "Recebidos neste ano": mesma seleção do total acima, só os 20 pagamentos mais recentes.
      lerLista(`received_cents, ${LISTA_COLS}`).then((r) => (r.error ? lerLista(LISTA_COLS) : r)),
    ]);
    const valorRecebido = (p: { amount_cents: number; received_cents?: number | null }) => Number(p.received_cents ?? p.amount_cents ?? 0);
    let recebidoAno = 0;
    if (!rpg.error) recebidoAno = ((rpg.data ?? []) as unknown as { amount_cents: number; received_cents?: number | null }[]).reduce((s, p) => s + valorRecebido(p), 0);
    else {
      const { data } = await supabase.from("financial_entries").select("amount_cents").eq("office_id", office.id).eq("client_id", id).eq("kind", "receita")
        .gte("paid_at", `${ano}-01-01T00:00:00-03:00`).limit(5000);
      recebidoAno = ((data ?? []) as { amount_cents: number }[]).reduce((s, p) => s + Number(p.amount_cents || 0), 0);
    }
    // No caminho de reserva (sem fin_payments) ou se a consulta da lista falhar, a seção não aparece: fica só o total.
    type Recebido = { id: string; amount_cents: number; received_cents?: number | null; paid_on: string; financial_entries: { description: string | null } | { description: string | null }[] | null };
    const recebidos = !rpg.error && !rrec.error ? ((rrec.data ?? []) as unknown as Recebido[]) : null;
    const totalRecebimentos = rpg.error ? 0 : (rpg.data ?? []).length;
    const descRecebido = (p: Recebido) => (Array.isArray(p.financial_entries) ? p.financial_entries[0]?.description : p.financial_entries?.description) || "Recebimento";
    const contratos = (rc.error ? [] : rc.data ?? []) as Contrato[];
    const levs = (rl.error ? [] : rl.data ?? []) as Lev[];
    const podeLancarValor = socio || perms.has("fin.lancar");
    const podeContratos = socio || perms.has("fin.contratos");
    const podeLancar = podeLancarValor || podeContratos;
    const podeBaixar = socio || perms.has("fin.baixar");
    const nada = !fins.length && !contratos.length && !levs.length && recebidoAno === 0;
    const valorContrato = (k: Contrato) => k.kind === "exito" ? (k.success_pct ? `${String(k.success_pct).replace(".", ",")}% do êxito` : "êxito")
      : k.kind === "mensal" ? (k.monthly_cents ? `${brl(k.monthly_cents)}/mês` : "") : k.total_cents ? `${brl(k.total_cents)}${k.kind === "parcelado" && k.installments ? ` em ${k.installments}x` : ""}` : "";
    return (
      <div className="space-y-6">
        {cabecalho}
        <div className="flex flex-wrap items-end gap-3">
          <SectionHeader title="Financeiro do cliente" className="mb-0" voice="O que este cliente deve, o que já pagou neste ano e o que há para repassar." />
          {podeLancar && (
            <div className="ml-auto">
              <NovoLancamentoCliente hoje={hoje} podeBaixar={podeBaixar} podeLancar={podeLancarValor} podeContratos={podeContratos}
                cliente={{ id: c.id, label: c.name, sub: c.document ? formatDoc(c.document) : null }}
                processo={procs.length === 1 ? { id: procs[0].id, label: procs[0].numero_mask ?? "processo", clientId: c.id, clientName: c.name } : null} />
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="card p-5">
            <p className="eyebrow">Em aberto</p>
            <p className="mono mt-1.5 text-[1.5rem] font-semibold leading-8 text-ink">{brl(soma(fins))}</p>
            <p className="hint"><span className="font-mono tabular-nums">{fins.length}</span> lançamento{fins.length === 1 ? "" : "s"}</p>
          </div>
          <div className={`card p-5 ${vencidos.length ? "border-deadline-critical-line bg-deadline-critical-bg" : ""}`}>
            <p className="eyebrow">Vencido</p>
            <p className={`mono mt-1.5 text-[1.5rem] font-semibold leading-8 ${vencidos.length ? "text-danger" : "text-ink"}`}>{brl(soma(vencidos))}</p>
            <p className="hint"><span className="font-mono tabular-nums">{vencidos.length}</span> lançamento{vencidos.length === 1 ? "" : "s"}</p>
          </div>
          <div className="card p-5">
            <p className="eyebrow">Recebido neste ano</p>
            <p className="mono mt-1.5 text-[1.5rem] font-semibold leading-8 text-ink">{brl(recebidoAno)}</p>
            <p className="hint">Desde <span className="font-mono tabular-nums">01/01/{ano}</span></p>
          </div>
        </div>
        {nada ? (
          <Empty ilustracao={<Moeda size={120} />} title={<>Nada a receber nem a repassar de {c.name}.</>}>
            {podeLancar ? "Comece pelo contrato de honorários, no botão Novo lançamento." : "Quando houver contrato, valor a receber ou levantamento deste cliente, ele aparece aqui."}
          </Empty>
        ) : (
          <>
            <section aria-labelledby="fin-contratos">
              <SectionHeader id="fin-contratos" title="Contratos" count={contratos.length} />
              {contratos.length ? (
                <ul className="card divide-y divide-line text-ui font-normal">
                  {contratos.map((k) => (
                    <li key={k.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-3">
                      <span className="min-w-0 flex-1 basis-48">
                        <span className="block [overflow-wrap:anywhere]">{k.description}</span>
                        <span className="text-caption text-muted">{TIPO_CONTRATO[k.kind] ?? k.kind}{k.status !== "ativo" ? ` · ${k.status}` : ""}</span>
                      </span>
                      <strong className="text-data font-semibold text-ink">{valorContrato(k)}</strong>
                    </li>
                  ))}
                </ul>
              ) : <p className={VAZIO_LEVE}>Nenhum contrato de honorários deste cliente.</p>}
            </section>
            <section aria-labelledby="fin-receber">
              <SectionHeader id="fin-receber" title="A receber" count={fins.length} />
              {fins.length ? (
                <ul className="card divide-y divide-line text-ui font-normal">
                  {fins.map((f) => {
                    const venc = !!f.due_date && f.due_date < hoje;
                    const venceHoje = f.due_date === hoje;
                    return (
                      <li key={f.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5">
                        <span className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">{f.description}</span>
                        <span className={`shrink-0 whitespace-nowrap text-caption ${venc ? "font-semibold text-danger" : venceHoje ? "font-semibold text-warn-700" : "text-muted"}`}>{venceHoje ? "vence hoje" : f.due_date ? <>{venc ? "venceu" : "vence"} <span className="font-mono tabular-nums">{dmy(f.due_date)}</span></> : "sem vencimento"}</span>
                        <strong className="text-data font-semibold text-ink">{brl(saldo(f))}</strong>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className={VAZIO_LEVE}>Nada em aberto para este cliente.</p>}
            </section>
            {recebidos && (
              <section aria-labelledby="fin-recebidos">
                <SectionHeader id="fin-recebidos" title="Recebidos neste ano" count={Math.max(totalRecebimentos, recebidos.length)} />
                {recebidos.length ? (
                  <>
                    <ul className="card divide-y divide-line text-ui font-normal">
                      {recebidos.map((p) => (
                        <li key={p.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5">
                          <span className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">{descRecebido(p)}</span>
                          <span className="shrink-0 whitespace-nowrap text-caption text-muted">recebido em <span className="font-mono tabular-nums">{dmy(p.paid_on)}</span></span>
                          <strong className="text-data font-semibold text-ink">{brl(valorRecebido(p))}</strong>
                        </li>
                      ))}
                    </ul>
                    {totalRecebimentos > recebidos.length && (
                      <p className="hint mt-2">Aparecem os <span className="font-mono tabular-nums">{recebidos.length}</span> recebimentos mais recentes. Os demais estão no financeiro.</p>
                    )}
                  </>
                ) : <p className={VAZIO_LEVE}>Nenhum recebimento deste cliente neste ano.</p>}
              </section>
            )}
            <section aria-labelledby="fin-levs">
              <SectionHeader id="fin-levs" title="Levantamentos" count={levs.length} />
              {levs.length ? (
                <ul className="card divide-y divide-line text-ui font-normal">
                  {levs.map((l) => (
                    <li key={l.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-2.5">
                      <span className="min-w-0 flex-1">
                        {TIPO_LEVANTAMENTO[l.kind] ?? l.kind} <span className="text-caption text-muted">· <span className="font-mono tabular-nums">{dmy(l.received_on)}</span></span>
                        <span className="block text-caption text-muted">Levantado <span className="font-mono tabular-nums">{brl(l.gross_cents)}</span></span>
                      </span>
                      <span className={`text-caption ${l.transfer_status === "a_repassar" ? "font-semibold text-warn" : "text-muted"}`}>{l.transfer_status === "a_repassar" ? "a repassar" : "repassado"}</span>
                      <strong className="text-data font-semibold text-ink" title="Parte do cliente">{brl(l.client_cents)}</strong>
                    </li>
                  ))}
                </ul>
              ) : <p className={VAZIO_LEVE}>Nenhum levantamento deste cliente.</p>}
            </section>
          </>
        )}
        <p className="hint"><Link href={`/app/financeiro?tab=receber&cliente=${c.id}`} className="btn-link">Abrir no financeiro</Link></p>
      </div>
    );
  }

  /* ---------------- Aba Visão geral ---------------- */
  // Partes dos processos (título "autor x réu e outros"), prazos, agenda, tarefas e publicações recentes.
  const desde = `${addDiasISO(hoje, -180)}T00:00:00-03:00`;
  const evCols = "id, title, kind, starts_at, all_day, process_id";
  const inicioHoje = Date.parse(`${hoje}T00:00:00-03:00`);
  const inicioHojeISO = `${hoje}T00:00:00-03:00`;
  const semEv = Promise.resolve({ data: [] as Ev[], error: null });
  const semNada = Promise.resolve({ data: [] as never[], error: null });
  const [partesR, dlsR, pubsR, evCliProx, evCliPass, evProcProx, evProcPass, tkCli, tkProc] = await Promise.all([
    procIds.length ? supabase.from("process_parties").select("process_id, nome, polo").eq("office_id", office.id).in("process_id", procIds).order("created_at").limit(1000) : semNada,
    procIds.length ? supabase.from("deadlines").select("id, title, data_fim, status, process_id, publication_id")
      .eq("office_id", office.id).in("process_id", procIds).in("status", ["sugerido", "confirmado"]).is("done_at", null)
      .order("data_fim", { ascending: true, nullsFirst: false }).limit(50) : semNada,
    procIds.length ? supabase.from("publications").select("id, tipo_comunicacao, tipo_documento, data_disponibilizacao, orgao, status, process_id")
      .eq("office_id", office.id).in("process_id", procIds).order("data_disponibilizacao", { ascending: false }).limit(5) : semNada,
    supabase.from("events").select(evCols).eq("office_id", office.id).eq("client_id", id).gte("starts_at", inicioHojeISO).order("starts_at").limit(50),
    supabase.from("events").select(evCols).eq("office_id", office.id).eq("client_id", id).gte("starts_at", desde).lt("starts_at", inicioHojeISO).order("starts_at", { ascending: false }).limit(10),
    procIds.length ? supabase.from("events").select(evCols).eq("office_id", office.id).in("process_id", procIds).gte("starts_at", inicioHojeISO).order("starts_at").limit(50) : semEv,
    procIds.length ? supabase.from("events").select(evCols).eq("office_id", office.id).in("process_id", procIds).gte("starts_at", desde).lt("starts_at", inicioHojeISO).order("starts_at", { ascending: false }).limit(10) : semEv,
    supabase.from("tasks").select("id, title, col, due_date, process_id").eq("office_id", office.id).eq("client_id", id).neq("col", "feito").is("archived_at", null).limit(100),
    procIds.length ? supabase.from("tasks").select("id, title, col, due_date, process_id").eq("office_id", office.id).in("process_id", procIds).neq("col", "feito").is("archived_at", null).limit(100)
      : Promise.resolve({ data: [] as Tarefa[], error: null }),
  ]);
  const dls = (dlsR.data ?? []) as Dl[];
  const pubs = (pubsR.error ? [] : pubsR.data ?? []) as Pub[];
  const partesPorProc = new Map<string, { nome: string; polo: string }[]>();
  for (const p of (partesR.error ? [] : partesR.data ?? []) as { process_id: string; nome: string; polo: string }[]) {
    const l = partesPorProc.get(p.process_id) ?? [];
    l.push(p);
    partesPorProc.set(p.process_id, l);
  }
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
  const endereco = enderecoTexto(c);
  const proxPorProc = new Map<string, Dl>();
  for (const d of dls) if (d.process_id && !proxPorProc.has(d.process_id)) proxPorProc.set(d.process_id, d);
  const editarHref = `/app/clientes/${c.id}?editar=1`;
  const docRotulo = tipo === "pj" ? "CNPJ" : "CPF";

  const linhaContato = (rotulo: string, valor: ReactNode, vazio: string, bloqueado?: boolean) => (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5">
      <dt className="w-24 shrink-0 text-small text-muted">{rotulo}</dt>
      <dd className="min-w-0 flex-1 text-ui [overflow-wrap:anywhere]">
        {valor ? <span className="font-mono tabular-nums text-ink">{valor}</span> : <span className="italic text-muted">{vazio}</span>}
        {bloqueado && <span className="badge ml-2 border-danger/30 bg-danger-50 text-danger-700">bloqueado pelo titular</span>}
      </dd>
    </div>
  );

  return (
    <div className="space-y-6">
      {cabecalho}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] [&>*]:min-w-0">
        <div className="space-y-6">
          <section aria-labelledby="cli-contato">
            <SectionHeader id="cli-contato" title="Contato" action={podeEditar ? <Link href={editarHref} className="btn-link">Editar</Link> : undefined} />
            <dl className="card divide-y divide-line">
              {linhaContato("Telefone", c.phone ? maskPhone(c.phone) : null, "Sem telefone", !!(bloqueios.whatsapp && bloqueios.ligacao))}
              {linhaContato("E-mail", c.email, "Sem e-mail", !!bloqueios.email)}
              {linhaContato(docRotulo, c.document ? formatDoc(c.document) : null, `Sem ${docRotulo}`)}
              {endereco && (
                <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5">
                  <dt className="w-24 shrink-0 text-small text-muted">Endereço</dt>
                  <dd className="min-w-0 flex-1 text-ui text-ink">{endereco}</dd>
                </div>
              )}
            </dl>
            {semContato && !anonimizadoEm && (
              <p className="mt-2 break-words font-voice text-[0.9375rem] leading-6">Sem telefone e sem e-mail. Complete o contato para conseguir avisar este cliente.</p>
            )}
          </section>

          <section aria-labelledby="cli-procs">
            <SectionHeader id="cli-procs" title="Processos" count={procs.length} voice={procs.length ? "Os casos deste cliente e o próximo prazo de cada um." : undefined} />
            {procs.length ? (
              <ul className="card divide-y divide-line">
                {procs.map((p) => {
                  const d = proxPorProc.get(p.id);
                  const titulo = tituloPorPartes(partesPorProc.get(p.id) ?? []) ?? p.classe ?? null;
                  const papel = p.polo && (POLO_CURTO as Record<string, string>)[p.polo] ? `Cliente como ${POLO_CURTO[p.polo as Polo].toLowerCase()}` : "Cliente";
                  const meta = [papel, areaLabel(p.area), p.tribunal, p.status !== "ativo" ? p.status : null].filter(Boolean).join(" · ");
                  return (
                    <li key={p.id} className="relative flex min-h-11 flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-sunken/60">
                      <div className="min-w-0 flex-1 basis-56">
                        <Link href={`/app/processos/${p.id}`} className="block [overflow-wrap:anywhere] sm:truncate text-ui font-semibold text-ink after:absolute after:inset-0 hover:underline" title={titulo ?? p.numero_mask ?? undefined}>{titulo ?? p.numero_mask}</Link>
                        {titulo && <span className="mt-0.5 block text-data text-ink-2">{p.numero_mask}</span>}
                        <span className="mt-0.5 block text-caption text-muted">{meta}</span>
                      </div>
                      <span className="flex flex-wrap items-center gap-1.5 text-small text-ink-2 sm:justify-end">
                        {d ? <><span className="max-w-[22ch] truncate" title={d.title}>{d.title}</span><SeloPrazo iso={d.data_fim} hoje={hoje} />{d.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}</> : <span className="text-muted">sem prazo aberto</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty ilustracao={<Pasta size={112} />} title="Nenhum processo ligado a este cliente."
                action={podeCriarProcesso ? <Link href={`/app/processos?novo=1&cliente=${c.id}`} className="btn-ghost">Cadastrar processo</Link> : undefined}>
                {podeCriarProcesso ? "Cadastre um processo já com este cliente ou escolha o cliente na ficha de um processo existente." : "Os processos aparecem aqui quando este cliente for escolhido na ficha de um processo."}
              </Empty>
            )}
          </section>

          <section aria-labelledby="cli-prazos">
            <SectionHeader id="cli-prazos" title="Prazos em aberto" count={dls.length} voice={dls.length ? "Do mais próximo para o mais distante." : undefined} />
            {dls.length ? (
              <>
              <ul className="card divide-y divide-line text-ui font-normal">
                {dls.slice(0, 20).map((d) => (
                  <li key={d.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 max-sm:py-1.5">
                    <span className="min-w-0 flex-1 basis-48">
                      <Link href={`/app/agenda?abrir=prazo:${d.id}`} className="[overflow-wrap:anywhere] hover:underline max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">{d.title}</Link>
                      <span className="flex flex-wrap items-center gap-x-3 text-data text-muted sm:mt-0.5">
                        {d.process_id && <Link href={`/app/processos/${d.process_id}`} className="hover:text-ink hover:underline max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">{nomeProc.get(d.process_id)}</Link>}
                        {d.publication_id && <Link href={`/app/publicacoes/${d.publication_id}`} className="btn-link text-caption max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">Ver publicação</Link>}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 text-small"><SeloPrazo iso={d.data_fim} hoje={hoje} />{d.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}</span>
                  </li>
                ))}
              </ul>
              {dls.length > 20 && <p className="mt-2 text-small text-muted">Mostrando os 20 mais próximos de {dls.length}. Os demais estão na ficha de cada processo.</p>}
              </>
            ) : <p className={VAZIO_LEVE}>Nenhum prazo em aberto nos processos deste cliente.</p>}
          </section>

          <section aria-labelledby="cli-agenda">
            <SectionHeader id="cli-agenda" title="Atendimentos e agenda" count={eventos.length} voice="O que já aconteceu nos últimos 6 meses e o que vem por aí."
              action={podeAgenda ? <Link href="/app/agenda?novo=atendimento#novo" className="btn-link max-sm:inline-flex max-sm:min-h-10 max-sm:items-center" title="Abre a agenda. Escolha este cliente no formulário para o atendimento aparecer aqui.">Marcar na agenda</Link> : undefined} />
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
                              {e.process_id && nomeProc.get(e.process_id) ? <><span className="max-sm:hidden"> · </span><Link href={`/app/processos/${e.process_id}`} className="mono hover:text-ink hover:underline max-sm:flex max-sm:min-h-10 max-sm:items-center">{nomeProc.get(e.process_id)}</Link></> : null}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : <p className={VAZIO_LEVE}>Nada marcado com este cliente. Audiências e atendimentos ligados a ele ou aos processos dele aparecem aqui.{podeAgenda && <> <Link href="/app/agenda?novo=atendimento#novo" className="btn-link max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">Marcar na agenda</Link> Escolha este cliente no formulário para o atendimento aparecer aqui.</>}</p>}
          </section>

          <section aria-labelledby="cli-tarefas">
            <SectionHeader id="cli-tarefas" title="Tarefas em aberto" count={tarefas.length} />
            {tarefas.length ? (
              <>
              <ul className="card divide-y divide-line text-ui font-normal">
                {tarefas.slice(0, 20).map((t) => (
                  <li key={t.id} className="flex min-h-11 flex-wrap items-center gap-3 px-5 py-3">
                    <span className="min-w-0 flex-1">
                      <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className="hover:underline">{t.title}</Link>
                      {t.process_id && nomeProc.get(t.process_id) && <span className="block text-data text-muted sm:mt-0.5"><Link href={`/app/processos/${t.process_id}`} className="hover:text-ink hover:underline max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">{nomeProc.get(t.process_id)}</Link></span>}
                    </span>
                    <span className="text-small">{t.due_date ? <SeloPrazo iso={t.due_date} hoje={hoje} /> : <span className="text-muted">sem data</span>}</span>
                  </li>
                ))}
              </ul>
              {tarefas.length > 20 && <p className="mt-2 text-small text-muted">Mostrando 20 de {tarefas.length}. <Link href="/app/board?tab=tarefas" className="btn-link">Ver no Board</Link></p>}
              </>
            ) : <p className={VAZIO_LEVE}>Nenhuma tarefa em aberto para este cliente.</p>}
          </section>
        </div>

        <aside className="space-y-6">
          <section aria-labelledby="cli-pubs">
            <SectionHeader id="cli-pubs" title="Publicações recentes" count={pubs.length} />
            {pubs.length ? (
              <ul className="space-y-2">
                {pubs.map((p) => (
                  <li key={p.id}>
                    <Link href={`/app/publicacoes/${p.id}`} className="card block px-4 py-3 transition-quick hover:-translate-y-px hover:shadow-raised">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-ui font-semibold text-ink">{p.tipo_comunicacao || p.tipo_documento || "Publicação"}</span>
                        <span className="shrink-0 font-mono text-caption tabular-nums text-muted">{dmy(p.data_disponibilizacao)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-caption text-muted">
                        {[p.orgao, STATUS_PUB[p.status] ?? p.status].filter(Boolean).join(" · ")}
                        {p.process_id && nomeProc.get(p.process_id) ? <> · <span className="mono">{nomeProc.get(p.process_id)}</span></> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className={VAZIO_LEVE}>{procs.length ? "Nenhuma publicação nos processos deste cliente." : "As publicações aparecem quando houver processo ligado."}</p>}
          </section>

          {/* Explicações aprovadas para o cliente (5.1): quem aprovou, quando e o texto final */}
          <HistoricoExplicacoes ctx={ctx} clientId={c.id} limite={10} />

          {verFin && (
            <section aria-labelledby="cli-receber" className="card p-5">
              <h2 id="cli-receber" className="text-overline text-ink-2">A receber</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div><dt className="text-caption text-muted">Em aberto</dt><dd className="mono mt-0.5 font-semibold text-ink">{brl(soma(fins))}</dd></div>
                <div><dt className="text-caption text-muted">Vencido</dt><dd className={`mono mt-0.5 font-semibold ${vencidos.length ? "text-danger" : "text-ink"}`}>{brl(soma(vencidos))}</dd></div>
              </dl>
              {aVencer.length > 0 && <p className="hint mt-2"><span className="font-mono tabular-nums">{aVencer.length}</span> a vencer</p>}
              <p className="mt-3 text-small"><Link href={`/app/clientes/${c.id}?aba=financeiro`} className="btn-link">Ver o financeiro do cliente</Link></p>
            </section>
          )}

          <section className="card p-5">
            <h2 className="mb-3 text-overline text-ink-2">Qualificação para petição</h2>
            <CopiarQualificacao cliente={c} />
            {tipo === "pf" && [c.nacionalidade, estadoCivilLabel(c.estado_civil), c.profissao].some(Boolean) && (
              <p className="mt-2 text-small text-muted">{[c.nacionalidade, estadoCivilLabel(c.estado_civil)?.toLowerCase(), c.profissao].filter(Boolean).join(", ")}</p>
            )}
            {tipo === "pj" && c.razao_social && c.razao_social !== c.name && <p className="mt-2 text-small text-muted">{c.razao_social}</p>}
            {!qualifDisponivel && <p className="hint mt-2">RG, endereço e PF/PJ ficam disponíveis depois da atualização do banco.</p>}
          </section>

          {c.notes && (
            <section className="card p-5">
              <h2 className="mb-2 text-overline text-ink-2">Observações</h2>
              <p className="line-clamp-6 whitespace-pre-wrap text-small text-ink-2">{c.notes}</p>
              <p className="mt-2 text-small"><Link href={`/app/clientes/${c.id}?aba=anotacoes`} className="btn-link">Ver anotações</Link></p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
