import Link from "@/components/link";
import type { Metadata } from "next";
import { SITE, legalIdentity } from "@/lib/site";
import { requireOffice } from "@/lib/auth";
import { HELP_ARTICLES, HELP_CATEGORIES } from "@/lib/help-articles";
import { PageHeader, SectionHeader, relTime } from "@/components/app/bits";
import { KbSearch, OpenFromHash } from "./kb-search";
import { getNovidades } from "./novidades";
import { STATUS_LABEL, STATUS_CLS } from "./suporte/status";
import { SUPORTE_PRAZO_RESPOSTA, suporteWhatsapp } from "@/lib/suporte";
import { InstalarCelular } from "./instalar-dialog";
import { Assistente } from "./assistente";
import { AjudaAbas } from "./abas";
import { SupportInbox, type InboxParams } from "./suporte/inbox";
import { ChevronDown, MessageCircle } from "lucide-react";

export const metadata: Metadata = { title: "Ajuda" };

const KBD = "mono rounded-sm border border-line-strong/40 border-b-2 bg-sheet px-1.5 py-px text-caption text-ink shadow-sheet";

type TicketRow = { id: string; subject: string; status: string; last_message_at: string; user_unread?: boolean };

/**
 * /app/ajuda: central de ajuda (artigos, assistente, novidades) com a aba das conversas com o suporte.
 * Com ?nova=1, ?conversa=<id> ou ?de=escritorio|minhas, mostra direto a caixa de conversas (mesmos endereços da Ajuda do concorrente).
 */
