import Link from "@/components/link";
import { MetaDiasForm, OfficeProfileForm, ThemePicker, PersonalPrefsForm, ResumoHoraForm } from "../client";
import { readProfilePrefs } from "../lib";
import { horaDoEscritorio, HORA_RESUMO_PADRAO } from "@/lib/lembretes";
import { META_DIAS_PADRAO } from "@/lib/meta-interna";
import { quando, type EscCtx } from "./types";
import { ModoPrazosForm } from "../modo-prazos-client";
import { modoEfetivo, modoPrazos, type PrazosPublicacaoConfig } from "@/lib/prazos-modo";
import { AvisosEquipeEscritorio, AvisosEquipePessoal } from "./avisos-equipe";
import { BoardColunas, ModelosChecklist, Etiquetas } from "../board-prefs-client";
import { normalizeConfig, isLabelColor, type Label, type Template } from "../../board/board-config";

export async function PreferenciasTab({ ctx }: { ctx: EscCtx }) {
  const { office, perms, profile, role } = ctx;
  const canEdit = perms.has("preferencias.editar");
  // offices.meta_dias (migração 20261205000002); META_DIAS_PADRAO enquanto a coluna não existir.
  const rawMeta = (office as unknown as { meta_dias?: number | null }).meta_dias;
  const metaDias = typeof rawMeta === "number" && Number.isFinite(rawMeta) ? Math.max(0, Math.min(10, Math.trunc(rawMeta))) : META_DIAS_PADRAO;
  const prefs = readProfilePrefs(profile);
  const temPrefs = !!profile && "prefs" in (profile as object);
  const socio = role === "owner" || role === "admin";
  // offices.settings.avisos.resumo_hora; sem a coluna settings, o formulário avisa ao salvar
  const resumoHora = horaDoEscritorio(office.settings);
  // Board: colunas, modelos de checklist e etiquetas (sócios editam aqui mesmo)
  const [cfgRes, labRes, modRes] = socio ? await Promise.all([
    ctx.supabase.from("board_settings").select("config").eq("office_id", office.id).maybeSingle(),
    ctx.supabase.from("task_labels").select("id, name, color, archived_at").eq("office_id", office.id).order("name").limit(500),
    ctx.supabase.from("checklist_templates").select("id, name, steps, keywords, archived_at").eq("office_id", office.id).order("name").limit(200),
  ]) : [null, null, null];
  const boardOk = !!cfgRes && !cfgRes.error;
  const boardCfg = normalizeConfig(cfgRes?.data?.config);
  const etiquetas: Label[] = ((labRes?.data ?? []) as { id: string; name: string; color: string; archived_at: string | null }[])
    .map((l) => ({ id: l.id, name: l.name, color: isLabelColor(l.color) ? l.color : "slate", archived: !!l.archived_at }));
  // Modo dos prazos das publicações (offices.settings.prazos_publicacao, src/lib/prazos-modo.ts)
  const cfgPrazos = (((office.settings ?? {}) as Record<string, unknown>).prazos_publicacao ?? {}) as PrazosPublicacaoConfig;
  const modoAtual = modoEfetivo(office.settings);
  const escolheuModo = modoPrazos(office.settings) !== null;
  // Mesma regra da ação escolherModoPrazos: "confirmar" pede preferencias.editar; "automatico" também prazo.confirmar.
  const podeModo = socio || canEdit;
  const podeAuto = socio || (canEdit && perms.has("prazo.confirmar"));
  const quemEscolheu = cfgPrazos.escolhido_por
    ? await ctx.supabase.from("profiles").select("full_name, email").eq("id", cfgPrazos.escolhido_por).maybeSingle()
        .then((r) => { const p = r.data as { full_name: string | null; email: string | null } | null; return p?.full_name || p?.email || null; }, () => null)
    : null;
  const quandoEscolheu = quando(cfgPrazos.escolhido_em);
  const modelos: Template[] =((modRes?.data ?? []) as { id: string; name: string; steps: unknown; keywords: unknown; archived_at: string | null }[])
    .map((m) => ({ id: m.id, name: m.name, steps: Array.isArray(m.steps) ? m.steps.map(String) : [], keywords: Array.isArray(m.keywords) ? m.keywords.map(String) : [], archived: !!m.archived_at }));

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="h-esc" className="space-y-4">
        <div>
          <h2 id="h-esc" className="text-overline text-ink-2">Do escritório{canEdit ? "" : " (só leitura)"}</h2>
          <p className="mt-1 font-voice text-[1.0625rem] leading-6">Vale para toda a equipe.</p>
        </div>
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Dados do escritório</h3>
          <p className="mt-1 text-sm text-muted">O nome aparece no topo desta página, nos convites e nos relatórios.</p>
          {canEdit
            ? <OfficeProfileForm name={office.name} city={office.city ?? ""} />
            : <p className="mt-3 text-sm"><strong>{office.name}</strong>{office.city ? ` · ${office.city}` : ""}</p>}
        </div>
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Prazos</h3>
          <p className="mt-1 text-sm text-muted">A meta interna é a data em que o escritório quer a peça pronta, antes do vencimento. Aparece nos prazos e na agenda.</p>
          {/* updateMetaDias (actions.ts) ainda só aceita sócio: sem isso, quem tem a permissão por função veria erro ao salvar */}
          {canEdit && socio
            ? <MetaDiasForm value={metaDias} />
            : <p className="mt-3 text-sm">Meta interna: <strong className="font-mono tabular-nums">{metaDias === 0 ? "no dia do vencimento" : `${metaDias} ${metaDias === 1 ? "dia útil" : "dias úteis"} antes`}</strong>.</p>}
          <div className="mt-5 border-t border-line pt-4">
            <h4 className="text-ui font-semibold text-ink">Prazos das publicações</h4>
            {podeModo
              ? <ModoPrazosForm value={modoAtual} escolhido={escolheuModo} podeAuto={podeAuto} />
              : (
                <>
                  <p className="mt-2 text-sm">Modo atual: <strong>{!escolheuModo ? "Ainda não escolhido" : modoAtual === "automatico" ? "Agendar automaticamente" : "Eu confirmo cada prazo"}</strong>{escolheuModo ? "." : " (por enquanto, cada prazo é confirmado)."}</p>
                  <p className="mt-1 text-sm text-muted">{modoAtual === "automatico"
                    ? "Prazos com leitura segura já entram na Agenda com lembretes, marcados \"Automático · revisar\"; os incertos esperam confirmação."
                    : "A IA lê e sugere; nada entra nos lembretes sem confirmação."}</p>
                </>
              )}
            {escolheuModo && (quemEscolheu || quandoEscolheu) && (
              <p className="mt-2 text-caption text-muted">Escolhido{quemEscolheu ? ` por ${quemEscolheu}` : ""}{quandoEscolheu ? ` em ${quandoEscolheu}` : ""}{cfgPrazos.adiado ? " (decisão adiada)" : ""}.</p>
            )}
          </div>
        </div>
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Resumo da manhã</h3>
          <p className="mt-1 text-sm text-muted">Um aviso por pessoa com os prazos do dia, o que falta confirmar e as publicações novas.</p>
          {canEdit
            ? <ResumoHoraForm value={resumoHora} />
            : <p className="mt-3 text-sm">Horário do escritório: <strong className="font-mono tabular-nums">{resumoHora ?? HORA_RESUMO_PADRAO}h</strong> (Brasília).</p>}
        </div>
        {/* Controle de prazos e processo parado (./avisos-equipe.tsx) */}
        <AvisosEquipeEscritorio ctx={ctx} />
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Colunas do Board</h3>
          <p className="mt-1 text-sm text-muted">Quais colunas aparecem, a regra de conferência antes do protocolo e quantos dias o que foi cumprido continua no quadro.</p>
          {socio && boardOk
            ? <BoardColunas inicial={boardCfg} />
            : <p className="mt-3 text-sm text-muted">{socio ? "A configuração do Board fica disponível após a atualização do sistema." : "Só sócios configuram o Board."}</p>}
          {socio && <Link href="/app/board?config=1" className="btn-link mt-2 inline-block text-small">Configuração completa no Board</Link>}
        </div>
        {socio && boardOk && (
          <>
            <div className="card p-5">
              <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Modelos de checklist</h3>
              <p className="mt-1 text-sm text-muted">Listas de passos prontas para tarefas que se repetem.</p>
              <ModelosChecklist modelos={modelos} />
            </div>
            <div className="card p-5">
              <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Etiquetas</h3>
              <p className="mt-1 text-sm text-muted">Marcam tarefas por assunto ou urgência. Etiqueta aposentada some das escolhas, mas fica nas tarefas antigas.</p>
              <Etiquetas etiquetas={etiquetas} />
            </div>
          </>
        )}
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">IA</h3>
          <p className="mt-1 text-sm text-muted">Resumo da publicação e resumo do processo ligam e desligam separadamente.</p>
          <Link href="/app/escritorio?aba=resumos-ia" className="btn-ghost mt-3">Abrir IA</Link>
        </div>
      </section>

      <section aria-labelledby="h-voce" className="space-y-4">
        <div>
          <h2 id="h-voce" className="text-overline text-ink-2">Só para você</h2>
          <p className="mt-1 font-voice text-[1.0625rem] leading-6">Do seu jeito, sem mexer nos outros.</p>
        </div>
        <div className="card p-5"><h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Aparência</h3><ThemePicker /></div>
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Leitura e teclado</h3>
          {temPrefs ? <PersonalPrefsForm value={prefs} /> : <p className="mt-1 text-sm text-muted">Disponível após a atualização do banco.</p>}
        </div>
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Avisos no celular</h3>
          <p className="mt-1 text-sm text-muted">Receba aviso de publicação nova e de prazo. Em Notificações você ativa os avisos neste aparelho, vê os aparelhos cadastrados e manda um aviso de teste. No iPhone, instale o app na tela inicial antes (veja em Ajuda).</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Link href="/app/notificacoes" className="btn-ghost">Ativar avisos no celular</Link>
            <Link href="/app/notificacoes?aba=preferencias" className="btn-link text-small">Escolher o que avisar</Link>
          </div>
        </div>
        <AvisosEquipePessoal ctx={ctx} />
        <form action="/auth/sair" method="post"><button className="btn-ghost">Sair da conta</button></form>
      </section>
    </div>
  );
}
