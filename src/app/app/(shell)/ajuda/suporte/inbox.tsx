import Link from "@/components/link";
import type { ReactNode } from "react";
import { ArrowLeft, MessageCircle, Plus } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { SITE } from "@/lib/site";
import { SUPORTE_PRAZO_RESPOSTA, suporteWhatsapp } from "@/lib/suporte";
import { Empty, PageHeader, relTime } from "@/components/app/bits";
import { CaixaEntrada } from "@/components/illustrations";
import { AjudaAbas } from "../abas";
import { TicketForm, ReplyForm, ResolveButton } from "./form";
import { AnexosList } from "./anexos";
import { MarkTicketSeen } from "./[id]/seen";
import { STATUS_LABEL, STATUS_CLS, CATEGORIA_LABEL, anexosDe } from "./status";

/**
 * Caixa de conversas com o suporte, em dois painéis.
 *  - Esquerda: "+ Nova conversa", Minhas | Do escritório (?de=escritorio, só sócios veem as dos outros) e a lista.
 *  - Direita: a conversa (?conversa=<id> ou /app/ajuda/suporte/<id>), o formulário (?nova=1) ou um convite para escolher.
 * No celular aparece um painel por vez (a lista, ou a conversa com "voltar").
 * Parâmetros antigos seguem valendo: ?novo=1 (formulário), ?ver=escritorio e ?de=/app/... (tela de origem).
 */
export type InboxParams = {
  conversa?: string; nova?: string; novo?: string; criado?: string; anexo?: string;
  de?: string; ver?: string; origem?: string;
  assunto?: string; mensagem?: string; categoria?: string; ref?: string;
};

export const INBOX_BASE = "/app/ajuda/suporte";
const UUID = /^[0-9a-f-]{36}$/i;
const REF_RE = /^(publicacao|prazo|processo|cliente):[0-9a-f-]{36}$/i;

type TicketRow = { id: string; subject: string; category: string; status: string; last_message_at: string; created_at: string; user_id: string; user_unread?: boolean };
type Ticket = { id: string; subject: string; category: string; status: string; context: Record<string, string> | null; created_at: string; user_id: string; user_unread?: boolean };
type Msg = { id: string; author_id: string | null; from_staff: boolean; body: string; created_at: string; attachments?: unknown };

const fmt = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const REF_HREF: Record<string, (id: string) => string> = {
  publicacao: (id) => `/app/publicacoes/${id}`,
  processo: (id) => `/app/processos/${id}`,
  cliente: (id) => `/app/clientes/${id}`,
  prazo: () => "/app/agenda",
};
const REF_LABEL: Record<string, string> = { publicacao: "a publicação", processo: "o processo", cliente: "o cliente", prazo: "o prazo" };

function Rodape() {
  return (
    <p className="mt-6 px-1 text-caption text-muted">
      <a href="/termos" target="_blank" rel="noopener" className="underline underline-offset-2">Termos de uso</a>
      {" · "}
      <a href="/privacidade" target="_blank" rel="noopener" className="underline underline-offset-2">Política de privacidade</a>
    </p>
  );
}

