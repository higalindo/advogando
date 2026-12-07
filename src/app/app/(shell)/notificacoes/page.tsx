import Link from "@/components/link";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { PageHeader, Empty, SectionHeader, relTime } from "@/components/app/bits";
import { Sino, Celular } from "@/components/illustrations";
import { ActionButton } from "@/components/app/action";
import { markAllNotificationsRead, clearReadNotifications } from "@/app/app/_actions/shell";
import { agendaPrefs, avisaSuporte, ehHoraResumoPadrao, horaDoEscritorio, HORA_RESUMO_PADRAO } from "@/lib/lembretes";
import { CheckCheck } from "lucide-react";
import { InstalarPainel } from "@/components/app/instalar-painel";
import { InstalarApp } from "@/components/app/instalar-app";
import { NotifOpen, PrefsForm, EnablePush, TestPushButton, RemoveDevice, type ExtraPrefs } from "./client";
import { prefResumoEmail, resumoEmailAtivo, resumoEmailEfetivo } from "@/lib/resumo-email";
import { ResumoEmailPref } from "./resumo-email";

export const metadata: Metadata = { title: "Avisos" };

type Notif = { id: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; kind?: string | null };
type Device = { id: string; created_at: string; endpoint?: string | null; device_label?: string | null; last_seen_at?: string | null };

const CATEGORIA: Record<string, { label: string; cls: string }> = {
  prazo: { label: "Prazo", cls: "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical" },
  publicacao: { label: "Publicação", cls: "border-tag-sky-line bg-tag-sky text-tag-sky-ink" },
  tarefa: { label: "Tarefa", cls: "border-tag-violet-line bg-tag-violet text-tag-violet-ink" },
  suporte: { label: "Suporte", cls: "border-tag-teal-line bg-tag-teal text-tag-teal-ink" },
  resumo: { label: "Resumo", cls: "border-tag-amber-line bg-tag-amber text-tag-amber-ink" },
  agenda: { label: "Agenda", cls: "border-tag-indigo-line bg-tag-indigo text-tag-indigo-ink" },
  escritorio: { label: "Escritório", cls: "border-tag-stone-line bg-tag-stone text-tag-stone-ink" },
};

/** Categoria pelo campo kind; sem ele, deduz pelo link. */
function categoria(n: Notif): string {
  if (n.kind && CATEGORIA[n.kind]) return n.kind;
  const l = n.link ?? "";
  if (l.startsWith("/app/ajuda")) return "suporte";
  if (l.startsWith("/app/publicacoes")) return /prazo/i.test(n.title) ? "prazo" : "publicacao";
  // O link identifica o compromisso da agenda antes do título (um evento pode ter "prazo" no nome).
  if (l.startsWith("/app/agenda") && l.includes("abrir=evento")) return "agenda";
  if (/prazo|vence|venceu|meta interna/i.test(n.title)) return "prazo";
  if (l.startsWith("/app/agenda")) return /abrir=evento|compromisso/i.test(l + n.title) ? "agenda" : "prazo";
  if (l.startsWith("/app/board")) return /tab=prazos|card=d\./.test(l) ? "prazo" : "tarefa";
  if (l.startsWith("/app/financeiro")) return "escritorio";
  if (l.startsWith("/app/hoje")) return "resumo";
  return "escritorio";
}

