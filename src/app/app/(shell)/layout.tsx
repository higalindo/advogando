import { numeroOab } from "@/lib/oab-formato";
import Link from "@/components/link";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ShieldCheck } from "lucide-react";
import { requireOffice, officeHasAccess } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/admin-plataforma";
import { SideNav, NewMenu, CommandPalette, NotificationBell, CaptureStrip, MobileNavButton, type StepsData, type NotifItem } from "@/components/app/nav";
import { HelpMenu } from "@/components/app/help-menu";
import { AccountMenu } from "@/components/app/account-menu";
import { ShortcutsDialog } from "@/components/app/shortcuts-dialog";
import { ScreenTip } from "@/components/app/screen-tip";
import { Tour } from "@/components/app/tour";
import { NavProgress } from "@/components/app/nav-progress";
import { AbasDeslizantes } from "@/components/app/abas-deslizantes";
import { PreviewBanner } from "@/components/app/preview-banner";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { permsFor, type Perm } from "@/lib/permissions";
import { ProcessoDrawer } from "@/components/app/processo-drawer";
import { VerificarEmailAviso } from "@/components/app/verificar-email-aviso";
import { emailConfigurado } from "@/lib/email";
import { passosJuridicos, motivoAguardando } from "./hoje/passos";

export const metadata: Metadata = { title: { default: "App", template: "%s · Advogando" }, robots: { index: false, follow: false } };

// A barra de abas do celular encosta na borda de baixo: com viewport-fit=cover o iPhone (PWA instalado) informa a área
// do indicador de início em env(safe-area-inset-bottom), que a barra soma ao próprio rodapé. Vale só para o casco do painel.
// Com "cover" o navegador deixa de recuar a página para dentro do recorte da tela (celular deitado): quem recua é a raiz
// do casco (pl/pr com env(), abaixo) e, para o que é fixo, as regras "4c" do globals.css.
export const viewport: Viewport = { viewportFit: "cover" };

type Prefs = { tips?: Record<string, boolean>; passos_ocultos?: boolean; densidade?: "conforto" | "compacta"; atalhos?: boolean; barra_inferior?: boolean };
type OabRow = { uf: string; number: string; last_sync_error?: string | null; last_synced_at?: string | null; created_at?: string | null };

/** Permissão exigida por item do "+ Novo" (a tela confere de novo no servidor). */
const NOVO_PERM: Record<string, Perm> = {
  "/app/agenda?novo=prazo": "prazo.lancar",
  "/app/publicacoes?colar=1": "prazo.lancar",
  "/app/agenda?novo=audiencia": "agenda.editar",
  "/app/agenda?novo=compromisso": "agenda.editar",
  "/app/agenda?novo=atendimento": "agenda.editar",
  "/app/agenda?novo=diligencia": "agenda.editar",
  "/app/processos?lote=1": "processo.criar",
  "/app/board?tab=tarefas&novo=1": "tarefa.editar",
  "/app/processos?novo=1": "processo.criar",
  "/app/clientes?novo=1": "cliente.editar",
  "/app/financeiro?novo=1": "fin.lancar",
  "/app/escritorio?parte=captura": "oab.gerenciar",
  "/app/escritorio?parte=equipe": "equipe.convidar",
};

const HORAS_ATRASO = 26;
// Antes de pintar: tema escuro salvo (ou do sistema) e densidade compacta (as escolhas ficam no aparelho).
// O tema saiu do layout raiz para que as páginas públicas continuem estáticas (o nonce exige headers()).
const DENSITY_BOOT = "try{var t=localStorage.getItem('adv-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark');if(localStorage.getItem('adv-density')==='compacta')document.documentElement.classList.add('dense')}catch(e){}";

/** Dia da semana em Brasília (0 = domingo). */
function diaSemanaBR(d = new Date()) {
  const w = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(d);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(w);
}

