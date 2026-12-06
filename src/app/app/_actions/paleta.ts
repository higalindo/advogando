"use server";
import { z } from "zod";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { onlyDigits, normalizeBusca } from "@/lib/doc";
import { buscaValida, tituloPorPartes, situacaoNaCaixa } from "@/components/app/busca-regras";
import { areaLabel } from "@/app/app/(shell)/processos/areas";
import { ETAPAS_PROCESSO } from "@/app/app/(shell)/board/board-config";
import { membrosDoEscritorio } from "@/app/app/(shell)/processos/membros";
import type { PaletteItem } from "@/app/app/_actions/shell";

/*
 * Busca do Ctrl K (linhas no formato "Autora x Ré e outros", com número, cliente e tribunal) e
 * dados da gaveta de processo (?abrir=processo-<id>), que abre em qualquer tela.
 * Só leitura, sempre filtrando pelo escritório e respeitando cliente.ver / pub.ver / tarefa.editar.
 * Nunca lançam: erro = lista vazia / { ok: false }.
 */

const uuid = z.string().uuid();
const dmy = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

/** Mesmo formato de clients.search_text: sem acento; documento e telefone só com caracteres. */
function clientNeedle(term: string) {
  const digits = onlyDigits(term);
  const letters = term.replace(/[\d\s().\-/+]/g, "");
  if (digits.length >= 3 && letters.length === 0) return digits;
  if (!/\s|@/.test(term) && /[./-]/.test(term) && digits.length >= 3) return normalizeBusca(term).replace(/[^0-9a-z]/g, "");
  return normalizeBusca(term).replace(/\s+/g, " ").trim();
}

type ProcRow = { id: string; numero_mask: string | null; classe: string | null; tribunal: string | null; client_id: string | null };
type CliRow = { id: string; name: string };
type PubRow = { id: string; ai_title: string | null; numero_processo_mask: string | null; tribunal: string | null; data_disponibilizacao: string | null; status: string | null };

/**
 * Busca global: Processos (título pelas partes; "número · cliente · tribunal"), Clientes ("N processos")
 * e Publicações ("tribunal · disponibilizada em dd/mm/aaaa · Na caixa"). Mínimo: 2 letras ou 4 números.
 */
