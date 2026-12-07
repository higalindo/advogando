import Link from "@/components/link";
import { Check, Circle, Hourglass, BookOpen } from "lucide-react";
import { HELP_ARTICLES, HELP_CATEGORIES } from "@/lib/help-articles";
import { passosJuridicos, motivoAguardando } from "../../hoje/passos";
import { PassosVisiveis, PassosAcoes, InstalarBotao, Explicacoes } from "../passos-client";
import type { EscCtx } from "./types";

/** Como o Advogando trabalha, em perguntas curtas (texto nosso). */
const EXPLICACOES: { q: string; a: string }[] = [
  { q: "De onde vêm as publicações?", a: "Do DJEN, o diário eletrônico nacional. Conferimos pelas OABs do escritório diariamente; se precisar, peça uma busca manual em Captura." },
  { q: "Como o prazo é contado?", a: "Pelo tipo de ato e pelo rito, em dias úteis ou corridos, pulando feriados nacionais, estaduais e do tribunal. Cada dia contado aparece na tela, com o fundamento." },
  { q: "Por que o prazo precisa ser confirmado?", a: "A contagem é uma sugestão. Ele só passa a valer depois que alguém do escritório confere a data e confirma; até lá, fica marcado como sugerido." },
  { q: "O que é o Board?", a: "O quadro do trabalho do dia: prazos e tarefas em colunas, do que chegou até o protocolo. As colunas podem ser ajustadas em Preferências." },
  { q: "Quem vê o quê no escritório?", a: "Cada pessoa tem uma função (Sócio(a), Advogado(a), Estagiário(a), Secretaria, Financeiro ou uma criada por vocês) e a função define os acessos. Dá para ajustar a pessoa sem mudar a função." },
  { q: "Como chegam os avisos?", a: "No sino do app, por e-mail e, com o app instalado no celular, como notificação. Cada pessoa escolhe os seus em Avisos." },
  { q: "E os andamentos dos processos?", a: "Lemos a consulta pública dos tribunais quando ela existe. Alguns tribunais não têm consulta que dê para ler; aí o andamento chega só pelas publicações." },
  { q: "O que a IA faz?", a: "Resume publicações, sugere o tipo de prazo e ajuda a ler documentos. Ela nunca confirma prazo sozinha e pode ser desligada para o escritório." },
  { q: "Dá para trazer dados de outro sistema?", a: "Sim: planilhas de clientes e processos, o backup do Astrea ou uma lista de números de processo. Você confere a prévia antes de gravar e pode desfazer por 7 dias." },
  { q: "Os dados ficam protegidos?", a: "Cada escritório só enxerga os próprios dados, com acesso por função e registro de quem fez o quê na trilha de auditoria." },
  { q: "E se eu quiser levar tudo embora?", a: "Os dados são do escritório. Em Exportar você baixa planilhas, um arquivo completo e, para sócios, os documentos guardados." },
];

const TELAS_COM_DICA = ["hoje", "publicacoes", "agenda", "board", "processos", "clientes", "financeiro", "escritorio", "notificacoes"];

/**
 * Escritório › Primeiros passos: a lista de 6 passos (mesma da lateral e do Hoje), mostrar/esconder,
 * visita guiada, atalhos, dicas por tela, tópicos de ajuda e "Rever as boas-vindas".
 */
