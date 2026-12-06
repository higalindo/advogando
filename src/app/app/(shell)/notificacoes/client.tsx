"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { Smartphone, Trash2, Send } from "lucide-react";
import {
  saveNotificationPrefs, savePushDevice, removePushDevice, sendTestPush, markNotificationRead, type NotificationPrefs,
} from "@/app/app/_actions/shell";
import { saveLembretesPrefs } from "@/app/app/_actions/lembretes";
import { ANTECEDENCIAS, rotuloAntecedencia } from "@/lib/lembretes";

/** Preferências guardadas em profiles.prefs (compromissos e hora do resumo do escritório). */
export type ExtraPrefs = { lembrete_agenda: boolean; lembrete_agenda_min: number; lembrete_dia_inteiro: boolean; segue_escritorio: boolean };

/* ---------- Link do aviso: marca como lido ao abrir ---------- */

export function NotifOpen({ id, href, unread, children, className }: { id: string; href: string; unread: boolean; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={className} onClick={() => { if (unread) markNotificationRead(id).catch(() => {}); }}>
      {children}
    </Link>
  );
}

/* ---------- Preferências ---------- */

function Switch({ id, label, hint, checked, onChange, disabled }: {
  id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  // Nome acessível = nome do aviso (o estado ligado/desligado vem do aria-checked).
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <label htmlFor={id} className="text-sm font-semibold text-ink">{label}</label>
        {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={hint ? `${id}-hint` : undefined} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-settle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50 ${checked ? "bg-brand" : "bg-line-strong/70"}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow-raised transition-settle ${checked ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

const HORAS = [5, 6, 7, 8, 9, 10, 11];

const EXTRA_PADRAO: ExtraPrefs = { lembrete_agenda: true, lembrete_agenda_min: 60, lembrete_dia_inteiro: true, segue_escritorio: false };

export function PrefsForm({ initial, completo, extraInicial = EXTRA_PADRAO, extraDisponivel = false, horaEscritorio = null }: {
  initial: NotificationPrefs; completo: boolean;
  /** Compromissos e hora do escritório (profiles.prefs). */
  extraInicial?: ExtraPrefs;
  /** profiles.prefs existe nesta conta (migração aplicada). */
  extraDisponivel?: boolean;
  /** Hora do resumo definida pelo escritório (offices.settings.avisos.resumo_hora), se houver. */
  horaEscritorio?: number | null;
}) {
  const [v, setV] = useState<NotificationPrefs>(initial);
  const [saved, setSaved] = useState<NotificationPrefs>(initial);
  const [x, setX] = useState<ExtraPrefs>(extraInicial);
  const [savedX, setSavedX] = useState<ExtraPrefs>(extraInicial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dirtyBase = useMemo(() => (Object.keys(v) as (keyof NotificationPrefs)[]).some((k) => v[k] !== saved[k]), [v, saved]);
  const dirtyX = useMemo(() => (Object.keys(x) as (keyof ExtraPrefs)[]).some((k) => x[k] !== savedX[k]), [x, savedX]);
  const dirty = dirtyBase || dirtyX;
  const set = <K extends keyof NotificationPrefs>(k: K, val: NotificationPrefs[K]) => { setV((s) => ({ ...s, [k]: val })); setMsg(null); };
  const setE = <K extends keyof ExtraPrefs>(k: K, val: ExtraPrefs[K]) => { setX((s) => ({ ...s, [k]: val })); setMsg(null); };
  const segue = horaEscritorio !== null && extraDisponivel && x.segue_escritorio;
  const horaEfetiva = segue ? (horaEscritorio as number) : v.digest_hour;
  const hh = (h: number) => `${String(h).padStart(2, "0")}h`;

  const muda: string[] = [];
  if (v.reminders_enabled !== saved.reminders_enabled) muda.push(v.reminders_enabled ? "volta a receber meta interna e véspera" : "deixa de receber meta interna e véspera");
  if (v.digest_enabled !== saved.digest_enabled) muda.push(v.digest_enabled ? "volta a receber o resumo da manhã" : "deixa de receber o resumo da manhã");
  if (v.digest_enabled && (v.digest_hour !== saved.digest_hour || x.segue_escritorio !== savedX.segue_escritorio)) muda.push(`resumo passa para ${horaEfetiva}h${segue ? " (horário do escritório)" : ""}`);
  if (v.notify_publications !== saved.notify_publications) muda.push(v.notify_publications ? "avisa publicação nova" : "para de avisar publicação nova");
  if (v.notify_tasks !== saved.notify_tasks) muda.push(v.notify_tasks ? "avisa tarefas" : "para de avisar tarefas");
  if (x.lembrete_agenda !== savedX.lembrete_agenda) muda.push(x.lembrete_agenda ? "avisa compromissos da agenda" : "para de avisar compromissos da agenda");
  if (x.lembrete_agenda && x.lembrete_agenda_min !== savedX.lembrete_agenda_min) muda.push(`compromissos avisados ${rotuloAntecedencia(x.lembrete_agenda_min)}`);
  if (x.lembrete_agenda && x.lembrete_dia_inteiro !== savedX.lembrete_dia_inteiro) muda.push(x.lembrete_dia_inteiro ? "avisa de manhã os compromissos de dia inteiro" : "não avisa compromissos de dia inteiro");

  return (
    <form className="card p-5" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        // Seguindo o escritório, grava a hora dele também em digest_hour (o que a pessoa vê bate com o que recebe).
        const base: NotificationPrefs = segue ? { ...v, digest_hour: horaEscritorio as number } : v;
        const horaMudou = base.digest_hour !== saved.digest_hour;
        const r = await saveNotificationPrefs(base);
        if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
        setV(base);
        setSaved(base);
        // Hora escolhida à mão com o escritório tendo hora própria: grava também a escolha (segue ou não o escritório).
        if ((dirtyX || (horaEscritorio !== null && horaMudou)) && extraDisponivel) {
          const r2 = await saveLembretesPrefs({ ...x, segue_escritorio: horaEscritorio !== null ? x.segue_escritorio : null });
          if (!r2.ok) { setMsg({ ok: false, text: r2.error }); return; }
          setSavedX(x);
        }
        setMsg({ ok: true, text: r.parcial ? "Salvo em parte: só a opção de lembretes está disponível por enquanto." : "Preferências salvas." });
      });
    }}>
      <h2 className="text-heading text-ink">O que você quer receber</h2>
      <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Só o que importa, na hora certa.</p>
      <p className="hint">Vale para o sino e para os aparelhos com avisos ativados.</p>
      <div className="mt-2 divide-y divide-line">
        <Switch id="pref-lembretes" label="Lembretes de prazo" checked={v.reminders_enabled} onChange={(x) => set("reminders_enabled", x)}
          hint="Na meta interna e na véspera do vencimento. O aviso do dia fatal e o de vencido sem baixa sempre chegam." />
        <div>
          <Switch id="pref-resumo" label="Resumo da manhã" checked={v.digest_enabled} onChange={(x) => set("digest_enabled", x)} disabled={!completo}
            hint="Uma mensagem por escritório com o que vence, o que falta confirmar e as publicações novas." />
          {v.digest_enabled && (
            <div className="flex items-center gap-3 pb-3">
              <label htmlFor="pref-hora" className="text-sm font-medium text-ink">Horário</label>
              <select id="pref-hora" className={`input ${horaEscritorio !== null ? "w-auto" : "w-28"}`} value={segue ? "esc" : v.digest_hour} disabled={!completo}
                onChange={(e) => {
                  if (e.target.value === "esc") { setE("segue_escritorio", true); return; }
                  setE("segue_escritorio", false);
                  set("digest_hour", Number(e.target.value));
                }}>
                {horaEscritorio !== null && extraDisponivel && <option value="esc">Horário do escritório ({hh(horaEscritorio)})</option>}
                {HORAS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}
              </select>
              <span className="hint mt-0">Horário de Brasília.</span>
            </div>
          )}
        </div>
        <div>
          <Switch id="pref-agenda" label="Lembretes de compromissos" checked={x.lembrete_agenda} onChange={(b) => setE("lembrete_agenda", b)} disabled={!extraDisponivel}
            hint="Audiências, reuniões, perícias, atendimentos e diligências da agenda. Avisa quem é o responsável; sem responsável, a equipe toda." />
          {x.lembrete_agenda && (
            <div className="space-y-3 pb-3">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="pref-antecedencia" className="text-sm font-medium text-ink">Avisar</label>
                <select id="pref-antecedencia" className="input w-auto" value={x.lembrete_agenda_min} disabled={!extraDisponivel}
                  aria-describedby="pref-antecedencia-hint"
                  onChange={(e) => setE("lembrete_agenda_min", Number(e.target.value))}>
                  {ANTECEDENCIAS.map((m) => <option key={m} value={m}>{rotuloAntecedencia(m)}</option>)}
                </select>
              </div>
              <p id="pref-antecedencia-hint" className="hint mt-0">Os avisos saem de hora em hora, das 5h às 11h e das 13h às 20h. Compromissos da noite são avisados às 20h.</p>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={x.lembrete_dia_inteiro} disabled={!extraDisponivel}
                  onChange={(e) => setE("lembrete_dia_inteiro", e.target.checked)} />
                <span>Avisar no dia dos compromissos de dia inteiro <span className="hint mt-0 block">Chega de manhã, no horário do resumo.</span></span>
              </label>
            </div>
          )}
        </div>
        <Switch id="pref-pubs" label="Publicação nova" checked={v.notify_publications} onChange={(x) => set("notify_publications", x)} disabled={!completo}
          hint="Avisa quando chega intimação das OABs do escritório." />
        <Switch id="pref-tarefas" label="Tarefas" checked={v.notify_tasks} onChange={(x) => set("notify_tasks", x)} disabled={!completo}
          hint="Avisa quando alguém atribui uma tarefa a você." />
        <div className="flex items-start justify-between gap-4 py-3">
          <div>
            <p className="text-sm font-semibold text-ink">Respostas do suporte</p>
            <p className="hint">Sempre ligado, para você não perder a resposta de um chamado.</p>
          </div>
          <span className="badge border-line bg-sunken text-muted">Sempre</span>
        </div>
      </div>
      {!completo && <p className="mt-2 text-small text-warn">Algumas opções ainda não estão disponíveis nesta conta. Por enquanto, só os lembretes de prazo podem ser alterados.</p>}
      {dirty && muda.length > 0 && <p className="mt-3 rounded-lg border border-line bg-sunken/70 p-3 text-sm text-ink-2"><strong className="text-ink">O que muda:</strong> {muda.join("; ")}.</p>}
      <div className="mt-4 flex items-center gap-3">
        <button className="btn-primary" disabled={pending || !dirty}>{pending ? "Salvando…" : "Salvar preferências"}</button>
        {dirty && <button type="button" className="btn-link" onClick={() => { setV(saved); setX(savedX); setMsg(null); }}>Desfazer</button>}
        {msg && <span role="status" className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

/* ---------- Aparelhos ---------- */

function urlB64(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** "Chrome no Android", "Safari no iPhone"… */
function deviceLabel(ua: string) {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "aparelho";
  const br = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /OPR\//.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  return `${br} no ${os}`;
}

type State = "checking" | "idle" | "on" | "denied" | "unsupported" | "busy";

/** Avisa o EnablePush de que a assinatura deste aparelho foi removida (volta a mostrar "Ativar"). */
const PUSH_REMOVED_EVENT = "advogando:push-removido";

/**
 * Registro do service worker. O registro global (PwaRegister) só roda em https e pode falhar;
 * aqui registra se faltar e não espera para sempre (serviceWorker.ready nunca resolve sem registro).
 */
async function swRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  try {
    const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    if (reg.active) return reg;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((ok) => setTimeout(() => ok(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export function EnablePush({ vapidKey }: { vapidKey: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>("checking");
  const [err, setErr] = useState<string | null>(null);
  const [iosHint, setIosHint] = useState(false);
  useEffect(() => {
    const onRemoved = () => setState((s) => (s === "on" ? "idle" : s));
    window.addEventListener(PUSH_REMOVED_EVENT, onRemoved);
    return () => window.removeEventListener(PUSH_REMOVED_EVENT, onRemoved);
  }, []);
  useEffect(() => {
    const ios = /iPhone|iPad/.test(navigator.userAgent);
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    setIosHint(ios && !standalone);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { setState("unsupported"); return; }
    if (Notification.permission === "denied") { setState("denied"); return; }
    swRegistration().then((r) => (r ? r.pushManager.getSubscription() : null)).then((s) => {
      setState(s ? "on" : "idle");
      // Aparelho já assinado: confirma o registro no servidor uma vez por sessão (renova o "visto em"
      // e recupera o aparelho se ele tiver sido apagado por engano). Não recarrega a página.
      if (s && Notification.permission === "granted") {
        try { if (sessionStorage.getItem("adv-push-sync")) return; sessionStorage.setItem("adv-push-sync", "1"); } catch { /* segue */ }
        const j = s.toJSON() as { endpoint?: string; keys?: { p256dh: string; auth: string } };
        if (j.endpoint && j.keys) savePushDevice({ endpoint: j.endpoint, keys: j.keys }, deviceLabel(navigator.userAgent)).catch(() => {});
      }
    }).catch(() => setState("idle"));
  }, []);

  const ativar = async () => {
    setErr(null);
    setState("busy");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "denied" : "idle"); return; }
      const reg = await swRegistration(10_000);
      if (!reg) { setErr("Não foi possível preparar os avisos neste navegador. Recarregue a página e tente de novo."); setState("idle"); return; }
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapidKey) });
      const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const r = await savePushDevice({ endpoint: j.endpoint, keys: j.keys }, deviceLabel(navigator.userAgent));
      if (!r.ok) { setErr(r.error); setState("idle"); return; }
      setState("on");
      router.refresh();
    } catch {
      setErr("Não foi possível ativar. Confira se o navegador permite notificações para este site.");
      setState("idle");
    }
  };

  if (!vapidKey || state === "unsupported") {
    return <p className="text-sm text-muted">Este navegador não recebe avisos. {iosHint ? "No iPhone, adicione o Advogando à Tela de Início e abra pelo ícone." : "Tente pelo Chrome, Edge, Firefox ou Safari atualizados."}</p>;
  }
  return (
    <div className="space-y-2">
      {iosHint && state !== "on" && <p className="text-sm text-ink-2">No iPhone, os avisos só funcionam com o app instalado: toque em Compartilhar › “Adicionar à Tela de Início” e abra pelo ícone. <Link href="/app/ajuda#celular" className="btn-link">Ver passo a passo</Link></p>}
      {state === "on" ? (
        <p className="text-sm text-brand-700"><Smartphone size={15} strokeWidth={1.5} className="mr-1 inline" aria-hidden />Este aparelho já recebe avisos.</p>
      ) : state === "denied" ? (
        <p className="text-sm text-danger">As notificações estão bloqueadas neste navegador. Libere nas configurações do site (ícone ao lado do endereço) e recarregue a página.</p>
      ) : (
        <button type="button" className="btn-brand" onClick={ativar} disabled={state === "busy" || state === "checking"}>
          <Smartphone size={15} aria-hidden />{state === "busy" ? "Ativando…" : "Ativar avisos neste aparelho"}
        </button>
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  );
}

export function TestPushButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost" disabled={pending}
        onClick={() => start(async () => {
          const r = await sendTestPush();
          setMsg(r.ok ? { ok: true, text: `Enviado para ${r.aparelhos === 1 ? "1 aparelho" : `${r.aparelhos} aparelhos`}. Chega em alguns segundos.` } : { ok: false, text: r.error });
        })}>
        <Send size={15} aria-hidden />{pending ? "Enviando…" : "Enviar aviso de teste"}
      </button>
      {msg && <span role="status" className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
    </span>
  );
}

/**
 * Remove um aparelho. Se for este aparelho, cancela também a assinatura no navegador; sem isso o
 * aparelho continuaria "ativo" aqui e seria registrado de novo na próxima sessão.
 */
export function RemoveDevice({ id, label, endpoint }: { id: string; label: string; endpoint?: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" className="btn-ghost px-2.5 py-1.5 text-small" disabled={pending} aria-label={`Remover ${label}`}
        onClick={() => {
          if (!window.confirm(`Parar de enviar avisos para ${label}?`)) return;
          start(async () => {
            const r = await removePushDevice(id);
            if (!r.ok) { setErr(r.error); return; }
            if (endpoint && "serviceWorker" in navigator) {
              try {
                const reg = await navigator.serviceWorker.getRegistration("/");
                const sub = reg ? await reg.pushManager.getSubscription() : null;
                if (sub && sub.endpoint === endpoint) {
                  await sub.unsubscribe();
                  window.dispatchEvent(new Event(PUSH_REMOVED_EVENT));
                }
              } catch { /* o servidor já não envia para ele */ }
            }
            router.refresh();
          });
        }}>
        <Trash2 size={14} aria-hidden />{pending ? "Removendo…" : "Remover"}
      </button>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
    </span>
  );
}
