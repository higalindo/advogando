import Link from "next/link";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { PageHeader, Empty, relTime } from "@/components/app/bits";
import { ActionButton } from "@/components/app/action";
import { markAllNotificationsRead, clearReadNotifications } from "@/app/app/_actions/shell";
import { agendaPrefs, horaDoEscritorio } from "@/lib/lembretes";
import { NotifOpen, PrefsForm, EnablePush, TestPushButton, RemoveDevice, type ExtraPrefs } from "./client";

export const metadata: Metadata = { title: "Avisos" };

type Notif = { id: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; kind?: string | null };
type Device = { id: string; created_at: string; endpoint?: string | null; device_label?: string | null; last_seen_at?: string | null };

const CATEGORIA: Record<string, { label: string; cls: string }> = {
  prazo: { label: "Prazo", cls: "border-danger/30 bg-danger-50 text-danger" },
  publicacao: { label: "Publicação", cls: "border-info/30 bg-info-50 text-info" },
  tarefa: { label: "Tarefa", cls: "border-line bg-sunken text-ink-2" },
  suporte: { label: "Suporte", cls: "border-brand/30 bg-brand-50 text-brand-700" },
  resumo: { label: "Resumo", cls: "border-line bg-sunken text-ink-2" },
  agenda: { label: "Agenda", cls: "border-info/30 bg-info-50 text-info" },
  escritorio: { label: "Escritório", cls: "border-line bg-sunken text-ink-2" },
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
    <nav className="mb-5 flex gap-1 border-b border-line" aria-label="Seções">
      {([["avisos", "Avisos"], ["preferencias", "Preferências"]] as const).map(([k, l]) => (
        <Link key={k} href={k === "avisos" ? "/app/notificacoes" : "/app/notificacoes?aba=preferencias"} aria-current={aba === k ? "page" : undefined}
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${aba === k ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>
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
      digest_hour: typeof p.digest_hour === "number" && p.digest_hour >= 5 && p.digest_hour <= 11 ? p.digest_hour : 7,
      notify_publications: p.notify_publications !== false,
      notify_tasks: p.notify_tasks !== false,
    };
    // Compromissos e hora do resumo do escritório (profiles.prefs e offices.settings.avisos.resumo_hora)
    const temPrefsJson = "prefs" in p;
    const ag = agendaPrefs(p.prefs);
    const horaEscritorio = horaDoEscritorio(ctx.office.settings);
    const propria = (p.prefs && typeof p.prefs === "object" ? (p.prefs as Record<string, unknown>).resumo_hora_propria : undefined);
    // Segue o escritório? mesma regra do cron (horaDoResumo): sem a marca, quem está no padrão segue o escritório.
    const segueEscritorio = horaEscritorio !== null && (propria === false || (propria === undefined && initial.digest_hour === 7));
    const extra: ExtraPrefs = { ...ag, segue_escritorio: segueEscritorio };
    const d1 = await supabase.from("push_subscriptions").select("id, created_at, endpoint, device_label, last_seen_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
    const d2 = d1.error ? await supabase.from("push_subscriptions").select("id, created_at, endpoint").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20) : null;
    const devices = ((d2 ? d2.data : d1.data) ?? []) as Device[];

    return (
      <>
        <PageHeader title="Avisos" sub="Escolha o que receber e em quais aparelhos." />
        {abas}
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <PrefsForm initial={initial} completo={completo} extraInicial={extra} extraDisponivel={temPrefsJson} horaEscritorio={horaEscritorio} />
          <section className="card space-y-4 p-5" aria-labelledby="aparelhos-titulo">
            <div>
              <h2 id="aparelhos-titulo" className="text-heading text-ink">Aparelhos</h2>
              <p className="hint">Avisos no celular ou no computador, mesmo com o app fechado.</p>
            </div>
            <EnablePush vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""} />
            {devices.length > 0 ? (
              <>
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {devices.map((d, i) => {
                    const label = d.device_label || `Aparelho ${devices.length - i}`;
                    return (
                      <li key={d.id} className="flex items-center gap-3 p-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink">{label}</p>
                          <p className="text-small text-muted">Ativado {relTime(d.created_at)}{d.last_seen_at && d.last_seen_at !== d.created_at ? ` · renovado ${relTime(d.last_seen_at)}` : ""}</p>
                        </div>
                        <RemoveDevice id={d.id} label={label} endpoint={d.endpoint ?? null} />
                      </li>
                    );
                  })}
                </ul>
                <TestPushButton />
              </>
            ) : (
              <p className="rounded-lg border border-dashed border-line px-4 py-5 text-center text-sm text-muted">Nenhum aparelho recebe avisos ainda. Ative acima neste aparelho.</p>
            )}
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
  const { count: naoLidos } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null);
  const temLidos = notifs.some((n) => n.read_at);
  const now = Date.now();

  return (
    <>
      <PageHeader title="Avisos" sub="Prazos, publicações, tarefas e respostas do suporte.">
        {(naoLidos ?? 0) > 0 && <ActionButton action={markAllNotificationsRead} className="btn-ghost">Marcar todos como lidos</ActionButton>}
        {temLidos && <ActionButton action={clearReadNotifications} className="btn-ghost" confirm="Apagar todos os avisos já lidos? Não dá para desfazer.">Limpar lidos</ActionButton>}
      </PageHeader>
      {abas}
      <nav className="mb-4 flex gap-2" aria-label="Filtro">
        {([["todos", "Todos", "/app/notificacoes"], ["nao_lidos", `Não lidos · ${naoLidos ?? 0}`, "/app/notificacoes?f=nao_lidos"]] as const).map(([k, l, h]) => {
          const on = (k === "nao_lidos") === soNaoLidos;
          return <Link key={k} href={h} aria-current={on ? "page" : undefined} className={`badge tabular px-3 py-1 text-ui ${on ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink hover:bg-sunken"}`}>{l}</Link>;
        })}
      </nav>
      {notifs.length ? (
        <ul className="card divide-y divide-line">
          {notifs.map((n) => {
            const cat = CATEGORIA[categoria(n)];
            const unread = !n.read_at;
            const content = (
              <div className="flex items-start gap-3">
                <span className={`mt-2 size-2 shrink-0 rounded-full ${unread ? "bg-brand" : "bg-transparent"}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`badge ${cat.cls}`}>{cat.label}</span>
                    <span className={`text-[0.9375rem] ${unread ? "font-semibold text-ink" : "text-ink-2"}`}>{n.title}</span>
                    {unread && <span className="sr-only">(não lido)</span>}
                  </div>
                  {n.body && <p className="mt-1 text-sm text-ink-2">{n.body}</p>}
                </div>
                <time dateTime={n.created_at} className="shrink-0 text-caption text-muted" title={new Date(n.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}>
                  {relTime(n.created_at, now)}
                </time>
              </div>
            );
            return (
              <li key={n.id}>
                {n.link && n.link.startsWith("/")
                  ? <NotifOpen id={n.id} href={n.link} unread={unread} className="block px-5 py-4 hover:bg-sunken">{content}</NotifOpen>
                  : <div className="px-5 py-4">{content}</div>}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty action={<Link href="/app/notificacoes?aba=preferencias" className="btn-ghost">Ativar avisos no celular</Link>}>
          <p className="font-semibold text-ink">{soNaoLidos ? "Nenhum aviso por ler." : "Nenhum aviso ainda."}</p>
          <p className="mt-1">{soNaoLidos ? "Tudo em dia. Os avisos já lidos continuam em Todos." : "Lembretes de prazo, publicações novas e respostas do suporte aparecem aqui."}</p>
        </Empty>
      )}
      {notifs.length === 100 && <p className="hint mt-3">Mostrando os 100 avisos mais recentes.</p>}
    </>
  );
}