export async function PassosTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, user, profile } = ctx;
  const ob = (office.onboarding ?? {}) as { steps?: Record<string, boolean>; passos_ocultos?: unknown };
  const steps = ob.steps ?? {};
  const contar = async (p: PromiseLike<{ count: number | null; error: unknown }>) => { const r = await p; return r.error ? 0 : r.count ?? 0; };
  const [oabs, push, procs, confirmados, ligados, membros, convites, sugeridos] = await Promise.all([
    contar(supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", office.id)),
    contar(supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id)),
    contar(supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id)),
    contar(supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).in("status", ["confirmado", "cumprido"])),
    contar(supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", office.id).not("client_id", "is", null)),
    contar(supabase.from("office_members").select("user_id", { count: "exact", head: true }).eq("office_id", office.id)),
    contar(supabase.from("office_invites").select("id", { count: "exact", head: true }).eq("office_id", office.id).is("accepted_at", null)),
    contar(supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "sugerido")),
  ]);
  const passos = passosJuridicos({
    steps, temOab: oabs > 0, temCelular: push > 0, temProcesso: procs > 0, temPrazoConfirmado: confirmados > 0, temClienteLigado: ligados > 0,
    temEquipe: membros > 1 || convites > 0, temSugerido: sugeridos > 0,
  });
  const feitos = passos.filter((p) => p.estado === "feito").length;

  const prefs = ((profile as { prefs?: { passos_ocultos?: boolean; tips?: Record<string, boolean> } } | null)?.prefs) ?? {};
  const ocultou = Array.isArray(ob.passos_ocultos) && (ob.passos_ocultos as unknown[]).includes(user.id);
  const ocultos = prefs.passos_ocultos === true || ocultou;
  const vistas = Object.entries(prefs.tips ?? {}).filter(([k, v]) => v && TELAS_COM_DICA.includes(k)).length;
  const dicasLigadas = vistas < TELAS_COM_DICA.length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <section aria-labelledby="h-passos" className="card p-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="h-passos" className="text-heading text-ink">Primeiros passos</h2>
              <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Um de cada vez, no seu ritmo.</p>
            </div>
            <span className="text-small text-muted"><span className="font-mono tabular-nums text-ink">{feitos}/{passos.length}</span> feitos</span>
          </div>
          <div className="mt-3 h-1.5 rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos} aria-label="Primeiros passos feitos">
            <div className="h-1.5 rounded-full bg-brand transition-settle" style={{ width: `${(feitos / passos.length) * 100}%` }} />
          </div>
          <p className="mt-2 text-small text-muted">Os passos se completam sozinhos conforme você usa o app.</p>
          <ol className="mt-3 divide-y divide-line text-sm">
            {passos.map((p) => (
              <li key={p.key} className="flex items-start gap-3 py-3">
                {p.estado === "feito" ? <span aria-hidden className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-brand text-on-brand"><Check size={13} strokeWidth={2.5} /></span>
                  : p.estado === "aguardando" ? <Hourglass size={18} strokeWidth={1.5} className="mt-px shrink-0 text-muted" aria-hidden />
                  : <Circle size={18} strokeWidth={1.5} className="mt-px shrink-0 text-line-strong/60" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className={p.estado === "feito" ? "text-muted line-through" : "font-semibold text-ink"}>
                    <span className="sr-only">{p.estado === "feito" ? "Feito: " : p.estado === "aguardando" ? "Aguardando: " : "A fazer: "}</span>{p.label}
                  </p>
                  <p className="text-small text-muted">{p.estado === "aguardando" ? motivoAguardando(p.key) : p.detalhe}</p>
                </div>
                {p.estado === "a_fazer" && (
                  <div className="flex max-w-full shrink-0 flex-wrap justify-end gap-2">
                    {p.acao === "instalar" ? <InstalarBotao label={p.cta} />
                      : <Link href={p.key === "equipe" ? "/app/escritorio?convidar=1" : p.href} className="btn-ghost px-3 py-1 text-small">{p.cta}</Link>}
                    {p.extra && <Link href={p.extra.href} className="btn-link px-1 py-1 text-small">{p.extra.label}</Link>}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-3 border-t border-line pt-3"><PassosVisiveis ocultos={ocultos} /></div>
        </section>

        <section aria-labelledby="h-explica" className="card p-5">
          <h2 id="h-explica" className="text-heading text-ink">Como o Advogando trabalha</h2>
          <p className="mt-0.5 text-small text-muted">Respostas curtas para as dúvidas mais comuns.</p>
          <div className="mt-3"><Explicacoes itens={EXPLICACOES} /></div>
        </section>

        <section aria-labelledby="h-ajuda-rapida" className="card p-5">
          <h2 id="h-ajuda-rapida" className="text-heading text-ink">Ajuda para começar</h2>
          <div className="mt-3"><PassosAcoes dicasLigadas={dicasLigadas} /></div>
        </section>
      </div>

      <section aria-labelledby="h-topicos" className="card h-fit p-5 text-sm">
        <h2 id="h-topicos" className="flex items-center gap-2 text-heading text-ink"><BookOpen size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Como funciona</h2>
        <div className="mt-2 space-y-3">
          {HELP_CATEGORIES.map((cat) => {
            const arts = HELP_ARTICLES.filter((a) => a.category === cat);
            if (!arts.length) return null;
            return (
              <div key={cat}>
                <h3 className="eyebrow mb-1.5">{cat}</h3>
                <ul className="space-y-1">
                  {arts.map((a) => <li key={a.id}><Link href={`/app/ajuda#${a.id}`} className="btn-link text-left">{a.title}</Link></li>)}
                </ul>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-small text-muted">Não achou? <Link href="/app/ajuda/suporte" className="btn-link">Fale com o suporte</Link>.</p>
      </section>
    </div>
  );
}