export async function SupportInbox({ sp, conversaId }: { sp: InboxParams; conversaId?: string }) {
  const { supabase, office, user, role } = await requireOffice();
  const socio = role === "owner" || role === "admin";
  const de: "minhas" | "escritorio" = socio && (sp.de === "escritorio" || sp.ver === "escritorio") ? "escritorio" : "minhas";
  const idPedido = conversaId ?? sp.conversa;
  const selecionado = idPedido && UUID.test(idPedido) ? idPedido : null;
  const pediuConversa = !!idPedido;
  // /suporte/<id>?novo=1 (endereço antigo) = conversa recém-criada
  const criado = !!sp.criado || (!!conversaId && !!sp.novo);
  const nova = !pediuConversa && !!(sp.nova || sp.novo);
  const origem = sp.origem ?? (sp.de && sp.de.startsWith("/app/") ? sp.de : undefined);

  const qsDe = de === "escritorio" ? "de=escritorio" : "";
  const href = (extra?: string) => {
    const q = [qsDe, extra].filter(Boolean).join("&");
    return q ? `${INBOX_BASE}?${q}` : INBOX_BASE;
  };

  // Lista (com a marca de resposta não vista; sem a coluna, segue sem ela)
  const cols = "id, subject, category, status, last_message_at, created_at, user_id";
  const lista = (c: string) => {
    let q = supabase.from("support_tickets").select(c).eq("office_id", office.id);
    if (de === "minhas") q = q.eq("user_id", user.id);
    return q.order("last_message_at", { ascending: false }).limit(100);
  };
  const l1 = await lista(`${cols}, user_unread`);
  const l2 = l1.error ? await lista(cols) : null;
  const erroLista = l2 ? l2.error : null;
  const tickets = ((l2 ? l2.data : l1.data) ?? []) as unknown as TicketRow[];
  const naoVistas = tickets.filter((t) => t.user_id === user.id && t.user_unread).length;

  const cabecalho = (
    <>
      <PageHeader overline="Central de ajuda" title="Ajuda" sub={<>Escreva para a gente. {SUPORTE_PRAZO_RESPOSTA}</>}>
        <Link href={href("nova=1")} className="btn-primary"><Plus size={15} aria-hidden />Nova conversa</Link>
      </PageHeader>
      <AjudaAbas atual="conversas" naoVistas={naoVistas} />
    </>
  );

  if (erroLista) {
    return (
      <>
        {cabecalho}
        <Empty ilustracao={<CaixaEntrada size={120} />} title="Fale com a gente por e-mail" action={<a href={`mailto:${SITE.email}`} className="btn-primary">{SITE.email}</a>}>
          As conversas com o suporte ainda não estão disponíveis nesta conta. Escreva por e-mail enquanto isso.
        </Empty>
        <Rodape />
      </>
    );
  }

  // Nomes de quem abriu (na visão do escritório)
  const nomes = new Map<string, string>();
  if (de === "escritorio" && tickets.length) {
    const ids = [...new Set(tickets.map((t) => t.user_id))];
    const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
    for (const p of (ps ?? []) as { id: string; full_name: string | null; email: string }[]) nomes.set(p.id, p.full_name || p.email);
  }

  const now = Date.now();
  const wa = suporteWhatsapp();
  const direitaAtiva = pediuConversa || nova;

  /* ---------- Painel da direita ---------- */
  let direita: ReactNode;
  const voltar = (
    <Link href={href()} className="btn-link mb-3 inline-flex items-center gap-1 lg:hidden"><ArrowLeft size={14} aria-hidden />Conversas</Link>
  );

  if (nova) {
    const defaults = {
      subject: (sp.assunto ?? "").slice(0, 140),
      body: (sp.mensagem ?? "").slice(0, 2000),
      category: sp.categoria,
      ref: sp.ref && REF_RE.test(sp.ref) ? sp.ref : undefined,
      page: origem && origem.startsWith("/app/") ? origem.slice(0, 200) : undefined,
    };
    direita = (
      <section className="card p-5" aria-labelledby="nova-titulo">
        {voltar}
        <h2 id="nova-titulo" className="text-title-3 text-ink">Nova conversa</h2>
        <p className="mb-4 mt-0.5 font-voice text-[1.0625rem] leading-6">Conte o que houve; gente de verdade responde.</p>
        <TicketForm defaults={defaults} cancelHref={href()} base={href()} />
      </section>
    );
  } else if (pediuConversa) {
    direita = selecionado ? await Conversa({ id: selecionado, voltar, criado, anexoFalhou: sp.anexo === "falhou" }) : null;
    if (!direita) {
      direita = (
        <div>
          {voltar}
          <Empty ilustracao={<CaixaEntrada size={110} />} title="Conversa não encontrada" action={<Link href={href()} className="btn-ghost">Ver as conversas</Link>}>
            Ela pode ter sido aberta por outra pessoa do escritório, ou o endereço está incompleto.
          </Empty>
        </div>
      );
    }
  } else {
    direita = (
      <div className="card grid min-h-[22rem] place-items-center px-6 py-10 text-center">
        <div>
          <div className="mx-auto mb-3 flex justify-center text-ink-2" aria-hidden><CaixaEntrada size={110} /></div>
          <p className="text-body text-muted">Escolha uma conversa à esquerda ou abra uma nova.</p>
          <Link href={href("nova=1")} className="btn-ghost mt-4"><Plus size={15} aria-hidden />Nova conversa</Link>
        </div>
      </div>
    );
  }

  return (
    <>
      {cabecalho}
      <div className="grid gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] lg:items-start">
        <section aria-labelledby="conversas-titulo" className={`card overflow-hidden ${direitaAtiva ? "max-lg:hidden" : ""}`}>
          <div className="space-y-3 border-b border-line p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 id="conversas-titulo" className="text-heading text-ink">Conversas</h2>
              <Link href={href("nova=1")} className="btn-ghost px-3 py-1.5 text-small"><Plus size={14} aria-hidden />Nova conversa</Link>
            </div>
            {socio && (
              <nav className="inline-flex gap-1 rounded-full border border-line bg-sunken/70 p-1" data-abas="pilula" aria-label="De quem são as conversas">
                {([["minhas", "Minhas", INBOX_BASE], ["escritorio", "Do escritório", `${INBOX_BASE}?de=escritorio`]] as const).map(([k, l, h]) => (
                  <Link key={k} href={h} aria-current={de === k ? "page" : undefined}
                    className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${de === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>{l}</Link>
                ))}
              </nav>
            )}
            <p className="text-small text-ink-2">Escreva para a gente. {SUPORTE_PRAZO_RESPOSTA}</p>
          </div>
          {tickets.length ? (
            <ul className="max-h-[min(70vh,44rem)] divide-y divide-line overflow-y-auto" aria-label="Lista de conversas">
              {tickets.map((t) => {
                const atual = t.id === selecionado;
                const novaResposta = t.user_id === user.id && !!t.user_unread;
                return (
                  <li key={t.id}>
                    <Link href={href(`conversa=${t.id}`)} aria-current={atual ? "page" : undefined}
                      className={`block px-4 py-3 transition-quick hover:bg-sunken/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${atual ? "bg-brand-50/50 shadow-[inset_3px_0_0_var(--color-brand)]" : ""}`}>
                      <div className="flex items-start gap-2">
                        <span className={`mt-[7px] size-2 shrink-0 rounded-full ${novaResposta ? "bg-brand" : "bg-transparent"}`} aria-hidden />
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-sm ${novaResposta || t.status === "respondido" ? "font-semibold text-ink" : "font-medium text-ink-2"}`} title={t.subject}>{t.subject}</p>
                          <p className="truncate text-small text-muted">
                            {CATEGORIA_LABEL[t.category] ?? t.category}
                            {de === "escritorio" && <> · {nomes.get(t.user_id) ?? "Equipe"}</>}
                            {" · "}<span className="font-mono tabular-nums">{relTime(t.last_message_at, now)}</span>
                          </p>
                        </div>
                        <span className={`badge shrink-0 ${STATUS_CLS[t.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[t.status] ?? t.status}</span>
                      </div>
                      {novaResposta && <span className="sr-only">Resposta nova, ainda não vista.</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-5 py-8 text-center">
              <div className="mx-auto mb-3 flex justify-center text-ink-2" aria-hidden><CaixaEntrada size={96} /></div>
              <p className="font-display text-title-3 text-ink">Nenhuma conversa ainda</p>
              <p className="mt-1 text-small text-muted">
                {de === "escritorio" ? "Ninguém do escritório escreveu para o suporte ainda." : "Escreva para a gente quando precisar."}
              </p>
              <Link href={href("nova=1")} className="btn-primary mt-4"><Plus size={15} aria-hidden />Nova conversa</Link>
            </div>
          )}
          <div className="space-y-2 border-t border-line bg-sunken/40 px-4 py-3">
            {wa && (
              <p className="flex flex-wrap items-center gap-2">
                <a href={wa.href} target="_blank" rel="noopener noreferrer" className="btn-ghost px-3 py-1.5 text-small"><MessageCircle size={14} strokeWidth={1.5} aria-hidden />Falar no WhatsApp</a>
                {wa.horario && <span className="text-small text-muted">{wa.horario}</span>}
              </p>
            )}
            <p className="text-small text-muted">Urgente? Escreva para <a href={`mailto:${SITE.email}`} className="underline underline-offset-2">{SITE.email}</a>.</p>
          </div>
        </section>
        <div className={`min-w-0 ${direitaAtiva ? "" : "max-lg:hidden"}`}>{direita}</div>
      </div>
      <Rodape />
    </>
  );
}

/** Conversa aberta no painel da direita. Devolve null se não existir ou não for visível para quem pede. */
async function Conversa({ id, voltar, criado, anexoFalhou }: { id: string; voltar: ReactNode; criado: boolean; anexoFalhou: boolean }) {
  const { supabase, office, user, role } = await requireOffice();
  // Colunas user_unread/attachments podem faltar (migração antiga): tenta com elas e cai para sem.
  const tcols = "id, subject, category, status, context, created_at, user_id";
  const t1 = await supabase.from("support_tickets").select(`${tcols}, user_unread`).eq("id", id).eq("office_id", office.id).maybeSingle();
  const t2 = t1.error ? await supabase.from("support_tickets").select(tcols).eq("id", id).eq("office_id", office.id).maybeSingle() : null;
  const ticket = ((t2 ? t2.data : t1.data) ?? null) as Ticket | null;
  if (!ticket) return null;
  const mcols = "id, author_id, from_staff, body, created_at";
  const m1 = await supabase.from("support_messages").select(`${mcols}, attachments`).eq("ticket_id", ticket.id).order("created_at", { ascending: true }).limit(500);
  const m2 = m1.error ? await supabase.from("support_messages").select(mcols).eq("ticket_id", ticket.id).order("created_at", { ascending: true }).limit(500) : null;
  const msgs = ((m2 ? m2.data : m1.data) ?? []) as Msg[];

  // Quem abriu viu a resposta: apaga a marca (só a própria pessoa; o RLS não deixa o cliente editar o chamado).
  // O layout não é refeito em navegação no cliente: <MarkTicketSeen> chama uma ação que revalida a lateral.
  const marcarVisto = ticket.user_id === user.id && !!ticket.user_unread;
  if (marcarVisto) {
    await createAdminClient().from("support_tickets").update({ user_unread: false }).eq("id", ticket.id).eq("office_id", office.id).eq("user_id", user.id);
  }

  const autores = [...new Set(msgs.filter((m) => !m.from_staff && m.author_id && m.author_id !== user.id).map((m) => m.author_id as string))];
  const nomes = new Map<string, string>();
  if (autores.length) {
    const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", autores);
    for (const p of (ps ?? []) as { id: string; full_name: string | null; email: string }[]) nomes.set(p.id, p.full_name || p.email);
  }
  const resolvido = ticket.status === "resolvido";
  const podeEncerrar = ticket.user_id === user.id || role === "owner" || role === "admin";
  const ref = ticket.context?.ref?.split(":");
  const refHref = ref && REF_HREF[ref[0]] ? REF_HREF[ref[0]](ref[1]) : null;

  return (
    <article className="space-y-4" aria-labelledby="conversa-titulo">
      {marcarVisto && <MarkTicketSeen id={ticket.id} />}
      {voltar}
      {criado && <p role="status" className="rounded-lg border border-brand/30 bg-brand-50 p-3 text-sm text-brand-700">Mensagem enviada. {SUPORTE_PRAZO_RESPOSTA} Avisamos no sino e no celular quando houver resposta.</p>}
      {anexoFalhou && <p role="alert" className="rounded-lg border border-warn/40 bg-warn-50 p-3 text-sm text-ink">Os arquivos não foram anexados. Envie de novo pela resposta abaixo.</p>}
      <header className="card flex flex-wrap items-end gap-3 p-5">
        <div className="min-w-0">
          <p className="eyebrow">{CATEGORIA_LABEL[ticket.category] ?? ticket.category}</p>
          <h2 id="conversa-titulo" className="mt-1.5 break-words text-title-2 text-ink">{ticket.subject}</h2>
          <p className="mt-1.5 text-small text-muted">Aberta em <span className="font-mono tabular-nums">{fmt(ticket.created_at)}</span>
            {refHref && <> · sobre <Link href={refHref} className="underline underline-offset-2">{REF_LABEL[ref![0]]}</Link></>}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className={`badge ${STATUS_CLS[ticket.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[ticket.status] ?? ticket.status}</span>
          {podeEncerrar && <ResolveButton id={ticket.id} resolvido={resolvido} />}
        </div>
      </header>

      <ol className="space-y-3" aria-label="Mensagens">
        {msgs.map((m) => {
          const mine = !m.from_staff && m.author_id === user.id;
          const quem = m.from_staff ? "Suporte Advogando" : mine ? "Você" : (m.author_id && nomes.get(m.author_id)) || "Equipe do escritório";
          return (
            <li key={m.id} className={`card max-w-3xl px-5 py-4 ${m.from_staff ? "rounded-tl-md border-brand/30 bg-brand-50/40" : mine ? "ml-auto rounded-tr-md" : "rounded-tl-md"}`}>
              <p className="flex items-center gap-2 text-small text-muted">
                <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border font-display text-[0.8125rem] font-semibold ${m.from_staff ? "border-brand/30 bg-sheet text-brand-700" : "border-line bg-sunken text-ink-2"}`}>{quem.slice(0, 1).toUpperCase()}</span>
                <strong className="text-ink">{quem}</strong> · <time dateTime={m.created_at} className="font-mono tabular-nums">{fmt(m.created_at)}</time>
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink">{m.body}</p>
              <AnexosList ticketId={ticket.id} anexos={anexosDe(m.attachments)} />
            </li>
          );
        })}
      </ol>
      {ticket.status === "aberto" && msgs.length > 0 && !msgs[msgs.length - 1].from_staff && (
        <p className="text-sm text-muted">Recebemos sua mensagem. {SUPORTE_PRAZO_RESPOSTA}</p>
      )}
      <ReplyForm id={ticket.id} resolvido={resolvido} />
    </article>
  );
}