export default async function Notificacoes({ searchParams }: { searchParams: Promise<{ aba?: string; tab?: string; f?: string }> }) {
  const sp = await searchParams;
  const aba = (sp.aba ?? sp.tab) === "preferencias" ? "preferencias" : "avisos";
  const ctx = await requireOffice();
  const { supabase, user, profile } = ctx;

  const abas = (
    <nav className="mb-6 inline-flex gap-1 rounded-full border border-line bg-sunken/70 p-1" data-abas="pilula" aria-label="Áreas dos avisos">
      {([["avisos", "Avisos"], ["preferencias", "Preferências"]] as const).map(([k, l]) => (
        <Link key={k} href={k === "avisos" ? "/app/notificacoes" : "/app/notificacoes?aba=preferencias"} aria-current={aba === k ? "page" : undefined}
          className={`whitespace-nowrap rounded-full px-4 py-2 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${aba === k ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
          {l}
        </Link>
      ))}
    </nav>
  );

  if (aba === "preferencias") {
    const p = (profile ?? {}) as Record<string, unknown>;
    const completo = "digest_enabled" in p && "notify_publications" in p;
    const initial = {
      reminders_enabled: p.reminders_enabled !== false,
      digest_enabled: p.digest_enabled !== false,
      digest_hour: typeof p.digest_hour === "number" && p.digest_hour >= 5 && p.digest_hour <= 11 && !(ehHoraResumoPadrao(p.digest_hour) && (p.prefs as Record<string, unknown> | null)?.resumo_hora_propria !== true) ? p.digest_hour : HORA_RESUMO_PADRAO,
      notify_publications: p.notify_publications !== false,
      notify_tasks: p.notify_tasks !== false,
    };
    // Compromissos e hora do resumo do escritório (profiles.prefs e offices.settings.avisos.resumo_hora)
    const temPrefsJson = "prefs" in p;
    const ag = agendaPrefs(p.prefs);
    const horaEscritorio = horaDoEscritorio(ctx.office.settings);
    const propria = (p.prefs && typeof p.prefs === "object" ? (p.prefs as Record<string, unknown>).resumo_hora_propria : undefined);
    // Segue o escritório? mesma regra do cron (horaDoResumo): sem a marca, quem está no padrão segue o escritório.
    const segueEscritorio = horaEscritorio !== null && (propria === false || (propria === undefined && ehHoraResumoPadrao(initial.digest_hour)));
    const extra: ExtraPrefs = { ...ag, segue_escritorio: segueEscritorio, notify_support: avisaSuporte(p.prefs) };
    const d1 = await supabase.from("push_subscriptions").select("id, created_at, endpoint, device_label, last_seen_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
    const d2 = d1.error ? await supabase.from("push_subscriptions").select("id, created_at, endpoint").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20) : null;
    const devices = ((d2 ? d2.data : d1.data) ?? []) as Device[];
    // Resumo da manhã por e-mail: sem escolha gravada, ligado para quem não tem push ativo (mesma regra do cron).
    const temPush = devices.length > 0 && !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && !!process.env.VAPID_PRIVATE_KEY;
    const prefEmail = prefResumoEmail(p.prefs);

    return (
      <>
        <PageHeader title="Avisos" sub="Escolha o que chega no celular e no computador. O sino mostra tudo." />
        {abas}
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <PrefsForm initial={initial} completo={completo} extraInicial={extra} extraDisponivel={temPrefsJson} horaEscritorio={horaEscritorio} />
          <section className="card space-y-4 p-5" aria-labelledby="aparelhos-titulo">
            <div>
              <h2 id="aparelhos-titulo" className="text-heading text-ink">Onde chegam</h2>
              <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">O aviso chega mesmo com o app fechado.</p>
              <p className="hint">No celular ou no computador.</p>
            </div>
            <EnablePush vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""} />
            <InstalarApp className="btn-ghost" semDicaIOS />
            {devices.length > 0 ? (
              <>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {devices.map((d, i) => {
                    const label = d.device_label || `Aparelho ${devices.length - i}`;
                    return (
                      <li key={d.id} className="flex min-h-11 items-center gap-3 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink" title={label}>{label}</p>
                          <p className="text-small text-muted">Ativado <span className="font-mono tabular-nums">{relTime(d.created_at)}</span>{d.last_seen_at && d.last_seen_at !== d.created_at ? <> · renovado <span className="font-mono tabular-nums">{relTime(d.last_seen_at)}</span></> : ""}</p>
                        </div>
                        <RemoveDevice id={d.id} label={label} endpoint={d.endpoint ?? null} />
                      </li>
                    );
                  })}
                </ul>
                <TestPushButton />
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-line-strong/30 bg-sunken/40 px-4 py-5 text-center text-sm text-muted">
                <div className="mx-auto mb-2 flex justify-center text-ink-2" aria-hidden><Celular size={72} /></div>
                Nenhum aparelho recebe avisos ainda: por enquanto, tudo aparece só no sino. Ligue acima neste aparelho.
              </div>
            )}
            <ResumoEmailPref inicial={resumoEmailEfetivo(prefEmail, temPush)} escolhido={prefEmail !== null}
              email={typeof p.email === "string" ? p.email : null} disponivel={temPrefsJson}
              ativo={resumoEmailAtivo({ EMAIL_RESUMO_ATIVO: process.env.EMAIL_RESUMO_ATIVO, RESEND_API_KEY: process.env.RESEND_API_KEY })} />
          </section>
        </div>
      </>
    );
  }

  const soNaoLidos = sp.f === "nao_lidos";
  const cols = "id, title, body, link, read_at, created_at";
  const build = (c: string) => {
    let q = supabase.from("notifications").select(c).eq("user_id", user.id);
    if (soNaoLidos) q = q.is("read_at", null);
    return q.order("created_at", { ascending: false }).limit(100);
  };
  const n1 = await build(`${cols}, kind`);
  const n2 = n1.error ? await build(cols) : null;
  const notifs = ((n2 ? n2.data : n1.data) ?? []) as unknown as Notif[];
  const { count: naoLidosN } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null);
  const naoLidos = naoLidosN ?? 0;
  const temLidos = notifs.some((n) => n.read_at);
  const now = Date.now();
  const novas = notifs.filter((n) => !n.read_at);
  const lidas = notifs.filter((n) => n.read_at);
  const atencao = naoLidos === 0 ? "Tudo lido. Bom sinal."
    : naoLidos === 1 ? "Um aviso espera por você." : `${naoLidos} avisos esperam por você.`;

  const linha = (n: Notif) => {
    const cat = CATEGORIA[categoria(n)];
    const unread = !n.read_at;
    const content = (
      <div className="flex items-start gap-3">
        <span className={`mt-[7px] size-2 shrink-0 rounded-full ${unread ? "bg-brand ring-4 ring-brand/15" : "bg-transparent"}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`badge ${cat.cls}`}>{cat.label}</span>
            <span className={`text-[0.9375rem] ${unread ? "font-semibold text-ink" : "text-ink-2"}`}>{n.title}</span>
            {unread && <span className="sr-only">(não lido)</span>}
          </div>
          {n.body && <p className="mt-1 text-sm text-ink-2">{n.body}</p>}
        </div>
        <time dateTime={n.created_at} className="shrink-0 text-right font-mono text-[0.75rem] leading-5 tabular-nums text-muted" title={relTime(n.created_at, now)}>
          {horaAbsoluta(n.created_at)}
        </time>
      </div>
    );
    return (
      <li key={n.id}>
        {n.link && n.link.startsWith("/")
          ? <NotifOpen id={n.id} href={n.link} unread={unread} className={`block px-5 py-4 transition-quick hover:bg-sunken/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${unread ? "bg-brand-50/30" : ""}`}>{content}</NotifOpen>
          : <div className={`px-5 py-4 ${unread ? "bg-brand-50/30" : ""}`}>{content}</div>}
      </li>
    );
  };

  return (
    <>
      <PageHeader title="Avisos" sub="Prazos, publicações, tarefas, agenda e respostas do suporte.">
        {naoLidos > 0 && <ActionButton action={markAllNotificationsRead} className="btn-ghost"><CheckCheck size={15} aria-hidden />Marcar todos como lidos</ActionButton>}
        {temLidos && <ActionButton action={clearReadNotifications} className="btn-ghost" confirm="Apagar todos os avisos já lidos? Não dá para desfazer.">Limpar lidos</ActionButton>}
      </PageHeader>
      {abas}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="font-voice text-[1.1875rem] leading-7" role="status">{atencao}</p>
        <nav className="inline-flex gap-1 rounded-full border border-line bg-sunken/70 p-1" data-abas="pilula" aria-label="Filtro">
          {([["todos", "Todos", "/app/notificacoes", null], ["nao_lidos", "Não lidos", "/app/notificacoes?f=nao_lidos", naoLidos]] as const).map(([k, l, h, c]) => {
            const on = (k === "nao_lidos") === soNaoLidos;
            return (
              <Link key={k} href={h} aria-current={on ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${on ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
                {l}{c !== null && <span className="font-mono text-[0.75rem] tabular-nums text-muted">· {c}</span>}
              </Link>
            );
          })}
        </nav>
      </div>
      {notifs.length ? (
        <div className="space-y-6">
          {novas.length > 0 && (
            <section aria-labelledby="grupo-novas">
              <SectionHeader id="grupo-novas" title="Novas" count={novas.length} />
              <ul className="app-escada card divide-y divide-line overflow-hidden">{novas.map(linha)}</ul>
            </section>
          )}
          {lidas.length > 0 && (
            <section aria-labelledby="grupo-lidas">
              <SectionHeader id="grupo-lidas" title="Já lidas" count={lidas.length} />
              <ul className="app-escada card divide-y divide-line overflow-hidden">{lidas.map(linha)}</ul>
            </section>
          )}
        </div>
      ) : (
        <Empty ilustracao={<Sino size={120} />} title={soNaoLidos ? "Nenhum aviso por ler" : "Nenhum aviso ainda"}>
          {soNaoLidos ? "Tudo em dia. Os avisos já lidos continuam em Todos." : "Lembretes de prazo, publicações novas, compromissos e respostas do suporte aparecem aqui."}
        </Empty>
      )}
      {notifs.length === 100 && <p className="hint mt-3">Mostrando os 100 avisos mais recentes.</p>}

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-5" aria-labelledby="neste-aparelho">
          <div>
            <h2 id="neste-aparelho" className="text-heading text-ink">Avisos neste aparelho</h2>
            <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">O aviso chega mesmo com o app fechado.</p>
          </div>
          <p className="text-sm text-ink-2">Publicação nova, prazo pedindo atenção e compromisso chegando aparecem na tela deste celular ou computador.</p>
          <EnablePush vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""} />
          <p className="hint">O aviso mostra o processo e um resumo. Para esconder o conteúdo com o celular bloqueado, ajuste as notificações da tela de bloqueio nas configurações do aparelho.</p>
          <p className="text-small"><Link href="/app/notificacoes?aba=preferencias" className="btn-link text-small">Escolher o que avisar</Link></p>
        </section>
        <section className="card p-5" aria-labelledby="receba-celular">
          <h2 id="receba-celular" className="text-heading text-ink">Receba no celular</h2>
          <p className="mb-4 mt-0.5 font-voice text-[1.0625rem] leading-6">Abra no telefone e ligue os avisos.</p>
          <div className="mb-4 empty:hidden"><InstalarApp /></div>
          <InstalarPainel />
        </section>
      </div>
    </>
  );
}

/** "04/12, 21h08" (Brasília); com o ano quando não é o ano corrente. */
function horaAbsoluta(ts: string) {
  const d = new Date(ts);
  const parte = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", ...o }).format(d);
  const ano = parte({ year: "numeric" });
  const anoAtual = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date());
  const [h, m] = parte({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).split(":");
  return `${parte({ day: "2-digit", month: "2-digit" })}${ano !== anoAtual ? `/${ano}` : ""}, ${h}h${m}`;
}
