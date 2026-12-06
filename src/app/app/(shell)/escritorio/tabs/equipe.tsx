import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { planOabLimit, allowsExtraOabs } from "@/lib/plans";
import { funcoesDoEscritorio, defaultFunctionKey, isPerm, type CustomRoleRow, type Perm } from "@/lib/permissions";
import { dmy, SectionHeader } from "@/components/app/bits";
import { InviteForm, InviteActions, MemberMenu, type FuncaoOpt, type MemberView } from "../equipe-client";
import { haQuanto } from "../lib";
import { FocoInicial } from "../client";
import type { EscCtx } from "./types";

type Row = {
  user_id: string; role: "owner" | "admin" | "member"; function_key?: string | null; oab_uf?: string | null; oab_number?: string | null;
  profiles: { full_name: string | null; email: string; last_seen_at: string | null } | null;
};
type Invite = { id: string; email: string; full_name?: string | null; function_key?: string | null; role: string; created_at: string; expires_at: string; accepted_at: string | null; revoked_at?: string | null };

export async function EquipeTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, user, perms, role } = ctx;
  const canManage = perms.has("equipe.gerenciar");
  const canInvite = perms.has("equipe.convidar");
  const actorIsAdmin = role === "owner" || role === "admin";

  const full: string = "user_id, role, function_key, oab_uf, oab_number, created_at, profiles(full_name, email, last_seen_at)";
  const basic: string = "user_id, role, created_at, profiles(full_name, email, last_seen_at)";
  let res = await supabase.from("office_members").select(full).eq("office_id", office.id).order("created_at");
  if (res.error) res = await supabase.from("office_members").select(basic).eq("office_id", office.id).order("created_at");
  const members = (res.data ?? []) as unknown as Row[];

  const admin = createAdminClient();
  const [rolesRes, excRes, oabsRes, invRes] = await Promise.all([
    supabase.from("office_roles").select("key, name, description, base_role, perms").eq("office_id", office.id),
    canManage ? supabase.from("member_permissions").select("user_id, perm, allowed").eq("office_id", office.id) : Promise.resolve({ data: [], error: null }),
    supabase.from("oabs").select("*").eq("office_id", office.id),
    // convites: leitura pela service role após conferir a permissão (a RLS só libera sócios)
    canInvite ? admin.from("office_invites").select("*").eq("office_id", office.id).is("accepted_at", null).order("created_at", { ascending: false }).limit(50) : Promise.resolve({ data: [], error: null }),
  ]);
  const funcoes = funcoesDoEscritorio(rolesRes.error ? [] : ((rolesRes.data ?? []) as CustomRoleRow[]));
  const fnOpts: FuncaoOpt[] = funcoes.map((f) => ({ key: f.key, name: f.name, description: f.description, base: f.base, perms: f.perms }));
  const fnName = (k: string) => funcoes.find((f) => f.key === k)?.name ?? "Função removida";

  const exc = new Map<string, Partial<Record<Perm, boolean>>>();
  for (const e of ((excRes.data ?? []) as { user_id: string; perm: string; allowed: boolean }[])) {
    if (!isPerm(e.perm)) continue;
    const cur = exc.get(e.user_id) ?? {};
    cur[e.perm] = e.allowed;
    exc.set(e.user_id, cur);
  }
  const oabs = (oabsRes.data ?? []) as { id: string; uf: string; number: string; active: boolean; owner_id?: string | null }[];
  const ativas = oabs.filter((o) => o.active).length;
  const limite = planOabLimit(office.plan, office.extra_oabs);
  const now = new Date();
  // expirados continuam na lista: "Novo link" renova a validade por 7 dias (resendInvite)
  const invites = ((invRes.data ?? []) as Invite[]).filter((i) => !i.revoked_at);
  const expirou = (i: Invite) => new Date(i.expires_at) <= now;

  const people = members.map((m) => ({ id: m.user_id, name: m.profiles?.full_name || m.profiles?.email || "Pessoa" }));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700"><ShieldCheck size={18} strokeWidth={1.5} /></span>
          <p className="min-w-0 flex-1 text-ink-2">
            <strong className="font-mono font-semibold tabular-nums text-ink">{ativas} de {limite}</strong> OAB(s) do plano monitoradas · {members.length} {members.length === 1 ? "pessoa" : "pessoas"} na equipe (usuários ilimitados).
            {ativas >= limite && !allowsExtraOabs(office.plan) && <span className="text-warn"> Limite de OABs atingido.</span>}
          </p>
          <Link href="/app/escritorio?parte=captura" className="btn-link">Ver OABs</Link>
          {ativas >= limite && !allowsExtraOabs(office.plan) && perms.has("plano.ver") && <Link href="/app/escritorio?parte=plano#trocar-plano" className="btn-ghost px-3 py-1.5 text-small">Troque de plano</Link>}
        </div>

        <section aria-labelledby="h-equipe">
        <SectionHeader id="h-equipe" title="Pessoas da equipe" count={members.length} voice="Quem trabalha com você e o que cada um pode fazer." />
        <ul className="card divide-y divide-line" aria-labelledby="h-equipe">
          {members.map((m) => {
            const p = m.profiles;
            const name = p?.full_name || p?.email || "Pessoa";
            const fk = m.function_key || defaultFunctionKey(m.role);
            const monitoradas = oabs.filter((o) => o.owner_id === m.user_id);
            const oabTxt = m.oab_uf && m.oab_number ? `OAB/${m.oab_uf} ${m.oab_number}` : monitoradas[0] ? `OAB/${monitoradas[0].uf} ${monitoradas[0].number}` : null;
            const nExc = Object.keys(exc.get(m.user_id) ?? {}).length;
            const view: MemberView = {
              id: m.user_id, name, role: m.role, functionKey: fk, oabUf: m.oab_uf ?? null, oabNumber: m.oab_number ?? null,
              isSelf: m.user_id === user.id, exceptions: exc.get(m.user_id) ?? {},
            };
            return (
              <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 text-sm transition-quick hover:bg-sunken/40 sm:flex-nowrap">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-sunken font-display text-lg font-semibold text-brand-700">{name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-ink">{name}{view.isSelf && <span className="font-normal text-muted"> (você)</span>}</p>
                  <p className="truncate text-small text-muted">
                    {p?.email}{oabTxt ? <> · <span className="font-mono tabular-nums">{oabTxt}</span></> : ""}{monitoradas.some((o) => o.active) ? " · publicações nascem com esta pessoa" : ""}
                  </p>
                  <p className="text-small text-muted">Último acesso: {p?.last_seen_at ? <span className="font-mono tabular-nums">{haQuanto(p.last_seen_at) ?? dmy(p.last_seen_at)}</span> : "ainda não entrou"}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="badge border-line bg-sunken text-ink-2">{m.role === "owner" ? "Titular" : fnName(fk)}</span>
                  {nExc > 0 && <span className="badge border-info/30 bg-info-50 text-info">{nExc} ajuste(s) de acesso</span>}
                </div>
                <MemberMenu m={view} funcoes={fnOpts} people={people} canManage={canManage} actorIsAdmin={actorIsAdmin} />
              </li>
            );
          })}
        </ul>
        </section>

        <p className="rounded-[14px] border border-line bg-sunken/70 p-4 text-small text-ink-2">
          Responsabilidade: quem não pode confirmar prazo lança como &quot;a confirmar&quot;; quem confirma ou dá baixa assume a responsabilidade pela data.
          Veja o que cada função faz em <Link className="underline" href="/app/escritorio?parte=funcoes">Funções</Link>.
        </p>

        {canInvite && invites.length > 0 && (
          <section aria-labelledby="h-conv">
            <SectionHeader id="h-conv" title="Convites pendentes" count={invites.length} />
            <ul className="card divide-y divide-line">
              {invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-start gap-3 px-4 py-3.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {i.full_name || i.email}
                      {expirou(i) && <span className="badge ml-2 border-warn/40 bg-warn-50 text-warn">expirou</span>}
                    </p>
                    <p className="truncate text-small text-muted">
                      {i.full_name ? `${i.email} · ` : ""}{i.function_key ? fnName(i.function_key) : i.role === "admin" ? "Sócia" : "Equipe"} · {expirou(i) ? <>expirou em <span className="font-mono tabular-nums">{dmy(i.expires_at)}</span>; gere um novo link</> : <>vale até <span className="font-mono tabular-nums">{dmy(i.expires_at)}</span></>}
                    </p>
                  </div>
                  <InviteActions id={i.id} email={i.email} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="card h-fit p-5 lg:sticky lg:top-20">
        <h2 className="text-title-3 text-ink">Convidar pessoa</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Mais gente na equipe, mesmo preço.</p>
        {canInvite ? (
          <>
            <p className="mt-1 text-sm text-muted">Usuários ilimitados em todos os planos. A pessoa recebe um e-mail e entra com o e-mail convidado.</p>
            <InviteForm funcoes={fnOpts} canInviteAdmin={actorIsAdmin} />
            <FocoInicial id="cv-nome" />
          </>
        ) : <p className="mt-1 text-sm text-muted">Sua função não convida pessoas. Peça a um sócio.</p>}
      </div>
    </div>
  );
}