export default async function Ajuda({ searchParams }: { searchParams: Promise<InboxParams> }) {
  const sp = await searchParams;
  if (sp.nova || sp.novo || sp.conversa || sp.de === "escritorio" || sp.de === "minhas" || sp.ver === "escritorio") {
    return <SupportInbox sp={sp} />;
  }
  const { supabase, office, user } = await requireOffice();
  const tq = (c: string) => supabase.from("support_tickets").select(c)
    .eq("office_id", office.id).eq("user_id", user.id).order("last_message_at", { ascending: false }).limit(3);
  const t1 = await tq("id, subject, status, last_message_at, user_unread");
  const t = t1.error ? await tq("id, subject, status, last_message_at") : t1;
  const suporteOk = !t.error;
  const tickets = (t.data ?? []) as unknown as TicketRow[];
  // Contagem da aba "Conversas": todas as respostas não vistas (não só as 3 conversas listadas aqui).
  const nv = t1.error ? null : await supabase.from("support_tickets").select("id", { count: "exact", head: true })
    .eq("office_id", office.id).eq("user_id", user.id).eq("user_unread", true);
  const naoVistas = nv && !nv.error ? nv.count ?? 0 : tickets.filter((x) => x.user_unread).length;
  const novidades = getNovidades(4);
  const now = Date.now();
  const wa = suporteWhatsapp();

  return (
    <>
      <OpenFromHash />
      <PageHeader overline="Central de ajuda" title={<>Ajuda, <span className="font-voice font-normal">sem juridiquês</span>.</>} sub="Como o Advogando funciona, com a lei citada quando importa.">
        <Link href="/app/ajuda/suporte?nova=1" className="btn-primary">Nova conversa</Link>
      </PageHeader>
      <AjudaAbas atual="central" naoVistas={naoVistas} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <KbSearch />
          <Assistente />
          {HELP_CATEGORIES.map((cat, ci) => {
            const arts = HELP_ARTICLES.filter((a) => a.category === cat);
            if (!arts.length) return null;
            // id sem espaço nem acento (o nome da categoria tem espaços e quebraria o aria-labelledby)
            return (
              <section key={cat} aria-labelledby={`cat-${ci}`}>
                <SectionHeader id={`cat-${ci}`} title={cat} count={arts.length} />
                <div className="card divide-y divide-line overflow-hidden">
                  {arts.map((a) => (
                    <details key={a.id} id={a.id} className="group scroll-mt-24 px-5 py-4 open:bg-sheet">
                      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-sm text-[0.9375rem] font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
                        <span className="min-w-0 flex-1">{a.title}<span className="mt-0.5 block text-small font-normal text-muted">{a.summary}</span></span>
                        <ChevronDown size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted transition-settle group-open:rotate-180" aria-hidden />
                      </summary>
                      <div className="text-document mt-4 space-y-3 text-ink-2 [overflow-wrap:anywhere]">
                        {a.body.map((p, i) => <p key={i}>{p}</p>)}
                      </div>
                      {a.refs?.length ? <p className="mt-4 border-l-2 border-brand/40 pl-3 font-voice text-[0.9375rem] leading-6">Fundamento: {a.refs.join("; ")}.</p> : null}
                      <p className="mt-3 text-small">
                        <a href={`#${a.id}`} className="btn-link text-small">Link deste artigo</a>
                        <span className="text-muted"> · </span>
                        <Link href={`/app/ajuda/suporte?nova=1&assunto=${encodeURIComponent(`Dúvida: ${a.title}`)}`} className="btn-link text-small">Ainda com dúvida?</Link>
                      </p>
                    </details>
                  ))}
                </div>
              </section>
            );
          })}

          <section id="novidades" className="scroll-mt-24" aria-labelledby="novidades-titulo">
            <SectionHeader id="novidades-titulo" title="Novidades" count={novidades.length} voice="O que mudou por aqui, em poucas linhas." />
            {novidades.length ? (
              <ol className="relative space-y-3 border-l border-line pl-5 ml-1.5">
                {novidades.map((n) => (
                  <li key={n.slug} className="card relative p-5">
                    <span aria-hidden className="absolute -left-[27px] top-6 size-2.5 rounded-full border-2 border-canvas bg-brand" />
                    <p className="text-small text-muted">
                      <time dateTime={n.date} className="text-data">{n.date.split("-").reverse().join("/")}</time>
                      {n.tags.length > 0 && <> · {n.tags.map((tg) => <span key={tg} className="badge ml-1 border-tag-stone-line bg-tag-stone text-tag-stone-ink">{tg}</span>)}</>}
                    </p>
                    <h3 className="mt-1.5 text-title-3 text-ink">{n.title}</h3>
                    <div className="prose-adv mt-1 text-sm [overflow-wrap:anywhere] [&_p]:my-2 [&_p]:leading-6 [&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap [&_img]:max-w-full" dangerouslySetInnerHTML={{ __html: n.html }} />
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm text-muted">Sem novidades por enquanto.</p>}
          </section>
        </div>

        <aside className="min-w-0 space-y-4">
          <section id="suporte" className="card scroll-mt-24 p-5" aria-labelledby="suporte-titulo">
            <h2 id="suporte-titulo" className="text-heading text-ink">Falar com o suporte</h2>
            <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Gente de verdade responde.</p>
            <p className="mt-2 text-sm text-ink-2">Escreva para a gente e acompanhe a resposta na aba Conversas. {SUPORTE_PRAZO_RESPOSTA}</p>
            {suporteOk && tickets.length > 0 && (
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                {tickets.map((tk) => (
                  <li key={tk.id}>
                    <Link href={`/app/ajuda/suporte?conversa=${tk.id}`} className="flex min-h-11 items-center gap-2 px-3 py-2 transition-quick hover:bg-sunken/60">
                      <span className="min-w-0 flex-1 truncate text-sm text-ink" title={tk.subject}>{tk.subject}</span>
                      <span aria-hidden className="font-mono text-[0.75rem] tabular-nums text-muted">{relTime(tk.last_message_at, now)}</span>
                      <span className={`badge ${STATUS_CLS[tk.status] ?? STATUS_CLS.aberto}`}>{STATUS_LABEL[tk.status] ?? tk.status}</span>
                      <span className="sr-only">, atualizado {relTime(tk.last_message_at, now)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {suporteOk ? (
                <>
                  <Link href="/app/ajuda/suporte?nova=1" className="btn-primary">Nova conversa</Link>
                  <Link href="/app/ajuda/suporte" className="btn-ghost">Minhas conversas</Link>
                </>
              ) : (
                <a href={`mailto:${SITE.email}`} className="btn-primary max-w-full break-all">{SITE.email}</a>
              )}
            </div>
            {wa && (
              <div className="mt-3 rounded-lg border border-line bg-sunken/40 p-3">
                <a href={wa.href} target="_blank" rel="noopener noreferrer" className="btn-ghost"><MessageCircle size={16} strokeWidth={1.5} aria-hidden />Falar no WhatsApp</a>
                {wa.horario && <p className="hint mt-1">Atendimento: {wa.horario}</p>}
              </div>
            )}
            <p className="hint mt-2">Urgente e fora do horário? Escreva para <a href={`mailto:${SITE.email}`} className="underline">{SITE.email}</a>.</p>
          </section>

          {/* id diferente do artigo "celular" (o link /app/ajuda#celular abre o artigo) */}
          <section id="instalar" className="card scroll-mt-24 p-5" aria-labelledby="celular-titulo">
            <h2 id="celular-titulo" className="text-heading text-ink">Instalar no celular</h2>
            <p className="mt-1 text-sm text-ink-2">Funciona como app, com ícone e avisos de prazo. Leia o código com a câmera e siga os passos.</p>
            <div className="flex flex-wrap items-center gap-2">
              <InstalarCelular />
              <Link href="/app/notificacoes?aba=preferencias" className="btn-ghost mt-3">Ativar avisos</Link>
            </div>
          </section>

          <section id="atalhos" className="card scroll-mt-24 p-5 text-sm" aria-labelledby="atalhos-titulo">
            <h2 id="atalhos-titulo" className="text-heading text-ink">Atalhos</h2>
            <ul className="mt-3 space-y-2.5 text-ink-2">
              <li><kbd className={KBD}>Ctrl K</kbd> busca processos, clientes e textos, cria itens e abre artigos.</li>
              <li><kbd className={KBD}>N</kbd> abre o menu + Novo.</li>
              <li><kbd className={KBD}>G</kbd> e depois uma letra leva a uma tela: <kbd className={KBD}>H</kbd> Hoje, <kbd className={KBD}>I</kbd> Publicações, <kbd className={KBD}>A</kbd> Agenda, <kbd className={KBD}>B</kbd> Board, <kbd className={KBD}>P</kbd> Processos, <kbd className={KBD}>C</kbd> Clientes, <kbd className={KBD}>F</kbd> Financeiro, <kbd className={KBD}>E</kbd> Escritório, <kbd className={KBD}>N</kbd> Avisos, <kbd className={KBD}>S</kbd> Suporte. <kbd className={KBD}>R</kbd> também abre Processos.</li>
              <li>Na busca, <kbd className={KBD}>Shift Enter</kbd> abre a publicação na visão rápida.</li>
              <li>Na visão rápida: <kbd className={KBD}>C</kbd> confirma o prazo, <kbd className={KBD}>L</kbd> marca a publicação como lida sem providência, <kbd className={KBD}>T</kbd> cria tarefa.</li>
              <li><kbd className={KBD}>?</kbd> mostra a lista em qualquer tela, com os atalhos da tela em que você está.</li>
            </ul>
            <p className="hint">Não funcionam enquanto você digita num campo. Os de uma letra podem ser desligados em Escritório › Preferências.</p>
          </section>

          <footer className="space-y-1 px-1 text-caption text-muted">
            <p>
              <a href="/termos" target="_blank" rel="noopener" className="underline underline-offset-2">Termos de uso</a>
              {" · "}
              <a href="/privacidade" target="_blank" rel="noopener" className="underline underline-offset-2">Política de privacidade</a>
            </p>
            <p>
              Encarregado de dados (DPO){SITE.legal.dpoNome ? `: ${SITE.legal.dpoNome}` : ""}
              {" · "}
              <a href={`mailto:${SITE.legal.dpoEmail}`} className="underline underline-offset-2">{SITE.legal.dpoEmail}</a>
            </p>
            <p>{legalIdentity()}</p>
          </footer>
        </aside>
      </div>
    </>
  );
}
