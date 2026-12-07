import { CalendarCheck2, FolderOpen, Inbox, KanbanSquare, Sun } from "lucide-react";

/**
 * "Capturas" das telas do Advogando montadas em HTML/CSS, com dados fictícios.
 * Seguem o visual real do app (tokens, tipografia, status) em vez de ilustração.
 * Nenhum nome, CNJ ou valor aqui pertence a cliente real.
 */

const RAIL = [
  { icon: Sun, label: "Hoje" },
  { icon: Inbox, label: "Publicações" },
  { icon: CalendarCheck2, label: "Agenda" },
  { icon: KanbanSquare, label: "Board" },
  { icon: FolderOpen, label: "Processos" },
];

/** Moldura de tela do app: barra com o caminho da tela e o aviso de dados fictícios. */
export function ScreenFrame({
  path, label, active, children, className = "",
}: {
  path: string; label: string; active?: (typeof RAIL)[number]["label"]; children: React.ReactNode; className?: string;
}) {
  return (
    <figure aria-label={label} className={`overflow-hidden rounded-[20px] border border-line bg-sheet shadow-landing ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-line bg-canvas px-4 py-2.5">
        <p className="flex min-w-0 items-center gap-3 text-caption font-medium text-ink-2"><span aria-hidden className="flex shrink-0 gap-1.5"><span className="size-2 rounded-full bg-line" /><span className="size-2 rounded-full bg-line" /><span className="size-2 rounded-full bg-line" /></span><span className="truncate">{path}</span></p>
        <span className="badge shrink-0 border-line bg-sheet text-muted">Dados fictícios</span>
      </div>
      <div className="flex">
        {active && (
          <ul aria-hidden className="hidden shrink-0 flex-col gap-1 border-r border-line bg-canvas p-2 sm:flex">
            {RAIL.map(({ icon: Icon, label: l }) => (
              <li key={l} title={l} className={`grid size-9 place-items-center rounded-lg ${l === active ? "bg-brand-50 text-brand-700" : "text-muted"}`}>
                <Icon className="size-[18px]" />
              </li>
            ))}
          </ul>
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </figure>
  );
}

/* ---------- Publicações: mesmo desenho da lista real (pub-list.tsx) ---------- */

type Prazo = { status: "sugerido" | "confirmado"; fim: string; sit: string; tom: "danger" | "warn" | "ok" };
const INBOX: {
  data: string; nova: boolean; urg?: "alta" | "media"; cat: { label: string; cls: string };
  titulo: string; partes: string; trib: string; cnj: string; prazo?: Prazo;
}[] = [
  {
    data: "27/11", nova: true, urg: "media", cat: { label: "Intimação com prazo", cls: "border-warn/40 bg-warn-50 text-ink" },
    titulo: "Autor tem 15 dias para a réplica à contestação", partes: "Construtora Horizonte Ltda. x Banco Exemplo S.A.",
    trib: "TJSP", cnj: "1000123-45.2026.8.26.0100",
    prazo: { status: "sugerido", fim: "21/01", sit: "faltam 15 dias úteis", tom: "ok" },
  },
  {
    data: "27/11", nova: true, urg: "alta", cat: { label: "Sentença", cls: "border-danger/30 bg-danger-50 text-danger" },
    titulo: "Pedido julgado procedente; 5 dias para embargos de declaração", partes: "Paulo Henrique Lima x Banco Meridional S.A.",
    trib: "TJRJ", cnj: "0804512-33.2026.8.19.0001",
    prazo: { status: "sugerido", fim: "07/12", sit: "faltam 5 dias úteis", tom: "warn" },
  },
  {
    data: "26/11", nova: false, cat: { label: "Decisão", cls: "border-info/30 bg-info-50 text-info" },
    titulo: "Audiência de instrução marcada para 03/02, às 14h", partes: "Renata Alves x Transportes Sul Ltda.",
    trib: "TRT2", cnj: "0012345-67.2026.5.02.0011",
    prazo: { status: "confirmado", fim: "03/02", sit: "às 14h, na Agenda", tom: "ok" },
  },
  {
    data: "26/11", nova: false, cat: { label: "Despacho", cls: "border-line bg-sheet text-ink-2" },
    titulo: "Juntada de petição da parte contrária", partes: "União Federal x Comercial Ipê Ltda.",
    trib: "TRF3", cnj: "5001987-20.2026.4.03.6100",
  },
];
const URG = { alta: ["Urgente", "border-danger/30 bg-danger-50 text-danger"], media: ["Atenção", "border-warn/40 bg-warn-50 text-warn"] } as const;
const TOM = { danger: "font-semibold text-danger", warn: "font-semibold text-warn", ok: "text-brand-700" } as const;

/** Caixa de publicações (aba "Para ler"). As publicações caem na lista uma a uma e as novas pulsam quando a tela
 *  aparece (CSS: .rv-espera dentro de um .revela-tela; fora dele, tocam ao carregar). */
export function InboxScreen() {
  return (
    <ScreenFrame path="Publicações › Para ler" active="Publicações" label="Tela da caixa de publicações do Advogando, com quatro publicações fictícias">
      <div className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap gap-1.5">
          {([["Para ler", 2], ["A confirmar", 2], ["Leia e decida", 0], ["Lidas", null]] as const).map(([t, n], i) => (
            <span key={t} className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-ui sm:px-3 ${i === 0 ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2"}`}>
              {t}
              {n != null && (
                <span className={`rounded-sm px-1.5 font-mono text-caption font-semibold tabular-nums ${i === 0 ? "bg-sheet/20" : t === "A confirmar" ? "bg-warn-50 text-warn" : "bg-sunken text-muted"}`}>{n}</span>
              )}
            </span>
          ))}
        </div>
        <ul className="card divide-y divide-line overflow-hidden">
          {INBOX.map((p, idx) => (
            <li key={p.cnj} className={`sx-cai rv-espera flex gap-3 border-l-4 px-3 py-3 sm:px-4 sm:py-3.5 ${idx === 0 ? "border-l-brand bg-brand-50" : "border-l-transparent"}`} style={{ animationDelay: `${300 + idx * 160}ms` }}>
              <div className="w-10 shrink-0 text-center sm:w-12">
                <p className={`font-mono text-[0.9375rem] leading-6 tabular-nums ${p.nova ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{p.data}</p>
                <p className="hidden text-caption leading-tight text-muted sm:block">disponib.</p>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {p.nova && (
                    <span className="relative size-2 rounded-full bg-brand" role="img" aria-label="Não lida">
                      <span aria-hidden className="sx-radar rv-espera absolute inset-0 rounded-full border border-brand" style={{ animationDelay: `${900 + idx * 160}ms` }} />
                    </span>
                  )}
                  {p.urg && <span className={`badge ${URG[p.urg][1]}`}>{URG[p.urg][0]}</span>}
                  <span className={`badge ${p.cat.cls}`}>{p.cat.label}</span>
                </div>
                <p className={`mt-1.5 text-[0.9375rem] leading-snug ${p.nova ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{p.titulo}</p>
                <p className="mt-0.5 text-small text-ink-2 sm:truncate">{p.partes}</p>
                <p className="mt-0.5 truncate font-mono text-caption tabular-nums text-muted">{p.trib} · {p.cnj}</p>
                {p.prazo && (
                  <p className="mt-1.5 text-caption">
                    <span className={p.prazo.status === "sugerido" ? `block sm:inline font-semibold ${idx === 0 ? "text-warn-700" : "text-warn"}` : "block sm:inline font-semibold text-brand-700"}>
                      {p.prazo.status === "sugerido" ? "Prazo a confirmar" : "Prazo confirmado"}
                    </span>
                    <span className="font-mono tabular-nums text-ink-2"><span className="hidden sm:inline"> · </span>{p.prazo.fim}</span>
                    <span className={`whitespace-nowrap ${TOM[p.prazo.tom]}`}> · {p.prazo.sit}</span>
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </ScreenFrame>
  );
}

/* ---------- Board: colunas e cartão de prazo iguais ao real (board/page.tsx, deadline-card.tsx) ---------- */

type Cartao = { t: string; cnj: string; meta?: string; fatal: string; sit: string; tom: keyof typeof TOM; resp: string; sugerido?: boolean };
const BOARD: { col: string; cards: Cartao[] }[] = [
  { col: "A confirmar", cards: [
    { t: "Apelação", cnj: "0804512-33.2026.8.19.0001", fatal: "21/01", sit: "Faltam 2 dias úteis", tom: "danger", resp: "sem responsável", sugerido: true },
  ] },
  { col: "A fazer", cards: [
    { t: "Réplica", cnj: "1000123-45.2026.8.26.0100", meta: "30/01", fatal: "04/02", sit: "Em dia · faltam 15 dias úteis", tom: "ok", resp: "Ana R." },
    { t: "Manifestação sobre laudo", cnj: "1023456-78.2026.8.26.0224", fatal: "27/01", sit: "Em dia · faltam 8 dias úteis", tom: "ok", resp: "João P." },
  ] },
  { col: "Em andamento", cards: [
    { t: "Contrarrazões", cnj: "0009876-54.2026.5.02.0031", meta: "19/01", fatal: "22/01", sit: "Meta interna hoje · faltam 3 dias úteis", tom: "warn", resp: "Carla M." },
  ] },
];

/** Board de prazos: cada prazo confirmado vira cartão com etapa e responsável. */
export function BoardScreen() {
  return (
    <ScreenFrame path="Board › Prazos" active="Board" label="Tela do Board do Advogando, com prazos fictícios nas colunas A confirmar, A fazer e Em andamento">
      <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:p-4">
        {BOARD.map((c, ci) => (
          <section key={c.col} className={`min-w-0 rounded-[14px] bg-sunken p-2 ${ci === 2 ? "hidden sm:block" : ""}`}>
            <p className="flex items-center justify-between gap-2 px-2 py-1.5 text-ui text-ink">
              <span className="truncate">{c.col}</span><span className="tabular text-small text-muted">{c.cards.length}</span>
            </p>
            <ul className="space-y-2">
              {c.cards.map((k) => (
                <li key={k.t} className={`card p-3 text-sm ${k.sugerido ? "dashed-pending" : ""}`}>
                  <p className="font-semibold leading-snug text-ink">{k.t}</p>
                  <p className="truncate font-mono text-caption tabular-nums text-muted">{k.cnj}</p>
                  <p className="mt-1 text-caption tabular-nums text-ink-2">
                    {k.meta && <>Meta <span className="font-mono">{k.meta}</span> · </>}Fatal <span className="font-mono">{k.fatal}</span>
                  </p>
                  <p className={`text-caption ${TOM[k.tom]}`}>{k.sit}</p>
                  <p className={`mt-1 text-right text-caption ${k.sugerido ? "text-muted" : "text-ink-2"}`}>{k.resp}</p>
                  {k.sugerido && <span aria-hidden className="btn-primary mt-2 w-full px-2 py-1 text-small">Confirmar</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </ScreenFrame>
  );
}

/* ---------- Avisos: mesma linha da tela real (notificacoes/page.tsx) ---------- */

const CAT = {
  resumo: { label: "Resumo", cls: "border-line bg-sunken text-ink-2" },
  prazo: { label: "Prazo", cls: "border-danger/30 bg-danger-50 text-danger" },
  publicacao: { label: "Publicação", cls: "border-info/30 bg-info-50 text-info" },
} as const;
const NOTIFS: { quando: string; cat: keyof typeof CAT; titulo: string; texto: string; nao: boolean }[] = [
  { quando: "agora", cat: "prazo", titulo: "Dia fatal: Embargos de declaração", texto: "0009876-54.2026.5.02.0031 ainda sem baixa. Vence hoje.", nao: true },
  { quando: "há 2 h", cat: "prazo", titulo: "Vence amanhã: Contrarrazões", texto: "1023456-78.2026.8.26.0224 · responsável Carla M.", nao: true },
  { quando: "há 3 h", cat: "publicacao", titulo: "4 publicações novas no DJEN", texto: "2 com prazo a confirmar.", nao: false },
  { quando: "há 4 h", cat: "resumo", titulo: "Resumo do dia", texto: "2 prazos vencem hoje, 1 aguarda confirmação e 4 publicações chegaram.", nao: false },
];

/** Avisos do app (sino) — os mesmos chegam no celular. */
export function NotificationsScreen() {
  return (
    <ScreenFrame path="Avisos" label="Lista de avisos do Advogando com lembretes de prazo fictícios">
      <ul className="divide-y divide-line">
        {NOTIFS.map((n) => (
          <li key={n.titulo} className="flex items-start gap-3 px-4 py-3.5 sm:px-5 sm:py-4">
            <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${n.nao ? "bg-brand" : "bg-transparent"}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`badge ${CAT[n.cat].cls}`}>{CAT[n.cat].label}</span>
                <span className={`text-[0.9375rem] ${n.nao ? "font-semibold text-ink" : "text-ink-2"}`}>{n.titulo}</span>
                {n.nao && <span className="sr-only">(não lido)</span>}
              </div>
              <p className="mt-1 text-sm text-ink-2">{n.texto}</p>
            </div>
            <span className="shrink-0 text-caption text-muted">{n.quando}</span>
          </li>
        ))}
      </ul>
    </ScreenFrame>
  );
}
