import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import { rotuloOab } from "@/lib/oab-formato";
import { isRito } from "@/lib/prazos-legais";
import Link from "@/components/link";
import { CATEGORIAS } from "../_lib/categorias";
import { TriangleAlert, ArrowLeft, ExternalLink, FileText, ShieldCheck, Sparkles, Scale, LifeBuoy, Clock, Info, Undo2, ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";
import type { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR, holidaysFor } from "@/lib/sync";
import { acharTrecho } from "@/lib/highlight";
import { fmtBR, diasUteisAte, feriadosSet, ehJuizado } from "@/lib/prazos";
import { normalizarNome, normalizarNomes, plural } from "@/lib/text";
import { ComoContamos, lerExplicacao } from "@/components/prazo-explicacao";
import { ActionButton } from "@/components/app/action";
import { Urgencia, SituacaoPrazo, situacaoPrazo, dmy, diaBR } from "@/components/app/bits";
import { NovoProcessoDialog } from "@/components/app/novo-processo-dialog";
import { createProcessFromPublication, confirmDeadline, markDeadlineDone, createProcessAndConfirmDeadline, discardDeadline } from "@/app/app/actions";
import type { PubStatus } from "@/app/app/_actions/publicacoes";
import { certidaoUrl } from "@/lib/djen";
import { RecalcForm, ManualDeadlineForm, ConferidoToggle, CopiarNumero, CategoriaSelect, SegundaConferencia, CopiarCitacao } from "../[id]/client";
import { MiniCalendario } from "./mini-calendario";
import { DobroDuvida } from "@/components/app/dobro-duvida";
import { iaProcessoLigada } from "@/app/app/(shell)/processos/dados";
import { dobroResumo, normalizarDobro } from "../_lib/dobro";
import { TextoIntegral, VerNoTexto } from "./texto-integral";
import { StatusButton } from "./status-button";
import { PubMenu } from "./pub-menu";
import type { AvisoCliente } from "./avisar-dialog";
import { FundamentosLegais } from "./fundamentos";
import { AbrirAncora } from "./ancora";
import { comAbrir } from "./processo-gaveta";
import { passouRecesso } from "../_lib/paridade";
import { canalLiberado } from "@/app/app/(shell)/clientes/regras";
import { BotaoExplicarCliente } from "@/components/app/explicar-cliente/servidor";
import { OrigemRegras } from "./regras-origem";
import { ehPublicacaoExterna, lerExterna, rotuloFonte, rotuloOrigemExterna, rotularPassosExternos, trocarResumoExterno } from "@/lib/intimacao-externa";
import { sugestoesDaPublicacao } from "@/lib/audiencias-sugeridas-db";
import { lerTriagem, textoAvisoTriagem, textoDuvidasToleradas } from "@/lib/djen-triagem";
import { AudienciaSugeridaCartao } from "@/components/app/audiencia-sugerida-cartao";
import { paraCartao } from "@/app/app/(shell)/agenda/audiencias-sugeridas";

type Ctx = Awaited<ReturnType<typeof requireOffice>>;

const STATUS_TITULO: Record<string, string> = {
  sugerido: "Prazo a confirmar", confirmado: "Prazo confirmado", cumprido: "Prazo cumprido", cancelado: "Prazo cancelado",
};
const ORDEM_DL: Record<string, number> = { sugerido: 0, confirmado: 1, cumprido: 2, cancelado: 3 };
const SITUACAO_PUB: Record<string, string> = { lida: "Lida", arquivada: "Sem providência", descartada: "Descartada" };

type AiJson = {
  partes?: string[]; valores?: string[]; datas_citadas?: string[]; area?: string | null; fundamento?: string | null; ato?: string | null;
  pontos_chave?: string[]; prazo_dias?: number | null; contagem?: string | null; trecho_prazo?: string | null; prazo_origem?: string | null;
  citacoes?: { campo?: string; trecho?: string }[]; rito?: string | null; _meta?: { modelo?: string; gerado_em?: string; versao?: string };
  prazo_confianca?: string; prazo_alertas?: unknown;
};

/** Data/hora (timestamptz) no fuso de Brasília. */
function quandoBR(ts?: string | null, comHora = false) {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", ...(comHora ? { hour: "2-digit", minute: "2-digit" } : {}) });
}

/** "2026-03-10 14:00" → "10/03/2026" (para achar no texto). */
const isoParaBR = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${m[3]}/${m[2]}/${m[1]}` : s; };

/** Telefone para o WhatsApp (55 + DDD + número) e mensagem neutra (o advogado revisa e envia pelo próprio WhatsApp). */
function dadosWhatsApp(phone: string | null | undefined, cliente: string, numero: string | null, titulo: string) {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!/^55\d{10,11}$/.test(d)) return null;
  const nome = normalizarNome(cliente).split(" ")[0] || "";
  const mensagem = `Olá${nome ? `, ${nome}` : ""}. Houve uma nova publicação no seu processo${numero ? ` ${numero}` : ""}: ${titulo}. Já estamos cuidando e te mantemos informado.`;
  return { telefone: d, mensagem };
}

/**
 * Detalhe da publicação: cabeçalho com selos e ações, processo, prazos (com "Como contamos" e ajuste),
 * resumo da IA com pontos-chave, "De onde saiu esta leitura", texto integral e "De onde veio".
 * `embutido`: aparece ao lado da lista na tela /app/publicacoes (o título vira h2).
 * `anteriorId`, `posicao` e `total`: barra "anterior / próxima" abaixo de 1280px, onde a lista ao lado some.
 */
export async function PubDetalhe({ ctx, id, qs, proximoId, anteriorId = null, posicao = null, total = 0, embutido = false }: {
  ctx: Ctx; id: string; qs: string; proximoId: string | null;
  anteriorId?: string | null; posicao?: number | null; total?: number; embutido?: boolean;
}) {
  const { supabase, office, user } = ctx;
  // Botões seguem a permissão da pessoa (sócio sempre pode; a ação confere de novo no servidor)
  const [podeVer, verCliente, podeConfirmar, podeBaixar, podeDescartar, podeTriar, podeDecidir, podeAjustar, podeAgenda, podeLancar] = await Promise.all([
    can({ supabase, office, user }, "pub.ver"),
    can({ supabase, office, user }, "cliente.ver"),
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "prazo.baixar"),
    can({ supabase, office, user }, "prazo.descartar"),
    can({ supabase, office, user }, "pub.triar"),
    can({ supabase, office, user }, "pub.decidir"),
    can({ supabase, office, user }, "prazo.ajustar"),
    // Confirmar/descartar audiência sugerida (item 3.1)
    can({ supabase, office, user }, "agenda.editar"),
    can({ supabase, office, user }, "prazo.lancar"),
  ]);
  // Mesma regra de recalcularPrazo: a confirmar → prazo.ajustar ou pub.triar; confirmado → só prazo.ajustar.
  const podeRecalcSugerido = podeAjustar || podeTriar;
  const socio = podeConfirmar;
  const ehSocio = ctx.role === "owner" || ctx.role === "admin";
  const suf = qs ? `?${qs}` : "";
  // Defesa extra: as telas já barram, mas o detalhe também não carrega nada sem pub.ver.
  if (!podeVer) {
    return (
      <div role="status" className="card border-dashed p-10 text-center text-body">
        <p className="text-heading text-ink">Sem acesso às publicações.</p>
        <p className="mt-1 text-muted">Sua função não permite ver publicações. Peça acesso a um(a) sócio(a).</p>
      </div>
    );
  }

  // processes.area vem da migração 20261206000003; sem ela, refaz sem a coluna.
  // oabs com dica da FK: publication_oabs (20261206000008) cria um 2º caminho publications→oabs e o embed sem dica falha (PGRST201).
  const buscar = (cols: string) => supabase.from("publications").select(cols as "*").eq("id", id).eq("office_id", office.id).maybeSingle();
  const OAB = "oabs!publications_oab_id_fkey(uf, number, holder_name, created_at)";
  // clients.canais_bloqueados (LGPD) vem da migração 20261210000600_1; sem ela, refaz só com preferred_channel.
  let res = await buscar(`*, processes(id, numero_mask, area, client_id, clients(id, name, phone, preferred_channel, canais_bloqueados)), ${OAB}`);
  if (res.error) res = await buscar(`*, processes(id, numero_mask, area, client_id, clients(id, name, phone, preferred_channel)), ${OAB}`);
  if (res.error) res = await buscar(`*, processes(id, numero_mask, client_id, clients(id, name, phone)), ${OAB}`);
  if (res.error) console.error("publicacoes.detalhe", res.error.message);
  const p = res.data;
  if (!p) {
    return (
      <div className="card border-dashed p-10 text-center text-body">
        <p className="text-heading text-ink">Publicação não encontrada.</p>
        <p className="mt-1 text-muted">Ela pode ter sido removida ou pertencer a outro escritório.</p>
        <Link href={`/app/publicacoes${suf}`} className="btn-ghost mt-3">Voltar para a lista</Link>
      </div>
    );
  }

  const [{ data: deadlines }, { data: related }, holidays, { data: membrosRows }, audiencias] = await Promise.all([
    supabase.from("deadlines").select("*").eq("publication_id", id).eq("office_id", office.id).neq("status", "descartado").order("created_at"),
    p.numero_processo
      ? supabase.from("publications").select("id, ai_title, tipo_comunicacao, data_disponibilizacao, read_at").eq("office_id", office.id).eq("numero_processo", p.numero_processo).neq("id", id).order("data_disponibilizacao", { ascending: false }).limit(5)
      : Promise.resolve({ data: [] as { id: string; ai_title: string | null; tipo_comunicacao: string | null; data_disponibilizacao: string; read_at: string | null }[] }),
    holidaysFor(p.tribunal).catch(() => []),
    supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id).order("created_at").limit(200),
    // Audiência lida nesta publicação (item 3.1); sem a tabela, null e a seção não aparece
    sugestoesDaPublicacao(supabase, p).catch(() => null),
  ]);
  const feriados = feriadosSet(holidays);
  const hoje = hojeBR();
  const texto: string = p.texto ?? "";

  const membros = ((membrosRows ?? []) as { user_id: string; profiles: { full_name?: string | null; email?: string | null } | null }[])
    .map((m) => ({ id: String(m.user_id), nome: m.profiles?.full_name?.trim() || m.profiles?.email || "Membro da equipe" }));
  const nomeDe = (uid?: string | null) => (uid ? membros.find((m) => m.id === uid)?.nome ?? null : null);

  const procRaw = p.processes as { id: string; numero_mask: string; area?: string | null; client_id?: string | null; clients: { id: string; name: string; phone: string | null; preferred_channel?: string | null; canais_bloqueados?: unknown } | null } | null;
  // Sem cliente.ver: nome e telefone do cliente não aparecem (nem no atalho do WhatsApp).
  const proc = procRaw && !verCliente ? { ...procRaw, clients: null } : procRaw;
  const oab = p.oabs as { uf: string; number: string; holder_name: string | null; created_at?: string | null } | null;
  const ai = (p.ai_json && typeof p.ai_json === "object" ? p.ai_json : {}) as AiJson;
  // Intimação colada pelo usuário (item 2.1): fora do DJEN, com a data informada pela pessoa
  const ehExterna = ehPublicacaoExterna(p);
  const externa = ehExterna ? lerExterna(p.ai_json) : null;
  const advs = (Array.isArray(p.advogados) ? p.advogados : []) as { nome?: string; numero_oab?: string; uf_oab?: string }[];
  const dest = (Array.isArray(p.destinatarios) ? p.destinatarios : []) as { nome?: string; polo?: string }[];
  const destNomes = normalizarNomes(dest.map((d) => d.nome));
  const partes = normalizarNomes([...dest.map((d) => d.nome), ...(Array.isArray(ai.partes) ? ai.partes : [])]);
  const cancelada = p.ativo === false;
  const edital = p.meio === "E";
  const motivoCancel = typeof p.motivo_cancelamento === "string" && p.motivo_cancelamento.trim() ? p.motivo_cancelamento.trim() : null;
  const dataCancel = quandoBR(p.data_cancelamento);
  const status = (["nova", "lida", "arquivada", "descartada"].includes(String(p.status)) ? p.status : "nova") as PubStatus;
  const titulo: string = p.ai_title ?? p.tipo_comunicacao ?? "Publicação";
  const proximoHref = proximoId ? `/app/publicacoes/${proximoId}${suf}` : null;
  const Titulo = embutido ? "h2" : "h1";
  const juizado = ehJuizado(p.classe, p.orgao);
  const rito = isRito(ai.rito) ? ai.rito : undefined;
  /** Chamado de suporte já com categoria "prazo", assunto, referência (prazo ou publicação) e a página de origem (item 86). */
  const suporteHref = (assunto: string, ref: string) => `/app/ajuda/suporte?${new URLSearchParams({
    novo: "1", categoria: "prazo", assunto: assunto.slice(0, 120), ref, de: `/app/publicacoes/${id}`,
  }).toString()}`;

  const dls = [...(deadlines ?? [])].sort((a, b) => (ORDEM_DL[a.status] ?? 9) - (ORDEM_DL[b.status] ?? 9));
  const primeiroSugerido = dls.find((d) => d.status === "sugerido") ?? null;
  // Primeira captura: prazo já vencido quando o escritório entrou (src/lib/djen-triagem.ts). O aviso some quando
  // alguém lança um prazo; se a pessoa reabriu a publicação, fica só a informação do vencimento.
  const triagem = !dls.some((d) => ["sugerido", "confirmado", "cumprido"].includes(String(d.status))) ? lerTriagem(p.ai_json) : null;

  const metaTxt = (meta: string, fim: string) => {
    const n = diasUteisAte(meta, fim, feriados);
    return n <= 0 ? "no dia do vencimento" : `${plural(n, "dia útil", "dias úteis")} antes`;
  };

  // ---------- De onde saiu esta leitura ----------
  const citacao = (campo: string) => (Array.isArray(ai.citacoes) ? ai.citacoes : []).find((c) => c?.campo === campo && typeof c.trecho === "string")?.trecho ?? null;
  const confere = (t: string | null | undefined) => (t && acharTrecho(texto, t) ? t : null);
  type Leitura = { rotulo: string; valor: string; trecho: string | null };
  const leituras: Leitura[] = [];
  if (p.ai_status === "done") {
    const ato = p.ai_ato ?? ai.ato;
    if (ato) leituras.push({ rotulo: "Ato", valor: ato, trecho: confere(citacao("ato")) });
    if (p.ai_providencia) leituras.push({ rotulo: "Providência", valor: p.ai_providencia, trecho: confere(citacao("providencia")) });
    if (ai.prazo_dias) {
      leituras.push({
        rotulo: "Prazo", valor: `${ai.prazo_dias} dias ${ai.contagem === "corridos" ? "corridos" : "úteis"}${ai.prazo_origem === "lei" ? " (prazo legal do ato; a decisão não fixou)" : ""}`,
        trecho: confere(ai.trecho_prazo) ?? confere(citacao("prazo")),
      });
    }
    if (ai.fundamento) leituras.push({ rotulo: "Fundamento", valor: ai.fundamento, trecho: confere(citacao("fundamento")) });
    const partesIA = normalizarNomes(Array.isArray(ai.partes) ? ai.partes : []);
    if (partesIA.length) leituras.push({ rotulo: "Partes", valor: partesIA.join("; "), trecho: confere(citacao("partes")) ?? partesIA.map((x) => confere(x)).find(Boolean) ?? null });
    for (const v of (Array.isArray(ai.valores) ? ai.valores : []).slice(0, 6)) leituras.push({ rotulo: "Valor", valor: v, trecho: confere(v) ?? confere(citacao("valores")) });
    for (const d of (Array.isArray(ai.datas_citadas) ? ai.datas_citadas : []).slice(0, 6)) leituras.push({ rotulo: "Data citada", valor: d.includes("-") ? `${isoParaBR(d)}${d.slice(10).trim() ? ` ${d.slice(10).trim()}` : ""}` : d, trecho: confere(isoParaBR(d)) ?? confere(citacao("datas")) });
  }
  const conferidas = leituras.filter((l) => l.trecho).length;
  const pontos = (Array.isArray(ai.pontos_chave) ? ai.pontos_chave : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 3);
  // Conferência do prazo (ai-publicacao): "baixa" = a IA não criou prazo sugerido automático.
  const prazoIncerto = ai.prazo_confianca === "baixa";
  const prazoAlertas = (Array.isArray(ai.prazo_alertas) ? ai.prazo_alertas : []).filter((x): x is string => typeof x === "string" && !!x.trim());
  const aiQuando = quandoBR(ai._meta?.gerado_em, true);
  // Cliente bloqueou o WhatsApp (LGPD) ou pediu para não ser contatado: nada de link para o wa.me.
  const zapLiberado = proc?.clients ? canalLiberado("whatsapp", proc.clients) : false;
  const zap = proc?.clients && zapLiberado ? dadosWhatsApp(proc.clients.phone, proc.clients.name, p.numero_processo_mask, titulo) : null;
  // "Avisar o cliente": o que falta (cliente ligado, acesso ou telefone) ou a mensagem pronta
  const aviso: AvisoCliente = !procRaw?.client_id && !procRaw?.clients ? { tipo: "sem_cliente", processoId: procRaw?.id ?? null }
    : !verCliente ? { tipo: "sem_acesso" }
    : !proc?.clients ? { tipo: "sem_cliente", processoId: procRaw?.id ?? null }
    : !zapLiberado ? { tipo: "canal_bloqueado", cliente: normalizarNome(proc.clients.name).split(" ")[0] || "o cliente", clienteId: proc.clients.id }
    : zap ? { tipo: "ok", cliente: normalizarNome(proc.clients.name).split(" ")[0] || "o cliente", telefone: zap.telefone, mensagem: zap.mensagem }
    : { tipo: "sem_telefone", cliente: normalizarNome(proc.clients.name).split(" ")[0] || "o cliente", clienteId: proc.clients.id };
  const dataDisp = String(p.data_disponibilizacao ?? "").slice(0, 10);
  const anteriorMonitoramento = !!(oab?.created_at && dataDisp && dataDisp < diaBR(oab.created_at));
  const pelasRegras = p.ai_status !== "done" && !ehExterna;
  const lida = p.read_at != null;
  const aqui = embutido ? "/app/publicacoes" : `/app/publicacoes/${id}`;
  const gavetaHref = proc ? comAbrir(aqui, qs, `processo-${proc.id}`) : null;
  // Descarte: quem, quando e por quê (colunas da migração 20261210000200_1; sem elas, só o selo)
  const descartadaPor = status === "descartada" ? nomeDe(typeof p.discarded_by === "string" ? p.discarded_by : null) : null;
  const descartadaEm = status === "descartada" ? quandoBR(typeof p.discarded_at === "string" ? p.discarded_at : null) : null;
  const motivoDescarte = status === "descartada" && typeof p.discard_reason === "string" && p.discard_reason.trim() ? p.discard_reason.trim() : null;
  const primeiroAberto = dls.find((d) => d.status === "sugerido" || d.status === "confirmado") ?? null;
  const confirmarArquivar = {
    titulo: "Lida, sem providência?",
    texto: `A publicação sai da caixa e fica em Filtros › Mais › Sem providência.${dls.some((d) => d.status === "sugerido") ? " Os prazos ainda a confirmar dela saem da Agenda." : ""} Dá para desfazer logo depois.`,
    botao: "Arquivar",
  };

  // "Copiar citação": referência da comunicação para petições e controles
  const hash = typeof p.hash === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(p.hash) ? p.hash : null;
  const dataBR = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? isoParaBR(v.slice(0, 10)) : null);
  const tipoTxt = p.tipo_comunicacao && p.tipo_documento ? `${p.tipo_comunicacao} (${p.tipo_documento})` : (p.tipo_comunicacao ?? p.tipo_documento ?? "");
  const citacaoTxt = [
    [p.tribunal, p.orgao].filter(Boolean).join(", "),
    p.numero_processo_mask ? `Processo nº ${p.numero_processo_mask}${p.classe ? ` (${corrigirCaixaAlta(p.classe)})` : ""}` : null,
    externa
      ? `${tipoTxt || "Intimação"} recebida pelo ${rotuloFonte(externa.fonte)}, ${externa.modo === "ciencia" ? "com ciência em" : "disponibilizada no Diário em"} ${dataBR(externa.data_informada) ?? "—"}`
      : `${tipoTxt || "Comunicação"} disponibilizada no DJEN em ${dataBR(p.data_disponibilizacao) ?? "—"}${dataBR(p.data_publicacao) ? `, considerada publicada em ${dataBR(p.data_publicacao)}` : ""}`,
    p.numero_comunicacao ? `Comunicação nº ${p.numero_comunicacao}` : null,
    hash ? `Certidão: ${certidaoUrl(hash)}` : null,
  ].filter(Boolean).join(". ") + ".";

  return (
    <article className="@container space-y-6 [overflow-wrap:anywhere]" aria-labelledby="pub-titulo" data-pub-detalhe data-categoria={typeof p.categoria === "string" ? p.categoria : ""} data-status={status}>
      {/* Barra do detalhe (celular e tablet): voltar, posição na lista, anterior e próxima */}
      {!embutido && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 xl:hidden">
          <Link href={`/app/publicacoes${suf}`} className="btn-link inline-flex min-h-10 items-center gap-1"><ArrowLeft size={14} aria-hidden />Publicações</Link>
          {posicao != null && total > 1 && (
            <nav aria-label="Publicação anterior e próxima" className="flex items-center gap-2">
              <p className="text-caption text-muted">
                <span className="font-mono tabular-nums text-ink-2">{posicao}</span> de <span className="font-mono tabular-nums text-ink-2">{total}</span><span className="max-sm:sr-only"> nesta página da lista</span>
              </p>
              {anteriorId
                ? <Link href={`/app/publicacoes/${anteriorId}${suf}`} aria-label="Publicação anterior" title="Anterior" className="btn-ghost size-10 shrink-0 p-0"><ChevronLeft size={18} aria-hidden /></Link>
                : <span aria-hidden className="btn-ghost size-10 shrink-0 p-0 opacity-40"><ChevronLeft size={18} /></span>}
              {proximoId
                ? <Link href={`/app/publicacoes/${proximoId}${suf}`} aria-label="Próxima publicação" title="Próxima" className="btn-ghost size-10 shrink-0 p-0"><ChevronRight size={18} aria-hidden /></Link>
                : <span aria-hidden className="btn-ghost size-10 shrink-0 p-0 opacity-40"><ChevronRight size={18} /></span>}
            </nav>
          )}
        </div>
      )}

      {cancelada && (
        <div role="status" className="card flex gap-3 border-danger/40 bg-danger-50 p-4 text-small">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden />
          <div>
            <p className="text-ui text-danger">Cancelada no DJEN{dataCancel ? ` em ${dataCancel}` : ""}</p>
            <p className="mt-1 text-ink-2">{motivoCancel ? <>Motivo informado: {motivoCancel}</> : "O tribunal não informou o motivo."}</p>
            <p className="mt-1 text-ink-2">Os prazos ligados a ela foram marcados como cancelados. Confira no sistema do tribunal se houve nova intimação.</p>
          </div>
        </div>
      )}

      {status === "descartada" && (
        <div role="status" className="card flex flex-wrap gap-3 border-line bg-sunken p-4 text-small">
          <Info size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-ui text-ink">Publicação descartada</p>
            <p className="mt-1 text-ink-2">
              {descartadaPor || descartadaEm ? <>Descartada{descartadaPor ? <> por <strong className="font-semibold text-ink">{descartadaPor}</strong></> : null}{descartadaEm ? <> em <span className="tabular-nums">{descartadaEm}</span></> : null}.</> : "Saiu da caixa e não aparece nas listas abertas."}
            </p>
            <p className="mt-1 text-ink-2">{motivoDescarte ? <>Motivo: {motivoDescarte}</> : "Nenhum motivo informado."}</p>
          </div>
          {/* Reabrir descartada é "pub.decidir" (o servidor confere de novo) */}
          {podeTriar && podeDecidir && (
            <div className="shrink-0 self-center max-sm:w-full max-sm:pl-[30px]">
              <StatusButton id={id} para="nova" className="btn-ghost"><Undo2 size={15} aria-hidden />Devolver à caixa</StatusButton>
            </div>
          )}
        </div>
      )}

      {triagem && !cancelada && status !== "descartada" && (
        <div role="status" data-triagem="prazo-vencido" className="card flex gap-3 border-line bg-sunken p-4 text-small">
          <Info size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
          <div className="min-w-0">
            <p className="text-ui text-ink">{textoAvisoTriagem(triagem, status === "lida")}</p>
            <p className="mt-1 text-ink-2">
              {triagem.prazo_dias ? <>A leitura encontrou um prazo de {triagem.prazo_dias} {triagem.contagem === "corridos" ? (triagem.prazo_dias === 1 ? "dia corrido" : "dias corridos") : (triagem.prazo_dias === 1 ? "dia útil" : "dias úteis")}{triagem.em_dobro ? ", em dobro" : ""}, contado da disponibilização. </> : null}
              Por isso ela não virou prazo a confirmar, não entrou na Agenda e não gerou alerta. Se o prazo ainda valer para você (por exemplo, intimação pessoal depois desta publicação), lance o prazo à mão aqui embaixo ou marque a publicação como não lida.
            </p>
            {textoDuvidasToleradas(triagem) ? <p className="mt-1 text-ink-2" data-triagem-duvidas>{textoDuvidasToleradas(triagem)}</p> : null}
          </div>
        </div>
      )}

      <header className="space-y-3 border-b border-line pb-5">
        <div className="flex flex-wrap items-center gap-2 text-small">
          <CategoriaSelect id={id} valor={typeof p.categoria === "string" ? p.categoria : null} />
          <Urgencia v={p.ai_urgencia} />
          {SITUACAO_PUB[status] && <span className="badge border-line bg-sunken text-muted">{status === "descartada" ? "× " : ""}{SITUACAO_PUB[status]}</span>}
          {anteriorMonitoramento && <span className="badge border-line text-muted" title="Disponibilizada antes de a OAB entrar no monitoramento"><Clock size={11} aria-hidden />Anterior ao monitoramento</span>}
          {cancelada && <span className="badge border-danger/30 bg-danger-50 text-danger">Cancelada</span>}
          {edital && <span className="badge border-info/30 bg-info-50 text-info">Edital</span>}
          {ehExterna && <span className="badge border-tag-violet-line bg-tag-violet text-tag-violet-ink">{rotuloOrigemExterna(externa?.fonte)}</span>}
          {externa
            ? <span className="text-caption text-muted"><span className="text-data text-ink-2">{p.tribunal ?? "—"}</span> · {externa.modo === "ciencia" ? "ciência em" : "no Diário em"} <span className="font-mono tabular-nums">{dmy(externa.data_informada)}</span> (informada)</span>
            : <span className="text-caption text-muted"><span className="text-data text-ink-2">{p.tribunal ?? "—"}</span> · disponibilizada em <span className="font-mono tabular-nums">{dmy(p.data_disponibilizacao)}</span></span>}
        </div>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-[28rem]">
            <Titulo id="pub-titulo" className="text-title-2 text-ink">{titulo}</Titulo>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-2">
              {[p.tipo_comunicacao, p.tipo_documento].filter(Boolean).join(" · ") || "Comunicação"}
              {p.ai_status === "done" && (
                <span className={`badge ${conferidas ? "border-brand/30 bg-brand-50 text-brand-700" : "border-line text-muted"}`}>
                  <Sparkles size={11} aria-hidden />{conferidas ? "Lido pela IA, conferido no texto" : "Lido pela IA"}
                </span>
              )}
              {pelasRegras && (
                <span className="badge border-line text-muted" title="Categoria e prazo vieram das regras do tipo de comunicação, sem leitura da IA">
                  <Scale size={11} aria-hidden />Pelas regras
                </span>
              )}
            </p>
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
            {podeTriar && !cancelada && status === "nova" && <StatusButton id={id} para="lida" className="btn-ghost" proximoHref={proximoHref} title="Atalho: L">Marcar como lida</StatusButton>}
            {podeTriar && !cancelada && (status === "nova" || status === "lida") && (
              <StatusButton id={id} para="arquivada" className="btn-primary" proximoHref={proximoHref} domId="pub-arquivar" title="Atalho: A"
                confirmar={confirmarArquivar}>✓ Lida, sem providência</StatusButton>
            )}
            {podeTriar && status === "arquivada" && <StatusButton id={id} para="nova" className="btn-ghost"><Undo2 size={15} aria-hidden />Devolver à caixa</StatusButton>}
            {/* "Explicar ao cliente" (5.1): só aparece com cliente.whatsapp; a IA sugere, a pessoa aprova */}
            <BotaoExplicarCliente ctx={ctx} publicationId={id} numero={p.numero_processo_mask ?? null} />
            {/* Sem "pub.triar" o menu some inteiro (as ações dele mudam a situação da publicação) */}
            {podeTriar && (
              <PubMenu id={id} status={status} lida={lida} tituloSugerido={p.ai_providencia ?? titulo} pubRotulo={p.ai_ato ?? p.tipo_comunicacao ?? titulo}
                membros={membros} eu={user.id} aviso={aviso} processo={proc ? { id: proc.id, nome: proc.numero_mask } : null}
                proximoHref={proximoHref} />
            )}
          </div>
        </div>
        <dl className="grid gap-x-8 gap-y-2 text-small @3xl:grid-cols-2">
          {partes.length > 0 && (
            <div>
              <dt className="sr-only">Partes</dt>
              <dd className="text-ink-2">{partes.slice(0, 4).join(" · ")}{partes.length > 4 ? ` e mais ${partes.length - 4}` : ""}</dd>
              {!proc && p.numero_processo && (
                <dd className="mt-1 flex gap-1.5 text-caption text-muted"><Info size={12} aria-hidden className="mt-0.5 shrink-0" />Partes lidas da própria publicação, porque o processo não está cadastrado. Confira os nomes antes de cadastrar.</dd>
              )}
            </div>
          )}
          {p.numero_processo_mask && (
            <div><dt className="sr-only">Número do processo</dt><dd className="flex flex-wrap items-center gap-x-1.5">
              <CopiarNumero numero={p.numero_processo_mask} />{p.classe ? <span className="text-muted">· {corrigirCaixaAlta(p.classe)}</span> : null}
              {gavetaHref && <Link href={gavetaHref} scroll={false} className="btn-link text-small">Ver processo</Link>}
            </dd></div>
          )}
          {p.orgao && <div className="@2xl:col-span-2"><dt className="sr-only">Órgão</dt><dd className="text-muted">{p.orgao}</dd></div>}
        </dl>
        {/* Regras da caixa: urgente, etiquetas, responsável e "Atribuída pela regra X" (some sem nada a mostrar) */}
        <OrigemRegras ctx={ctx} pub={p} nomeDe={nomeDe} />
      </header>

      <div className="grid gap-5 @4xl:grid-cols-[1fr_340px] @4xl:items-start">
        {/* Coluna do processo e dos prazos: vem primeiro em telas estreitas */}
        <aside className="min-w-0 space-y-4 @4xl:order-2" aria-label="Processo e prazos">
          {/* Providência sugerida: o que fazer com esta publicação. Da leitura da IA; sem IA, a orientação da categoria. */}
          {(() => {
            const daIA = p.ai_status === "done" && typeof p.ai_providencia === "string" && p.ai_providencia.trim() ? p.ai_providencia.trim() : null;
            const cat = typeof p.categoria === "string" && p.categoria in CATEGORIAS ? CATEGORIAS[p.categoria as keyof typeof CATEGORIAS] : null;
            const texto = daIA ?? cat?.desc ?? null;
            if (!texto) return null;
            return (
              <section className="card border-brand/25 bg-brand-50/60 p-5" aria-labelledby="h-providencia">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="h-providencia" className="eyebrow text-brand-700">Providência sugerida</h2>
                  <span className="badge border-line text-muted">{daIA ? <><Sparkles size={11} aria-hidden />IA</> : "pela categoria"}</span>
                </div>
                <p className="mt-2 text-ui font-semibold text-ink">{texto}</p>
                <p className="mt-2 text-caption text-muted">Sugestão para orientar a triagem. A decisão é sua.</p>
                {daIA && leituras.length > 0 && <a href="#h-leitura" className="btn-link mt-2 inline-flex items-center gap-1 text-small">→ De onde saiu esta leitura</a>}
              </section>
            );
          })()}
          <section className={`card p-5 ${!proc && p.numero_processo ? "border-warn/50 bg-warn-50" : ""}`} aria-labelledby="h-proc">
            <h2 id="h-proc" className="eyebrow">Processo</h2>
            {proc ? (
              <p className="mt-2 text-small">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={gavetaHref ?? `/app/processos/${proc.id}`} scroll={false} className="text-data font-semibold text-ink hover:underline">{proc.numero_mask}</Link>
                  <Link href={`/app/processos/${proc.id}`} className="btn-link text-caption">Abrir completo</Link>
                </span>
                {proc.clients?.name ? <span className="mt-1 block text-muted">Cliente: <Link href={`/app/clientes/${proc.clients.id}`} className="btn-link pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center">{normalizarNome(proc.clients.name)}</Link></span>
                  : procRaw?.clients ? <span className="block text-muted">Cliente informado (sem acesso a clientes).</span>
                  : <span className="block text-muted">Sem cliente vinculado.</span>}
              </p>
            ) : p.numero_processo ? (
              <div className="mt-2 space-y-3 text-small">
                <p className="flex gap-2 text-ink-2"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />Este processo ainda não está cadastrado. Cadastre para confirmar o prazo e acompanhar as próximas publicações.</p>
                <NovoProcessoDialog publicationId={id} numeroMask={p.numero_processo_mask ?? p.numero_processo} tribunal={p.tribunal} classe={p.classe} orgao={p.orgao}
                  area={ai.area ?? null} partes={partes} membros={membros} eu={user.id} socio={socio} iaLigada={iaProcessoLigada(office)}
                  prazo={primeiroSugerido ? { id: primeiroSugerido.id, titulo: primeiroSugerido.title, fim: primeiroSugerido.data_fim } : null}
                  className="btn-primary w-full" />
                <ActionButton action={createProcessFromPublication.bind(null, id)} className="btn-link text-small">Cadastrar só com o número</ActionButton>
              </div>
            ) : <p className="mt-2 text-small text-muted">Publicação sem número de processo.</p>}
          </section>

          {/* Audiência lida na publicação: sugerida até alguém confirmar na agenda (item 3.1) */}
          {audiencias?.map((a) => (
            <AudienciaSugeridaCartao key={a.id} a={paraCartao(a, p.numero_processo_mask ?? null, titulo)} podeDecidir={ehSocio || podeAgenda} />
          ))}

          {dls.map((d) => {
            const exLido = lerExplicacao(d.explanation);
            // Intimação colada: rótulos da ciência/Diário (também depois de um "Ajustar o prazo", que grava os do DJEN)
            const ex = externa
              ? { ...exLido, steps: rotularPassosExternos(exLido.steps ?? [], externa.modo, externa.data_informada), resumo: trocarResumoExterno(exLido.resumo, externa.modo, externa.data_informada) }
              : exLido;
            const cancelado = d.status === "cancelado";
            const semProc = !d.process_id;
            const legendaId = `prazo-${d.id}-legenda`;
            const motivo = normalizarDobro(d.dobro_motivo) ?? normalizarDobro(ex.dobro_motivo) ?? normalizarDobro(ex.dobro_para);
            const manual = !(ex.steps ?? []).length;
            const ehPrimeiro = primeiroSugerido?.id === d.id;
            const trecho = confere(ex.trecho);
            // Faixa da data fatal nas cores de prazo: crítico (vencido/até 2 dias úteis), próximo (meta interna), em dia
            const tomFatal = d.data_fim && d.status !== "cumprido" ? situacaoPrazo(d.data_fim, hoje, feriados, d.meta_interna).tom : "muted";
            // Atribuído a alguém fora da lista de membros (saiu do escritório): texto neutro, não "a definir"
            const atribuido = typeof d.assigned_to === "string" && d.assigned_to !== "";
            const responsavel = atribuido ? nomeDe(d.assigned_to) ?? "alguém da equipe" : null;
            // Atalhos do prazo confirmado: a gaveta da Agenda abre pelo id, na semana da data fatal
            const fimIso = d.data_fim ? String(d.data_fim).slice(0, 10) : null;
            const agendaHref = `/app/agenda?${fimIso ? `d=${fimIso}&` : ""}abrir=prazo:${d.id}`;
            const atalhosPrazo = (
              <div className="flex flex-wrap gap-2">
                <Link href={agendaHref} className="btn-ghost min-w-0 flex-1 basis-40"><CalendarDays size={16} aria-hidden />Ver na agenda</Link>
                {proc && d.process_id === proc.id && <Link href={`/app/processos/${proc.id}?aba=prazos`} className="btn-ghost min-w-0 flex-1 basis-40">Prazos do processo</Link>}
              </div>
            );
            const faixaFatal = tomFatal === "danger" ? "border-deadline-critical-line bg-deadline-critical-bg" : tomFatal === "warn" ? "border-deadline-soon-line bg-deadline-soon-bg" : "border-line bg-sunken";
            return (
              <section key={d.id} className={`card p-5 ${d.status === "sugerido" ? "dashed-pending" : ""} ${cancelado ? "opacity-80" : ""}`} aria-labelledby={`h-dl-${d.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id={`h-dl-${d.id}`} className="eyebrow">{STATUS_TITULO[d.status] ?? "Prazo"}</h2>
                  <div className="flex flex-wrap gap-1">
                    {cancelado
                      ? <span className="badge border-danger/30 bg-danger-50 text-danger">cancelado no DJEN</span>
                      : (d.em_dobro || motivo) && <span className={`badge ${d.em_dobro ? "border-info/30 bg-info-50 text-info" : "border-line text-muted"}`}>{dobroResumo(motivo, !!d.em_dobro)}</span>}
                    {/* Destinatário parece ente público e o prazo não está em dobro: só levanta a dúvida */}
                    {!cancelado && !motivo && (d.status === "sugerido" || d.status === "confirmado") && (
                      <DobroDuvida destinatarios={p.destinatarios} partes={ai.partes} emDobro={!!d.em_dobro} href={`#h-dl-${d.id}`} />
                    )}
                    <span className={`badge ${manual ? "border-line text-muted" : "border-brand/30 bg-brand-50 text-brand-700"}`}>
                      {manual ? "Data informada à mão" : <><Scale size={11} aria-hidden />Data pelas regras</>}
                    </span>
                  </div>
                </div>
                <p className={`mt-2 text-title-3 text-ink ${cancelado ? "line-through" : ""}`}>{d.title}</p>
                {d.status === "sugerido" && <p className="mt-0.5 font-voice text-[0.9375rem] leading-6">Confira a contagem antes de confirmar.</p>}
                {d.data_fim && (
                  cancelado ? (
                    <div className="mt-3 rounded-lg border border-line bg-sunken p-4">
                      <p className="eyebrow">Data fatal (sem efeito)</p>
                      <p className="mt-1 text-title-2 tabular-nums text-muted line-through"><span className="sr-only">Cancelado: </span>{dmy(d.data_fim)}</p>
                    </div>
                  ) : (
                    <div className={`mt-3 rounded-lg border p-4 ${faixaFatal}`}>
                      <p className="eyebrow">Data fatal</p>
                      <p className="mt-1 text-title-2 tabular-nums slashed-zero text-ink">{fmtBR(String(d.data_fim).slice(0, 10))}</p>
                      {d.status !== "cumprido" && <p className="mt-1 text-ui"><SituacaoPrazo fim={d.data_fim} hoje={hoje} feriados={feriados} meta={d.meta_interna} /></p>}
                      {d.status !== "cumprido" && passouRecesso(d.data_inicio ?? ex.publicacao ?? p.data_publicacao ?? dataDisp, d.data_fim) && (
                        <p className="mt-1 text-small text-ink-2">Vence em {dmy(d.data_fim)}, depois do recesso forense.</p>
                      )}
                      {!manual && <p className="mt-1"><AbrirAncora alvo={`como-contei-${d.id}`}>Ver como contei</AbrirAncora></p>}
                      {d.meta_interna && <p className="mt-2 border-t border-ink/10 pt-2 text-small text-ink-2">Meta interna: <span className="text-data text-ink">{dmy(d.meta_interna)}</span> ({metaTxt(String(d.meta_interna).slice(0, 10), String(d.data_fim).slice(0, 10))})</p>}
                    </div>
                  )
                )}
                {d.data_fim && !cancelado && (
                  <details className="mt-3 rounded-lg border border-line p-3" open={d.status === "sugerido" || undefined}>
                    <summary className="cursor-pointer text-ui text-ink">Calendário do prazo</summary>
                    <div className="mt-3">
                      <MiniCalendario idBase={`cal-${d.id}`} steps={ex.steps ?? []}
                        disponibilizacao={externa ? (externa.modo === "diario" ? externa.data_informada : null) : p.data_disponibilizacao ? String(p.data_disponibilizacao).slice(0, 10) : null}
                        publicacao={ex.publicacao ?? (p.data_publicacao ? String(p.data_publicacao).slice(0, 10) : null)}
                        inicio={d.data_inicio ? String(d.data_inicio).slice(0, 10) : null} fim={String(d.data_fim)} meta={d.meta_interna ?? null}
                        feriados={feriados} hoje={hoje} contagem={d.contagem === "corridos" ? "corridos" : "uteis"} />
                    </div>
                  </details>
                )}
                {d.prazo_dias && <p className="mt-3 text-small text-ink-2"><span className="font-semibold tabular-nums text-ink">{d.prazo_dias}</span> dias {d.contagem === "uteis" ? "úteis" : "corridos"}{d.fundamento ? ` · ${d.fundamento}` : ""}</p>}
                {(d.status === "sugerido" || d.status === "confirmado") && (
                  <p className={`${d.prazo_dias ? "mt-1" : "mt-3"} text-small text-ink-2`}>Responsável: <span className={responsavel ? "font-semibold text-ink" : "text-muted"}>{responsavel ?? "a definir"}</span></p>
                )}
                {ex.trecho && (
                  <blockquote className="mt-2 border-l-2 border-warn pl-3 font-serif text-[0.9375rem] leading-relaxed italic text-ink-2">
                    “{ex.trecho}”
                    {trecho && <span className="mt-1 block not-italic"><VerNoTexto trecho={trecho} /></span>}
                  </blockquote>
                )}

                {!cancelado && (
                  <details id={`como-contei-${d.id}`} className="mt-3 scroll-mt-24 rounded-lg border border-line p-3">
                    <summary className="cursor-pointer text-ui text-ink">Como contamos</summary>
                    <div className="mt-3 space-y-3">
                      <ComoContamos ex={ex} idBase={`cc-${d.id}`} prazoDias={d.prazo_dias ?? null} contagem={d.contagem === "corridos" ? "corridos" : "uteis"}
                        emDobro={!!d.em_dobro} dobroMotivo={motivo} tribunal={p.tribunal} metaInterna={d.meta_interna} dataFim={d.data_fim} />
                      <FundamentosLegais ex={ex} idBase={`fl-${d.id}`} contagem={d.contagem === "corridos" ? "corridos" : "uteis"} prazoDias={d.prazo_dias ?? null}
                        emDobro={!!d.em_dobro} motivo={motivo} disponibilizacao={externa ? null : dataDisp || null}
                        externa={externa ? { modo: externa.modo, data: externa.data_informada } : null} />
                      <AbrirAncora alvo={`h-dl-${d.id}`} className="btn-link text-caption">Ir para o prazo</AbrirAncora>
                    </div>
                  </details>
                )}

                {cancelado ? (
                  <p className="mt-4 border-t border-line pt-4 text-small text-ink-2">A publicação foi cancelada no DJEN, então este prazo não vale mais. Nada a fazer aqui.</p>
                ) : (
                  <div className="mt-4 space-y-3 border-t border-line pt-4">
                    {(d.status === "sugerido" || d.status === "confirmado") && (
                      <ConferidoToggle id={d.id} value={!!d.conferido_tribunal} em={d.conferido_tribunal_em ?? null} porMim={d.conferido_tribunal_por === user.id} porNome={nomeDe(d.conferido_tribunal_por)} />
                    )}
                    {/* 2ª conferência: só com a migração 20261208000300_1 (coluna presente) e depois da 1ª */}
                    {(d.status === "sugerido" || d.status === "confirmado") && "segunda_conferencia_por" in d && !!d.conferido_tribunal && (
                      <SegundaConferencia key={`${d.id}-${d.data_fim}-${d.segunda_conferencia_por ?? ""}-${d.segunda_conferencia_em ?? ""}`} id={d.id} por={d.segunda_conferencia_por ?? null} porNome={nomeDe(d.segunda_conferencia_por)}
                        porMim={d.segunda_conferencia_por === user.id} em={d.segunda_conferencia_em ?? null} podeDesfazer={ehSocio}
                        motivo={!podeConfirmar ? "feita por quem tem a permissão “Confirmar prazo”."
                          : d.confirmed_by === user.id ? "você confirmou este prazo; outra pessoa da equipe confere."
                          : d.conferido_tribunal_por === user.id ? "você fez a primeira conferência; outra pessoa da equipe confere."
                          : null} />
                    )}
                    {d.status === "sugerido" && (
                      <>
                        {socio ? (
                          <div className="space-y-2">
                            <div id={ehPrimeiro && !semProc ? "pub-confirmar" : undefined} data-vencido={d.data_fim && String(d.data_fim).slice(0, 10) < hoje ? "1" : undefined} className="[&>span]:flex [&>span]:w-full">
                              <ActionButton action={confirmDeadline.bind(null, d.id, undefined)} className="btn-brand w-full"
                                disabled={semProc} describedBy={semProc ? legendaId : `${legendaId}-nota`}>Confirmar prazo</ActionButton>
                            </div>
                            {!semProc && <p id={`${legendaId}-nota`} className="text-caption text-muted">Ao confirmar, o prazo vai para a Agenda e vira tarefa no Board.</p>}
                            {semProc && (
                              <>
                                <p id={legendaId} className="text-caption text-muted">
                                  {p.numero_processo ? "Confirmar fica disponível depois de cadastrar o processo. Faça os dois de uma vez:" : "Publicação sem número de processo: lance o prazo pela Agenda."}
                                </p>
                                {p.numero_processo && (
                                  <div id={ehPrimeiro ? "pub-confirmar" : undefined} className="space-y-1.5 [&>span]:flex [&>span]:w-full">
                                    <ActionButton action={createProcessAndConfirmDeadline.bind(null, d.id, undefined)} className="btn-primary w-full">Cadastrar e confirmar</ActionButton>
                                    <NovoProcessoDialog publicationId={id} numeroMask={p.numero_processo_mask ?? p.numero_processo} tribunal={p.tribunal} classe={p.classe} orgao={p.orgao}
                                      area={ai.area ?? null} partes={partes} membros={membros} eu={user.id} socio={socio} iaLigada={iaProcessoLigada(office)}
                                      prazo={{ id: d.id, titulo: d.title, fim: d.data_fim }} confirmarPadrao
                                      label="Cadastrar com mais dados e confirmar" className="btn-link w-full text-small" />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        ) : (
                          <div role="status" className="rounded-lg border border-warn/30 bg-warn-50 p-3 text-small">
                            <p className="text-ui text-warn">Aguardando confirmação</p>
                            <p className="mt-1 text-small text-ink">Sua função não confirma prazos. Quem tem a permissão &quot;Confirmar prazo&quot; (sócios sempre têm) confirma.{podeRecalcSugerido ? " Você pode conferir no tribunal e ajustar a contagem abaixo." : ""}</p>
                          </div>
                        )}
                        {podeBaixar && (
                          <div id={primeiroAberto?.id === d.id ? "pub-cumprido" : undefined} className="[&>span]:flex [&>span]:w-full">
                            <ActionButton action={markDeadlineDone.bind(null, d.id)} className="btn-ghost w-full" disabled={semProc}
                              describedBy={semProc ? legendaId : undefined}
                              confirm="Marcar este prazo como já cumprido? Ele sai dos prazos a confirmar e não vai para a Agenda.">Já foi cumprido</ActionButton>
                          </div>
                        )}
                        {podeRecalcSugerido && ex.steps?.length ? (
                          <RecalcForm id={d.id} dias={d.prazo_dias ?? 15} contagem={d.contagem === "corridos" ? "corridos" : "uteis"} emDobro={!!d.em_dobro} dobroMotivo={motivo} juizado={juizado} rito={rito} />
                        ) : null}
                        {podeDescartar && (
                          <div className="[&>span]:flex [&>span]:w-full">
                            <ActionButton action={discardDeadline.bind(null, d.id)} className="btn-ghost w-full text-danger"
                              confirm="Descartar este prazo? Ele sai da Agenda e das tarefas.">Descartar prazo</ActionButton>
                          </div>
                        )}
                      </>
                    )}
                    {d.status === "confirmado" && (podeBaixar || podeDescartar || podeAjustar ? (
                      <div className="space-y-2 [&>span]:flex [&>span]:w-full">
                        {atalhosPrazo}
                        {podeBaixar && (
                          <div id={primeiroAberto?.id === d.id ? "pub-cumprido" : undefined} className="[&>span]:flex [&>span]:w-full">
                            <ActionButton action={markDeadlineDone.bind(null, d.id)} className="btn-primary w-full"
                              disabled={semProc} describedBy={semProc ? legendaId : undefined}>Já foi cumprido</ActionButton>
                          </div>
                        )}
                        {podeBaixar && semProc && <p id={legendaId} className="text-caption text-muted">Cadastre o processo antes de dar baixa.</p>}
                        {podeAjustar && ex.steps?.length ? (
                          <RecalcForm id={d.id} dias={d.prazo_dias ?? 15} contagem={d.contagem === "corridos" ? "corridos" : "uteis"} emDobro={!!d.em_dobro} dobroMotivo={motivo} juizado={juizado} rito={rito} />
                        ) : null}
                        {podeDescartar && (
                          <ActionButton action={discardDeadline.bind(null, d.id)} className="btn-ghost w-full text-danger"
                            confirm="Descartar este prazo confirmado? Ele sai da Agenda e as tarefas abertas dele são apagadas.">Descartar prazo</ActionButton>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {atalhosPrazo}
                        <p role="status" className="text-small text-ink-2">Dar baixa no prazo depende de permissão. Quando terminar, mova a tarefa para Revisão.</p>
                      </div>
                    ))}
                  </div>
                )}
                <p className="mt-4 text-caption text-muted">Sugestão automática. A contagem final é responsabilidade do advogado. Confira feriados locais e suspensões do tribunal.</p>
                <Link href={suporteHref(`Algo errado no prazo: ${d.title}`, `prazo:${d.id}`)} className="mt-2 inline-flex items-center gap-1 text-caption font-semibold text-ink-2 hover:underline">
                  <LifeBuoy size={12} aria-hidden />Algo errado neste prazo?
                </Link>
              </section>
            );
          })}

          {!dls.length && p.ai_status !== "pending" && p.ai_status !== "processing" && !cancelada && (
            <section className="card border-warn/40 p-5" aria-labelledby="h-semprazo">
              <h2 id="h-semprazo" className="eyebrow">Prazo</h2>
              {podeLancar ? (
                <>
                  <p className="mt-2 text-small text-ink-2">{triagem
                    ? <>O prazo lido nesta publicação venceu em <span className="font-mono tabular-nums">{dmy(triagem.data_fim)}</span>, antes de você entrar, e por isso não foi sugerido. Se ainda houver prazo a cumprir, informe a data fatal:</>
                    : "Não identificamos prazo nesta publicação. Se houver, informe a data fatal:"}</p>
                  <ManualDeadlineForm publicationId={id} podeConfirmar={podeConfirmar} />
                </>
              ) : (
                <p className="mt-2 text-small text-ink-2">{triagem
                  ? <>O prazo lido nesta publicação venceu em <span className="font-mono tabular-nums">{dmy(triagem.data_fim)}</span>, antes de você entrar, e por isso não foi sugerido. Sua função não lança prazos; se ainda houver um, avise quem tem a permissão “Lançar prazo”.</>
                  : "Não identificamos prazo nesta publicação. Sua função não lança prazos; se houver um, avise quem tem a permissão “Lançar prazo”."}</p>
              )}
              <Link href={suporteHref(`Faltou prazo na publicação ${p.numero_processo_mask ?? ""}`.trim(), `publicacao:${id}`)} className="mt-3 inline-flex items-center gap-1 text-caption font-semibold text-ink-2 hover:underline">
                <LifeBuoy size={12} aria-hidden />Acha que havia prazo aqui? Avise-nos
              </Link>
            </section>
          )}

          {related?.length ? (
            <section className="card overflow-hidden" aria-labelledby="h-rel">
              <h2 id="h-rel" className="eyebrow border-b border-line bg-sunken px-4 py-2.5">Outras publicações do processo</h2>
              <ul className="divide-y divide-line text-small">
                {related.map((r) => (
                  <li key={r.id}>
                    <Link href={`/app/publicacoes/${r.id}${suf}`} className="flex min-h-11 items-center gap-3 px-4 py-2.5 outline-none transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
                      <span className="shrink-0 text-data text-muted">{dmy(r.data_disponibilizacao)}</span>
                      <span className={`min-w-0 flex-1 ${r.read_at == null ? "font-semibold text-ink" : "text-ink-2"}`}>
                        {r.read_at == null && <span className="sr-only">Não lida: </span>}{r.ai_title ?? r.tipo_comunicacao ?? "Publicação"}
                      </span>
                      <ChevronRight size={16} aria-hidden className="shrink-0 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>

        <div className="min-w-0 space-y-6 @4xl:order-1">
          <section className="card p-5" aria-labelledby="h-resumo">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="h-resumo" className="text-title-3 text-ink">Resumo</h2>
              {p.ai_status === "done" && <span className="badge border-line text-muted"><Sparkles size={11} aria-hidden />Gerado por IA</span>}
            </div>
            {p.ai_status === "done" ? (
              <>
                <p className="mt-3 text-body text-ink">{p.ai_summary}</p>
                {pontos.length > 0 && (
                  <ul className="mt-3 list-disc space-y-1.5 pl-5 text-small text-ink-2 marker:text-muted" aria-label="Pontos-chave">
                    {pontos.map((x) => <li key={x}>{x}</li>)}
                  </ul>
                )}
                {(prazoIncerto || prazoAlertas.length > 0) && (
                  <div role="note" className="mt-3 rounded-lg border border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
                    <p className="text-ui">{prazoIncerto ? "Prazo com leitura incerta: confira no texto integral" : "Pontos de atenção no prazo"}</p>
                    {prazoIncerto && <p className="mt-0.5 text-small text-ink-2">A IA não teve segurança sobre o número de dias e não sugeriu prazo automático. Confira e, se houver, lance o prazo à mão.</p>}
                    {prazoAlertas.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5 text-small text-ink-2">{prazoAlertas.map((a, i) => <li key={i}>{a}</li>)}</ul>}
                  </div>
                )}
                {ai.area && <p className="mt-3 text-small text-ink"><span className="text-muted">Área:</span> {ai.area}</p>}
                <p className="mt-4 text-caption text-muted">
                  Resumo gerado por IA{aiQuando ? ` em ${aiQuando}` : ""}{ai._meta?.modelo ? ` (${ai._meta.modelo})` : ""}. Confira sempre o texto integral.
                </p>
              </>
            ) : (
              <p className="mt-2 text-small text-muted">{p.ai_status === "skipped" ? "IA desligada para este escritório. Leia o texto integral abaixo." : p.ai_status === "error" ? "Não conseguimos resumir agora; tentaremos de novo. O texto integral está abaixo." : "Resumo em preparação…"}</p>
            )}
          </section>

          {leituras.length > 0 && (
            <section className="card p-5" aria-labelledby="h-leitura">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="h-leitura" className="text-title-3 text-ink">De onde saiu esta leitura</h2>
                <span className="text-caption tabular-nums text-muted">{conferidas} de {leituras.length} conferidas no texto</span>
              </div>
              <dl className="mt-3 divide-y divide-line text-small">
                {leituras.map((l, i) => (
                  <div key={`${l.rotulo}-${i}`} className="grid gap-1 py-2 @2xl:grid-cols-[120px_1fr_auto] @2xl:items-baseline @2xl:gap-3">
                    <dt className="text-muted">{l.rotulo}</dt>
                    <dd className="min-w-0 text-ink">{l.valor}</dd>
                    <dd className="shrink-0">
                      {l.trecho ? <VerNoTexto trecho={l.trecho} /> : <span className="text-caption text-warn">Não achamos no texto · confira</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <section className="card p-5" aria-labelledby="h-texto">
            <h2 id="h-texto" className="text-title-3 text-ink">Texto integral</h2>
            {texto ? <TextoIntegral texto={texto} tituloId="h-texto" /> : <p className="mt-2 text-small text-muted">O DJEN não enviou o texto desta comunicação. Use a certidão ou abra no tribunal.</p>}
          </section>

          <section className="card p-5 text-small" aria-labelledby="h-origem">
            <h2 id="h-origem" className="text-title-3 text-ink">De onde veio</h2>
            <dl className="mt-4 grid gap-x-6 gap-y-3 text-ink @2xl:grid-cols-2 [&_dt]:text-caption [&_dt]:font-medium">
              {ehExterna ? (
                <>
                  <div><dt className="text-muted">Fonte</dt><dd>{rotuloOrigemExterna(externa?.fonte)}{externa?.entrada === "pdf" ? " (PDF enviado)" : ""}</dd></div>
                  <div><dt className="text-muted">{externa?.modo === "diario" ? "Disponibilizada no Diário (informada)" : "Ciência (informada)"}</dt><dd className="tabular-nums">{externa ? fmtBR(externa.data_informada) : "—"}</dd></div>
                  <div><dt className="text-muted">{externa?.modo === "diario" ? "Considerada publicada" : "Intimação considerada feita"}</dt><dd className="tabular-nums">{p.data_publicacao ? fmtBR(String(p.data_publicacao).slice(0, 10)) : "—"}</dd></div>
                  <div><dt className="text-muted">Incluída no Advogando</dt><dd className="tabular-nums">{quandoBR(p.created_at, true) ?? "—"}{externa?.enviado_por ? ` · por ${nomeDe(externa.enviado_por) ?? "alguém da equipe"}` : ""}</dd></div>
                </>
              ) : (
                <>
              <div><dt className="text-muted">Fonte</dt><dd>DJEN (Diário de Justiça Eletrônico Nacional){edital ? " · Plataforma de Editais" : ""}</dd></div>
              <div><dt className="text-muted">Disponibilizada no DJEN</dt><dd className="tabular-nums">{fmtBR(String(p.data_disponibilizacao).slice(0, 10))}</dd></div>
              <div><dt className="text-muted">Considerada publicada</dt><dd className="tabular-nums">{p.data_publicacao ? fmtBR(String(p.data_publicacao).slice(0, 10)) : "1º dia útil seguinte"}</dd></div>
              <div><dt className="text-muted">Capturada pelo Advogando</dt><dd className="tabular-nums">{quandoBR(p.created_at, true) ?? "—"}</dd></div>
              <div><dt className="text-muted">OAB que captou</dt><dd>{oab ? `${rotuloOab(oab.uf, oab.number)}${oab.holder_name ? ` · ${normalizarNome(oab.holder_name)}` : ""}` : "Busca pelo número do processo"}</dd></div>
                </>
              )}
              <div><dt className="text-muted">Tipo</dt><dd>{p.tipo_comunicacao ?? "—"}{p.tipo_documento ? ` · ${p.tipo_documento}` : ""}</dd></div>
              {p.numero_comunicacao && <div><dt className="text-muted">Nº da comunicação</dt><dd className="text-data">{p.numero_comunicacao}</dd></div>}
              <div className="@2xl:col-span-2">
                <dt className="text-muted">Advogados intimados</dt>
                <dd>{advs.map((a) => `${normalizarNome(a.nome)} (${a.numero_oab ? rotuloOab(a.uf_oab, a.numero_oab) : "OAB não informada"})`).join("; ") || "—"}</dd>
              </div>
              {destNomes.length > 0 && (
                <div className="@2xl:col-span-2">
                  <dt className="text-muted">Destinatários</dt>
                  <dd>
                    {destNomes.slice(0, 3).join("; ")}
                    {destNomes.length > 3 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-small font-semibold text-ink-2">e mais {destNomes.length - 3}</summary>
                        <p className="mt-1 text-ink-2">{destNomes.slice(3).join("; ")}</p>
                      </details>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {!ehExterna && <a className="btn-ghost" href={`/api/publicacoes/${p.id}/certidao`} target="_blank" rel="noopener noreferrer"><FileText size={16} aria-hidden />Certidão do DJEN</a>}
              {p.link && /^https:\/\//.test(p.link) && <a className="btn-ghost" href={p.link} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden />Abrir no tribunal</a>}
              <CopiarCitacao texto={citacaoTxt} />
            </div>
            <p className="mt-4 flex items-start gap-1.5 text-caption text-muted"><ShieldCheck size={14} aria-hidden className="mt-px shrink-0" />{ehExterna ? "O texto acima foi colado ou enviado pela equipe; confira no sistema do tribunal. O resumo e os destaques são auxílio de leitura." : "O texto acima é o publicado no DJEN; o resumo e os destaques são auxílio de leitura."}</p>
          </section>
        </div>
      </div>
    </article>
  );
}