export async function paletteSearchV2(q: string): Promise<PaletteItem[]> {
  try {
    const term = String(q ?? "").trim().slice(0, 60).replace(/[%_,()\\"*:]/g, " ").replace(/\s+/g, " ").trim();
    if (!buscaValida(term)) return [];
    const ctx = await requireOffice();
    const sb = ctx.supabase;
    const oid = ctx.office.id;
    const digits = onlyDigits(term);
    const soNumero = digits.length >= 4 && term.replace(/[\d\s.\-/]/g, "").length === 0;
    const [verClientes, verPubs] = await Promise.all([can(ctx, "cliente.ver"), can(ctx, "pub.ver")]);

    // Clientes (sem cliente.ver não aparecem)
    const needle = clientNeedle(term);
    let clients: CliRow[] = [];
    if (verClientes && needle.length >= 2) {
      const r = await sb.from("clients").select("id, name").eq("office_id", oid).ilike("search_text", `%${needle}%`).order("name").limit(6);
      if (!r.error) clients = (r.data ?? []) as CliRow[];
      else {
        const r2 = await sb.from("clients").select("id, name").eq("office_id", oid).ilike("name", `%${term.replace(/\./g, " ").trim()}%`).order("name").limit(6);
        clients = (r2.data ?? []) as CliRow[];
      }
    }

    // Processos: número; ou texto em search_text (partes, cliente, classe, órgão). Sem cliente.ver, só colunas do processo.
    const pcols = "id, numero_mask, classe, tribunal, client_id";
    const procsQ = async (): Promise<ProcRow[]> => {
      if (soNumero) return ((await sb.from("processes").select(pcols).eq("office_id", oid).ilike("numero", `%${digits}%`).limit(6)).data ?? []) as ProcRow[];
      if (!verClientes) {
        return ((await sb.from("processes").select(pcols).eq("office_id", oid)
          .or(`numero_mask.ilike.%${term}%,tribunal.ilike.%${term}%,classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(6)).data ?? []) as ProcRow[];
      }
      const r = await sb.from("processes").select(pcols).eq("office_id", oid).ilike("search_text", `%${normalizeBusca(term)}%`).limit(6);
      if (!r.error) return (r.data ?? []) as ProcRow[];
      return ((await sb.from("processes").select(pcols).eq("office_id", oid).or(`classe.ilike.%${term}%,orgao.ilike.%${term}%`).limit(5)).data ?? []) as ProcRow[];
    };
    const pubsQ = async (): Promise<PubRow[]> => {
      if (!verPubs) return [];
      const cols = "id, ai_title, numero_processo_mask, tribunal, data_disponibilizacao, status";
      if (soNumero && digits.length >= 4) {
        return ((await sb.from("publications").select(cols).eq("office_id", oid).ilike("numero_processo", `%${digits}%`).order("data_disponibilizacao", { ascending: false }).limit(5)).data ?? []) as PubRow[];
      }
      if (term.length < 3) return [];
      return ((await sb.from("publications").select(cols).eq("office_id", oid).ilike("texto", `%${term}%`).order("data_disponibilizacao", { ascending: false }).limit(5)).data ?? []) as PubRow[];
    };

    const [procsA, procsDoCliente, pubs, procsPorCliente] = await Promise.all([
      procsQ(),
      clients.length
        ? sb.from("processes").select(pcols).eq("office_id", oid).in("client_id", clients.map((c) => c.id)).limit(6).then((r) => (r.data ?? []) as ProcRow[])
        : Promise.resolve([] as ProcRow[]),
      pubsQ(),
      clients.length
        ? sb.from("processes").select("client_id").eq("office_id", oid).in("client_id", clients.map((c) => c.id)).limit(1000).then((r) => (r.data ?? []) as { client_id: string | null }[])
        : Promise.resolve([] as { client_id: string | null }[]),
    ]);

    const procs: ProcRow[] = [];
    const seen = new Set<string>();
    for (const p of [...procsA, ...procsDoCliente]) { if (!seen.has(p.id)) { seen.add(p.id); procs.push(p); } }

    // Partes e nomes de clientes dos processos achados (para o título e a linha de baixo)
    const ids = procs.map((p) => p.id);
    const cliIds = verClientes ? [...new Set(procs.map((p) => p.client_id).filter((v): v is string => !!v))].filter((id) => !clients.some((c) => c.id === id)) : [];
    const [partesR, cliR] = await Promise.all([
      ids.length ? sb.from("process_parties").select("process_id, nome, polo, created_at").eq("office_id", oid).in("process_id", ids).order("created_at").limit(300) : Promise.resolve({ data: [], error: null }),
      cliIds.length ? sb.from("clients").select("id, name").eq("office_id", oid).in("id", cliIds) : Promise.resolve({ data: [], error: null }),
    ]);
    const partes = new Map<string, { nome: string; polo: string }[]>();
    if (!partesR.error) for (const r of (partesR.data ?? []) as { process_id: string; nome: string; polo: string }[]) {
      const l = partes.get(r.process_id) ?? [];
      l.push(r);
      partes.set(r.process_id, l);
    }
    const nomeCliente = new Map<string, string>([...clients.map((c) => [c.id, c.name] as const), ...(((cliR.data ?? []) as CliRow[]).map((c) => [c.id, c.name] as const))]);

    const out: PaletteItem[] = [];
    for (const p of procs) {
      const titulo = tituloPorPartes(partes.get(p.id) ?? []);
      const cliente = verClientes && p.client_id ? nomeCliente.get(p.client_id) : undefined;
      out.push({
        type: "Processo",
        label: titulo ?? p.numero_mask ?? "Processo sem número",
        sub: [titulo ? p.numero_mask : null, cliente, p.tribunal ?? (titulo ? null : p.classe)].filter(Boolean).join(" · "),
        href: `/app/processos/${p.id}`,
      });
    }
    const porCliente = new Map<string, number>();
    for (const r of procsPorCliente) if (r.client_id) porCliente.set(r.client_id, (porCliente.get(r.client_id) ?? 0) + 1);
    for (const c of clients) {
      const n = porCliente.get(c.id) ?? 0;
      out.push({ type: "Cliente", label: c.name, sub: n ? `${n} ${n === 1 ? "processo" : "processos"}` : "sem processo", href: `/app/clientes/${c.id}` });
    }
    for (const p of pubs) {
      out.push({
        type: "Publicação",
        label: p.ai_title || (p.numero_processo_mask ? `Publicação · ${p.numero_processo_mask}` : "Publicação"),
        sub: [p.tribunal, p.data_disponibilizacao ? `disponibilizada em ${dmy(p.data_disponibilizacao)}` : null, situacaoNaCaixa(p.status)].filter(Boolean).join(" · "),
        href: `/app/publicacoes/${p.id}`,
      });
    }
    return out.slice(0, 18);
  } catch {
    return [];
  }
}

/* ---------- Gaveta de processo ---------- */

export type ProcessoRapido = {
  ok: true;
  id: string;
  titulo: string;
  numero: string | null;
  tribunal: string | null;
  vara: string | null;
  fase: string | null;
  area: string | null;
  status: string | null;
  responsavel: string | null;
  /** ausente sem cliente.ver (a linha Cliente nem aparece); null = processo sem cliente */
  cliente?: { id: string; nome: string } | null;
  prazos: { id: string; titulo: string; fim: string | null; status: string }[];
  compromisso: { id: string; titulo: string; inicio: string; diaInteiro: boolean } | null;
  anotacoes: string | null;
  publicacoesAbertas: number | null;
  /** equipe para "Criar tarefa"; null = sem permissão de tarefa */
  membros: { id: string; nome: string }[] | null;
  eu: string;
  atalhos: boolean;
};

/** Dados da gaveta do processo (?abrir=processo-<id>). Só deste escritório. */
export async function processoRapido(id: string): Promise<ProcessoRapido | { ok: false; error: string }> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Processo inválido." };
  try {
    const ctx = await requireOffice();
    const { supabase: sb, office, user } = ctx;
    const oid = office.id;
    const [verCliente, verPub, podeTarefa] = await Promise.all([can(ctx, "cliente.ver"), can(ctx, "pub.ver"), can(ctx, "tarefa.editar")]);

    const cols = "id, numero, numero_mask, tribunal, orgao, classe, status, notes, responsible_id, client_id, area, etapa";
    let r = await sb.from("processes").select(cols).eq("id", id).eq("office_id", oid).maybeSingle();
    if (r.error) r = await sb.from("processes").select("id, numero, numero_mask, tribunal, orgao, classe, status, notes, responsible_id, client_id").eq("id", id).eq("office_id", oid).maybeSingle();
    const p = r.data as unknown as {
      id: string; numero: string; numero_mask: string | null; tribunal: string | null; orgao: string | null; classe: string | null;
      status: string | null; notes: string | null; responsible_id: string | null; client_id: string | null; area?: string | null; etapa?: string | null;
    } | null;
    if (!p) return { ok: false, error: "Este processo não existe mais ou não é deste escritório." };

    const agora = new Date().toISOString();
    const [partesR, prazosR, evR, pubsR, respR, cliR, membros] = await Promise.all([
      sb.from("process_parties").select("nome, polo, created_at").eq("office_id", oid).eq("process_id", id).order("created_at").limit(50),
      sb.from("deadlines").select("id, title, data_fim, status").eq("office_id", oid).eq("process_id", id).in("status", ["sugerido", "confirmado"]).is("done_at", null)
        .order("data_fim", { ascending: true, nullsFirst: false }).limit(3),
      sb.from("events").select("id, title, starts_at, all_day").eq("office_id", oid).eq("process_id", id).neq("kind", "prazo").is("deadline_id", null)
        .gte("starts_at", agora).order("starts_at").limit(1),
      verPub
        ? sb.from("publications").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("process_id", id).eq("status", "nova")
        : Promise.resolve({ count: null, error: null }),
      p.responsible_id ? sb.from("profiles").select("full_name, email").eq("id", p.responsible_id).maybeSingle() : Promise.resolve({ data: null }),
      verCliente && p.client_id ? sb.from("clients").select("id, name").eq("id", p.client_id).eq("office_id", oid).maybeSingle() : Promise.resolve({ data: null }),
      podeTarefa ? membrosDoEscritorio(sb, oid, user.id).catch(() => []) : Promise.resolve(null),
    ]);

    const titulo = tituloPorPartes(partesR.error ? [] : ((partesR.data ?? []) as { nome: string; polo: string }[])) ?? p.numero_mask ?? p.numero ?? "Processo";
    const resp = respR.data as { full_name: string | null; email: string | null } | null;
    const cli = cliR.data as { id: string; name: string } | null;
    const ev = ((evR.data ?? []) as { id: string; title: string; starts_at: string; all_day: boolean }[])[0];
    const prefs = ctx.profile?.prefs && typeof ctx.profile.prefs === "object" ? (ctx.profile.prefs as { atalhos?: boolean }) : {};

    return {
      ok: true,
      id: p.id,
      titulo,
      numero: p.numero_mask ?? p.numero ?? null,
      tribunal: p.tribunal,
      vara: p.orgao,
      fase: ETAPAS_PROCESSO.find((e) => e.key === p.etapa)?.label ?? null,
      area: areaLabel(p.area ?? null),
      status: p.status,
      responsavel: resp ? (resp.full_name?.trim() || resp.email || null) : null,
      ...(verCliente ? { cliente: cli ? { id: cli.id, nome: cli.name } : null } : {}),
      prazos: ((prazosR.data ?? []) as { id: string; title: string; data_fim: string | null; status: string }[]).map((d) => ({ id: d.id, titulo: d.title, fim: d.data_fim, status: d.status })),
      compromisso: ev ? { id: ev.id, titulo: ev.title, inicio: ev.starts_at, diaInteiro: !!ev.all_day } : null,
      anotacoes: p.notes?.trim() ? p.notes.trim().slice(0, 600) : null,
      publicacoesAbertas: verPub && !pubsR.error ? (pubsR.count ?? 0) : null,
      membros: membros ? membros.map((m) => ({ id: m.id, nome: m.nome })) : null,
      eu: user.id,
      atalhos: prefs.atalhos !== false,
    };
  } catch {
    return { ok: false, error: "Não foi possível abrir o processo agora." };
  }
}