export default async function AppShell({ children }: { children: React.ReactNode }) {
  const ctx = await requireOffice();
  // Nonce da CSP gerado pelo middleware (só em produção); vai no <script> inline abaixo.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const { supabase, office, user, profile, role } = ctx;
  const prefs: Prefs = profile?.prefs && typeof profile.prefs === "object" ? (profile.prefs as Prefs) : {};
  const ob = ((office.onboarding as { steps?: Record<string, boolean> } | null)?.steps) ?? {};
  const oid = office.id;

  // Publicações novas sem contar as canceladas no DJEN (ativo = false); sem a coluna, conta todas.
  const novasQ = (async () => {
    const r = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("status", "nova").eq("ativo", true);
    if (!r.error) return r.count ?? 0;
    const r2 = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("status", "nova");
    return r2.count ?? 0;
  })();

  // OABs ativas com o estado da captura; sem as colunas novas, só a lista.
  const oabsQ = (async (): Promise<{ rows: OabRow[]; saude: boolean }> => {
    const r = await supabase.from("oabs").select("uf, number, last_sync_error, last_synced_at, created_at").eq("office_id", oid).eq("active", true).limit(50);
    if (!r.error) return { rows: (r.data ?? []) as OabRow[], saude: true };
    const r2 = await supabase.from("oabs").select("uf, number").eq("office_id", oid).eq("active", true).limit(50);
    return { rows: (r2.data ?? []) as OabRow[], saude: false };
  })();

  // Chamados do suporte com resposta ainda não vista (some ao abrir o chamado).
  // Sem a coluna user_unread, conta os "respondido"; sem a tabela, zero.
  const suporteQ = (async () => {
    const base = () => supabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("user_id", user.id);
    const r = await base().eq("user_unread", true);
    if (!r.error) return r.count ?? 0;
    const r2 = await base().eq("status", "respondido");
    return r2.error ? 0 : r2.count ?? 0;
  })();

  // Outros escritórios da pessoa (para "Trocar escritório" no menu da conta).
  const officesQ = (async () => {
    const r = await supabase.from("office_members").select("office_id, offices(name)").eq("user_id", user.id).limit(20);
    if (r.error) return [] as { id: string; name: string }[];
    return ((r.data ?? []) as unknown as { office_id: string; offices: { name: string } | { name: string }[] | null }[])
      .map((m) => ({ id: m.office_id, name: (Array.isArray(m.offices) ? m.offices[0]?.name : m.offices?.name) ?? "Escritório" }));
  })();

  // Financeiro visível? Sócio sempre; os demais precisam de office_members.can_finance e de "fin.ver" (mesma regra de finContext).
  const finQ = podeVerFinanceiro(ctx).catch(() => true);
  const permsQ = permsFor(ctx).catch(() => new Set<Perm>());
  // Selo ADMIN: mesma regra do adminGuard (lista de e-mails + flag no banco + conta não bloqueada). Falha → não mostra.
  const adminQ = isPlatformAdmin(user.id, user.email).catch(() => false);

  const contar = async (p: PromiseLike<{ count: number | null; error: unknown }>) => {
    const r = await p;
    return r.error ? 0 : r.count ?? 0;
  };

  const [novas, { count: sugeridos }, { data: notifs }, { count: naoLidas }, oabs, suporte, pushN, prazosConf, procN, equipeN, offices, verFinanceiro, perms, ehAdmin, autoN] = await Promise.all([
    novasQ,
    supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("status", "sugerido"),
    supabase.from("notifications").select("id, title, body, link, read_at, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(12),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
    oabsQ,
    suporteQ,
    ob.celular ? Promise.resolve(1) : contar(supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", user.id)),
    ob.primeiro_prazo ? Promise.resolve(1) : contar(supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", oid).in("status", ["confirmado", "cumprido"])),
    ob.processos ? Promise.resolve(1) : contar(supabase.from("processes").select("id", { count: "exact", head: true }).eq("office_id", oid)),
    // "Chame sua equipe": mais alguém no escritório ou convite ainda não aceito
    ob.equipe ? Promise.resolve(1) : (async () => {
      const membros = await contar(supabase.from("office_members").select("user_id", { count: "exact", head: true }).eq("office_id", oid));
      if (membros > 1) return 1;
      return contar(supabase.from("office_invites").select("id", { count: "exact", head: true }).eq("office_id", oid).is("accepted_at", null));
    })(),
    officesQ,
    finQ,
    permsQ,
    adminQ,
    // Agendados automaticamente ainda não revisados (badge do Hoje). Sem a coluna auto_agendado (migração pendente), contar devolve 0.
    contar(supabase.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", oid).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null)),
  ]);
  const escondidas = verFinanceiro ? [] : ["/app/financeiro"];
  // "+ Novo" e Ctrl K sem o que a pessoa não pode criar. Sem permissões lidas (erro), não esconde nada.
  const novoEscondidos = perms.size ? [...escondidas, ...Object.entries(NOVO_PERM).filter(([, p]) => !perms.has(p)).map(([h]) => h)] : escondidas;

  // Primeiros passos (fonte única: hoje/passos.ts); completam-se pelo uso.
  const items: StepsData["items"] = passosJuridicos({
    steps: ob,
    temOab: oabs.rows.length > 0,
    temCelular: pushN > 0,
    temProcesso: procN > 0,
    temPrazoConfirmado: prazosConf > 0,
    temEquipe: equipeN > 0,
    temSugerido: (sugeridos ?? 0) > 0,
  }).map((p) => ({
    key: p.key, label: p.label, hint: p.detalhe, href: p.href, done: p.estado === "feito",
    aguardando: p.estado === "aguardando" ? motivoAguardando(p.key) : null, cta: p.cta, acao: p.acao, extra: p.extra,
  }));
  const steps: StepsData = { items, hidden: !!prefs.passos_ocultos };

  // Saúde da captura: falha na última busca ou atraso em dia útil.
  const agora = Date.now();
  const diaUtil = (() => { const w = diaSemanaBR(); return w >= 1 && w <= 5; })();
  const falhas = oabs.saude ? oabs.rows.filter((o) => o.last_sync_error).map((o) => `${o.uf} ${numeroOab(o.number)}`) : [];
  const atrasadas = oabs.saude && diaUtil
    ? oabs.rows.filter((o) => {
        if (o.last_sync_error) return false;
        const ref = o.last_synced_at ?? o.created_at;
        return !!ref && (agora - new Date(ref).getTime()) / 3_600_000 > HORAS_ATRASO;
      }).length
    : 0;

  // Linha de saúde no pé do menu lateral (e no rodapé da página abaixo de lg, onde o menu fica na gaveta): "Publicações conferidas às 9h · DJEN ok" (só com as colunas de saúde e alguma busca feita).
  const ultimaBusca = oabs.saude ? oabs.rows.map((o) => o.last_synced_at).filter((v): v is string => !!v).sort().at(-1) : undefined;
  const saudeLinha = ultimaBusca ? (() => {
    const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", ...o }).format(new Date(ultimaBusca));
    const dia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
    const [h, m] = fmt({ hour: "2-digit", minute: "2-digit", hour12: false }).split(":");
    const hora = `${Number(h)}h${m && m !== "00" ? m : ""}`;
    const quando = dia(new Date(ultimaBusca)) === dia(new Date(agora)) ? `às ${hora}` : `em ${fmt({ day: "2-digit", month: "2-digit" })} às ${hora}`;
    const tom: "ok" | "warn" | "danger" = falhas.length ? "danger" : atrasadas ? "warn" : "ok";
    const estado = tom === "danger" ? "DJEN com falha" : tom === "warn" ? "captura atrasada" : "DJEN ok";
    return { quando, tom, estado };
  })() : null;

  const access = officeHasAccess(office);
  // Teste reservado (sem cartão ainda): sem acesso de escrita até cadastrar o cartão em Escritório › Plano.
  const testeReservado = office.status === "trialing" && !office.trial_ends_at;
  const tipsSeen = Object.entries(prefs.tips ?? {}).filter(([, v]) => v).map(([k]) => k);

  // app-movimento: escopo das micro-interações do app; app-tela no <main>: entrada suave de cada tela
  // (globals.css, "Movimento da área logada").
  return (
    <div className="app-movimento flex min-h-dvh bg-canvas pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: DENSITY_BOOT }} />
      <a href="#conteudo" className="sr-only z-[60] rounded-lg bg-ink px-3 py-2 text-sm text-sheet focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Pular para o conteúdo</a>
      <SideNav badges={{ "/app/publicacoes": novas, "/app/hoje": (sugeridos ?? 0) + autoN, "/app/ajuda": suporte }} steps={steps} hidden={escondidas} saude={saudeLinha} barraInferior={prefs.barra_inferior !== false} />
      {/* O rodapé da coluna reserva o lugar do que fica fixo embaixo, dentro da altura da página (a coluna estica até
          a altura da linha, min-h-dvh): a barra de abas do celular (--barra-inferior, definida no globals.css só abaixo
          de lg; zero no computador e na impressão) e, na visualização como função, a faixa de 4rem da visualização (preview-banner.tsx). */}
      <div className="flex min-w-0 flex-1 flex-col" style={{ paddingBottom: `calc(var(--barra-inferior, 0px) + ${ctx.preview ? "4rem" : "0px"})` }}>
        {/* No teste reservado quem avisa do modo leitura é o TrialBanner (cadastrar o cartão libera). */}
        {!access && !testeReservado && (
          <div className="bg-danger px-4 py-2 text-center text-sm text-on-danger">
            Escritório em modo leitura: a captura do DJEN está pausada. <Link href="/app/escritorio?parte=plano" className="font-semibold underline underline-offset-2">Assinar agora</Link>
          </div>
        )}
        {await import("@/components/app/trial-banner").then(({ TrialBanner }) => <TrialBanner officeId={office.id} status={office.status} trialEndsAt={office.trial_ends_at} />)}
        {office.status === "past_due" && (
          <div className="bg-warn px-4 py-2 text-center text-sm text-on-warn">
            Pagamento pendente. <Link href="/app/escritorio?parte=plano" className="font-semibold underline underline-offset-2">Regularizar</Link> para não perder a captura.
          </div>
        )}
        {access && <CaptureStrip falhas={falhas} atrasadas={atrasadas} />}
        {/* Verificação do e-mail não bloqueante: só com a coluna (migração 20261213000100_1; null = ainda não confirmado)
            e com o envio de e-mails configurado (sem RESEND_API_KEY o link nunca chegaria). */}
        {!ctx.preview && emailConfigurado() && (profile as Record<string, unknown> | null)?.email_verificado_em === null && <VerificarEmailAviso userId={user.id} email={user.email ?? ""} />}
        {/* Busca centralizada no espaço livre entre a borda esquerda do topo e o grupo da direita (Novo, ajuda, sino, conta). */}
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line/70 bg-canvas/85 px-4 py-2.5 backdrop-blur lg:gap-3 lg:px-10">
          <MobileNavButton pendentes={novas + (sugeridos ?? 0) + autoN} />
          {/* No celular a busca vira só o ícone e não pode encolher (senão fica por baixo do Novo). */}
          <div className="flex min-w-fit flex-1 items-center gap-2 md:min-w-0 lg:justify-center">
            <CommandPalette hidden={novoEscondidos} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <div className="mr-1 flex"><NewMenu hidden={novoEscondidos} /></div>
            {ehAdmin && (
              <Link href="/admin" title="Área de administrador" aria-label="ADMIN: Área de administrador"
                className="mr-1 hidden items-center gap-1 rounded-full sm:inline-flex border border-line bg-sheet px-2.5 py-1 text-overline text-ink-2 shadow-sheet transition-quick hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                <ShieldCheck className="size-3.5" strokeWidth={1.75} aria-hidden />ADMIN
              </Link>
            )}
            <HelpMenu />
            <NotificationBell items={(notifs ?? []) as NotifItem[]} unread={naoLidas ?? 0} />
            <span className="mx-1.5 hidden h-6 w-px bg-line md:block" aria-hidden />
            <AccountMenu name={String(profile?.full_name ?? "")} email={user.email ?? ""} officeName={office.name} role={role}
              initialDensity={prefs.densidade ?? null} officeId={office.id} offices={offices.length > 1 ? offices : []} />
          </div>
        </header>
        <main id="conteudo" tabIndex={-1} className="app-tela mx-auto w-full min-w-0 max-w-[var(--app-largura)] flex-1 px-4 py-8 outline-none lg:px-10 lg:py-9">{children}</main>
        {saudeLinha && (
          <footer className="mx-auto w-full max-w-[var(--app-largura)] px-4 pb-6 lg:hidden">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-4 text-caption text-muted">
              <span className={`size-1.5 rounded-full ${saudeLinha.tom === "ok" ? "bg-brand" : saudeLinha.tom === "warn" ? "bg-warn" : "bg-danger"}`} aria-hidden />
              <span>Publicações conferidas <span className="font-mono tabular-nums">{saudeLinha.quando}</span></span>
              <span aria-hidden>·</span>
              <Link href="/app/escritorio?parte=captura" className={`rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand ${saudeLinha.tom === "ok" ? "" : saudeLinha.tom === "warn" ? "font-semibold text-warn" : "font-semibold text-danger"}`}>{saudeLinha.estado}</Link>
            </p>
          </footer>
        )}
      </div>
      <ShortcutsDialog enabled={prefs.atalhos !== false} hidden={escondidas} />
      <ScreenTip seen={tipsSeen} />
      <Tour />
      <ProcessoDrawer />
      <NavProgress />
      <AbasDeslizantes />
      {ctx.preview && <PreviewBanner name={ctx.preview.name} expiresAt={ctx.preview.expiresAt} />}
    </div>
  );
}
