/**
 * Assinatura de calendário (ICS de mão única) — item 98.
 * GET /api/ics/<token>.ics  → VCALENDAR com prazos (fatal + meta interna) e compromissos,
 * de 30 dias atrás até 1 ano à frente. Sem observações nem textos de publicação (sigilo).
 * O token é conferido pelo hash; link revogado, pessoa fora do escritório ou bloqueada → 404.
 */
import { createAdminClient } from "@/lib/supabase/server";
import { isUserBlocked, sha256 } from "@/lib/security";
import { SITE, appUrl } from "@/lib/site";
import { hojeBR } from "@/lib/sync";
import { fromISO, toISO } from "@/lib/prazos";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * DAY));
const brDay = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ts));

const LABEL: Record<string, string> = {
  prazo: "Prazo", audiencia: "Audiência", reuniao: "Reunião", pericia: "Perícia",
  atendimento: "Atendimento", diligencia: "Diligência", outro: "Compromisso",
};

/** Escapa texto conforme RFC 5545 (\, ; , e quebras de linha). */
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Dobra linhas em 75 octetos (RFC 5545 §3.1), sem partir caracteres multibyte. */
function fold(line: string) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "", size = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) { out.push(cur); cur = ""; size = 0; limit = 74; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateOnly = (iso: string) => iso.replace(/-/g, "");

function alarm(trigger: string, text: string) {
  return ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(text)}`, `TRIGGER:${trigger}`, "END:VALARM"];
}

function notFound() {
  return new Response("Calendário não encontrado.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex" } });
}

type EvRow = {
  id: string; title: string; kind: string; starts_at: string; ends_at: string | null; all_day: boolean; provisional: boolean;
  deadline_id: string | null; assigned_to: string | null; created_by: string | null; location?: string | null;
  processes: { numero_mask: string | null } | null;
  deadlines: { status: string; data_fim: string | null; meta_interna: string | null; title: string; assigned_to: string | null } | null;
};

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw ?? "").replace(/\.ics$/i, "");
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return notFound();

  const admin = createAdminClient();
  const { data: feed } = await admin.from("calendar_feeds").select("id, office_id, user_id, scope, revoked_at")
    .eq("token_hash", sha256(token)).maybeSingle();
  if (!feed || feed.revoked_at) return notFound();

  const { data: member } = await admin.from("office_members").select("role").eq("office_id", feed.office_id).eq("user_id", feed.user_id).maybeSingle();
  if (!member) return notFound();
  // Pessoa bloqueada pela plataforma não recebe mais dados, mesmo com o link ainda ativo.
  if (await isUserBlocked(feed.user_id)) return notFound();
  const escritorio = feed.scope === "escritorio" && (member.role === "owner" || member.role === "admin");

  // Rate limit por link (calendários consultam de tempos em tempos; isso evita abuso)
  const { data: allowed } = await admin.rpc("hit_rate_limit", { p_bucket: `ics:${feed.id}`, p_max: 120, p_window_seconds: 3600 });
  if (allowed === false) return new Response("Muitas consultas. Tente mais tarde.", { status: 429, headers: { "Retry-After": "600" } });

  const { data: office } = await admin.from("offices").select("name").eq("id", feed.office_id).maybeSingle();
  const hoje = hojeBR();
  const de = addDays(hoje, -30), ate = addDays(hoje, 366);

  const cols = "id, title, kind, starts_at, ends_at, all_day, provisional, deadline_id, assigned_to, created_by, location, processes(numero_mask), deadlines(status, data_fim, meta_interna, title, assigned_to)";
  const build = (c: string) => {
    let q = admin.from("events").select(c).eq("office_id", feed.office_id)
      .gte("starts_at", `${de}T00:00:00-03:00`).lte("starts_at", `${ate}T23:59:59-03:00`).order("starts_at").limit(1000);
    if (!escritorio) q = q.or(`assigned_to.eq.${feed.user_id},and(assigned_to.is.null,created_by.eq.${feed.user_id})`);
    return q;
  };
  let res = await build(cols);
  if (res.error) res = await build(cols.replace(", location", "")); // migração da Agenda ainda não aplicada
  const events = ((res.data ?? []) as unknown as EvRow[]).filter((e) => {
    const st = e.deadlines?.status;
    return !st || st === "sugerido" || st === "confirmado";
  });

  const now = stamp(new Date());
  const host = new URL(SITE.url).host;
  const lines: string[] = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Advogando//Agenda//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(`${office?.name ?? SITE.name}${escritorio ? " · escritório" : ""}`)}`,
    "X-WR-TIMEZONE:America/Sao_Paulo", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
  ];

  for (const e of events) {
    const numero = e.processes?.numero_mask ? ` · ${e.processes.numero_mask}` : "";
    const aConfirmar = e.provisional || e.deadlines?.status === "sugerido";
    const isPrazo = e.kind === "prazo";
    // Nome do prazo sem o prefixo "Prazo: " do evento (evita "Meta interna: Prazo: …").
    const nomePrazo = e.deadlines?.title?.trim() || e.title.replace(/^Prazo:\s*/i, "");
    const summary = `${isPrazo ? "" : `${LABEL[e.kind] ?? "Compromisso"}: `}${e.title}${aConfirmar ? " (a confirmar)" : ""}`;
    const link = isPrazo && e.deadline_id ? appUrl(`/app/agenda?abrir=prazo:${e.deadline_id}`) : appUrl(`/app/agenda?abrir=evento:${e.id}`);
    lines.push("BEGIN:VEVENT", `UID:${e.id}@${host}`, `DTSTAMP:${now}`);
    if (e.all_day || isPrazo) {
      const day = isPrazo && e.deadlines?.data_fim ? e.deadlines.data_fim : brDay(e.starts_at);
      lines.push(`DTSTART;VALUE=DATE:${dateOnly(day)}`, `DTEND;VALUE=DATE:${dateOnly(addDays(day, 1))}`, "TRANSP:TRANSPARENT");
    } else {
      const ini = new Date(e.starts_at);
      const fim = e.ends_at ? new Date(e.ends_at) : new Date(ini.getTime() + 3_600_000);
      lines.push(`DTSTART:${stamp(ini)}`, `DTEND:${stamp(fim)}`);
    }
    lines.push(`SUMMARY:${esc(summary + numero)}`, `URL:${link}`, `DESCRIPTION:${esc(`Abrir no ${SITE.name}: ${link}`)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (isPrazo) {
      // fatal: aviso às 9h de 3 dias antes e às 9h da véspera (dia inteiro começa à 0h)
      lines.push(...alarm("-P2DT15H", `Prazo em 3 dias: ${nomePrazo}`), ...alarm("-PT15H", `Prazo vence amanhã: ${nomePrazo}`));
    } else if (!e.all_day) {
      lines.push(...alarm("-P1D", `Amanhã: ${summary}`), ...alarm("-PT1H", `Em 1 hora: ${summary}`));
    }
    lines.push("END:VEVENT");

    // Meta interna como evento próprio (só prazo confirmado e meta antes do fatal)
    const d = e.deadlines;
    if (isPrazo && d && d.status === "confirmado" && d.meta_interna && d.data_fim && d.meta_interna < d.data_fim && d.meta_interna >= de) {
      lines.push("BEGIN:VEVENT", `UID:meta-${e.id}@${host}`, `DTSTAMP:${now}`,
        `DTSTART;VALUE=DATE:${dateOnly(d.meta_interna)}`, `DTEND;VALUE=DATE:${dateOnly(addDays(d.meta_interna, 1))}`, "TRANSP:TRANSPARENT",
        `SUMMARY:${esc(`Meta interna: ${nomePrazo}${numero}`)}`, `URL:${link}`,
        ...alarm("-PT15H", `Meta interna amanhã: ${nomePrazo}`), "END:VEVENT");
    }
  }
  lines.push("END:VCALENDAR");

  admin.from("calendar_feeds").update({ last_used_at: new Date().toISOString() }).eq("id", feed.id).then(() => {}, () => {});

  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="agenda.ics"',
      "Cache-Control": "private, max-age=900",
      "X-Robots-Tag": "noindex",
    },
  });
}
