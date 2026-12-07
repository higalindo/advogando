import { controlePrazosConfig, prefsAvisosEquipe, processoParadoConfig } from "@/lib/controle-avisos";
import { emailConfigurado } from "@/lib/email";
import { ControlePrazosForm, ProcessoParadoForm, PrefsAvisosEquipeForm, type MembroControle } from "../avisos-equipe-client";
import type { EscCtx } from "./types";

/**
 * Cards de Escritório › Preferências para o controle de prazos (1.2) e o aviso de processo parado (4.1).
 * Configuração em offices.settings (controle_prazos / processo_parado); lida pelos crons /api/cron/lembretes e /api/cron/parados.
 */
export async function AvisosEquipeEscritorio({ ctx }: { ctx: EscCtx }) {
  const { office, perms, supabase } = ctx;
  const podeEditar = perms.has("preferencias.editar");
  const controle = controlePrazosConfig(office.settings);
  const parado = processoParadoConfig(office.settings);

  // Equipe (nome e se é sócio) para escolher quem fica no controle de prazos
  let membros: MembroControle[] = [];
  const { data: ms } = await supabase.from("office_members").select("user_id, role").eq("office_id", office.id).limit(500);
  const lista = (ms ?? []) as { user_id: string; role: string }[];
  if (lista.length) {
    const { data: ps } = await supabase.from("profiles").select("id, full_name, email").in("id", lista.map((m) => m.user_id));
    const nome = new Map(((ps ?? []) as { id: string; full_name: string | null; email: string | null }[])
      .map((p) => [p.id, p.full_name?.trim() || p.email || "Sem nome"]));
    membros = lista
      .map((m) => ({ id: m.user_id, nome: nome.get(m.user_id) ?? "Sem nome", socio: m.role === "owner" || m.role === "admin" }))
      .sort((a, b) => Number(b.socio) - Number(a.socio) || a.nome.localeCompare(b.nome, "pt-BR"));
  }

  return (
    <>
      <div className="card p-5">
        <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Controle de prazos</h3>
        <p className="mt-1 text-sm text-muted">Para o risco de perder um prazo chegar a quem responde por ele antes de acontecer. Chega no sino, no celular e por e-mail.</p>
        <ControlePrazosForm inicial={controle} membros={membros} podeEditar={podeEditar} />
      </div>
      <div className="card p-5">
        <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Processo parado</h3>
        <p className="mt-1 text-sm text-muted">Aviso semanal dos processos sem movimentação nem publicação há muito tempo.</p>
        <ProcessoParadoForm inicial={parado} podeEditar={podeEditar} />
      </div>
    </>
  );
}

/** Card pessoal ("Só para você"): por onde chegam esses dois avisos. */
export function AvisosEquipePessoal({ ctx }: { ctx: EscCtx }) {
  const prefs = (ctx.profile as { prefs?: unknown } | null)?.prefs;
  const temPrefs = !!ctx.profile && "prefs" in (ctx.profile as object);
  return (
    <div className="card p-5">
      <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Avisos de acompanhamento</h3>
      <p className="mt-1 text-sm text-muted">Controle de prazos e processos parados: escolha por onde chegam.</p>
      {temPrefs
        ? <PrefsAvisosEquipeForm inicial={prefsAvisosEquipe(prefs)} emailDisponivel={emailConfigurado()} />
        : <p className="mt-1 text-sm text-muted">Disponível após a atualização do banco.</p>}
    </div>
  );
}
