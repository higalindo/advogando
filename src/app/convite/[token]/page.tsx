import Link from "@/components/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { CircleAlert, CircleCheck } from "lucide-react";
import { Logo } from "@/components/logo";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { isUserBlocked, sha256 } from "@/lib/security";
import { logActivity } from "@/lib/auth";
import { funcoesDoEscritorio, resolvePerms, type CustomRoleRow } from "@/lib/permissions";
import { ACEITE_VERSAO } from "@/lib/cadastro";
import { escritorioPronto, type OfficeCadastro } from "@/lib/cadastro-etapas-servidor";

export const metadata: Metadata = { title: "Convite", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Invite = {
  id: string; office_id: string; email: string; role: string; accepted_at: string | null; expires_at: string;
  revoked_at?: string | null; full_name?: string | null; invited_by?: string | null; function_key?: string | null; oab_uf?: string | null; oab_number?: string | null;
  offices: { name: string } | null;
};

/**
 * Aceite de convite. Regras: token válido (hash confere), não expirado, não cancelado, não usado,
 * e a pessoa precisa estar logada com o MESMO e-mail convidado.
 * Ao aceitar: entra com a função do convite, OAB informada e nome (se o perfil ainda não tiver).
 * Quem entra por convite não passa pelo primeiro acesso: se o perfil ainda não tem o aceite dos termos, pede aqui.
 */
export default async function Convite({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ termos?: string }> }) {
  const { token } = await params;
  const { termos } = await searchParams;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return <Msg title="Convite inválido" text="O link está incompleto. Peça um novo convite a quem convidou você." />;

  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(`/convite/${token}`)}`);
  // E2E-06: conta bloqueada pelo admin não aceita convite (as gravações abaixo usam o service role).
  if (await isUserBlocked(user.id)) redirect("/entrar?bloqueado=1");

  const admin = createAdminClient();
  const { data } = await admin.from("office_invites").select("*, offices(name)").eq("token_hash", sha256(token)).maybeSingle();
  const inv = data as unknown as Invite | null;
  if (!inv) return <Msg title="Convite não encontrado" text="Este link pode ter sido trocado por um novo. Peça a quem convidou você para reenviar." />;
  const officeName = inv.offices?.name ?? "o escritório";
  const mesmoEmail = (user.email ?? "").toLowerCase() === inv.email.toLowerCase();
  if (inv.accepted_at) {
    return mesmoEmail
      ? <Msg title="Convite aceito" text={`Você já faz parte de ${officeName}.`} cta officeId={inv.office_id} />
      : <Msg sair title="E-mail diferente" text={`Este convite já foi aceito por outro e-mail. Você está como ${user.email ?? "outra conta"}. Saia e entre com o e-mail convidado.`} />;
  }
  if (inv.revoked_at) return <Msg title="Convite cancelado" text={`O convite para ${officeName} foi cancelado. Se foi engano, peça um novo.`} />;
  if (new Date(inv.expires_at) < new Date()) return <Msg title="Convite expirado" text="Convites valem 7 dias. Peça a quem convidou você para reenviar." />;
  if (!mesmoEmail) {
    return <Msg sair title="E-mail diferente" text={`Este convite foi enviado para outro e-mail. Você está como ${user.email ?? "outra conta"}. Saia, entre com o e-mail convidado e abra o link do convite de novo.`} />;
  }
  // Escritório cujo titular ainda não concluiu o cadastro em etapas: ninguém entra antes (o convite continua valendo).
  const { data: escritorio } = await admin.from("offices").select("id, status, trial_ends_at, created_at, onboarding").eq("id", inv.office_id).maybeSingle();
  if (!escritorio || !(await escritorioPronto(escritorio as OfficeCadastro, admin))) {
    return <Msg title="Escritório em configuração" text={`${officeName} ainda está terminando o cadastro. Peça a quem convidou você para concluir e abra este link de novo.`} />;
  }

  // Aceite dos termos no perfil (data e versão). Sem a migração 20261213000100_1 (coluna ausente), não bloqueia.
  const { data: perfil, error: perfilErr } = await admin.from("profiles").select("accepted_terms_at").eq("id", user.id).maybeSingle();
  if (!perfilErr && !perfil?.accepted_terms_at) {
    const conviteToken = token;
    async function aceitarTermos(form: FormData) {
      "use server";
      const s = await createClient();
      const { data: { user: u } } = await s.auth.getUser();
      if (!u) redirect(`/entrar?next=${encodeURIComponent(`/convite/${conviteToken}`)}`);
      if (form.get("aceite") !== "on") redirect(`/convite/${conviteToken}?termos=1`);
      await createAdminClient().from("profiles").update({ accepted_terms_at: new Date().toISOString(), terms_version: ACEITE_VERSAO })
        .eq("id", u.id).is("accepted_terms_at", null);
      redirect(`/convite/${conviteToken}`);
    }
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex justify-center"><Logo /></div>
          <form action={aceitarTermos} className="card p-8">
            <p className="eyebrow">Convite para o escritório</p>
            <h1 className="mt-2 text-title text-ink">Entrar em {officeName}</h1>
            <p className="mt-3 text-body text-ink-2">Antes de entrar na equipe, confirme que leu e aceita os termos.</p>
            {termos && <p role="alert" className="mt-4 rounded-lg bg-danger-50 px-3 py-2 text-small text-danger">Marque o aceite para continuar.</p>}
            <label className="mt-5 flex items-start gap-3 text-small text-ink-2">
              <input type="checkbox" name="aceite" className="mt-1" required />
              <span>Li e aceito os <Link href="/termos" target="_blank" rel="noopener" className="font-semibold underline">termos de uso</Link> e a <Link href="/privacidade" target="_blank" rel="noopener" className="font-semibold underline">política de privacidade</Link>.</span>
            </label>
            <button className="btn-primary mt-6 w-full py-3">Aceitar e entrar na equipe</button>
          </form>
        </div>
      </main>
    );
  }

  // Marca como aceito antes de vincular (evita uso duplo em requisições simultâneas)
  const { data: claimed } = await admin.from("office_invites").update({ accepted_at: new Date().toISOString() }).eq("id", inv.id).is("accepted_at", null).select("id");
  if (claimed?.length) {
    const role = inv.role === "admin" ? "admin" : "member";
    const uf = inv.oab_uf?.trim() || null, num = inv.oab_number?.trim() || null;
    const full = { office_id: inv.office_id, user_id: user.id, role, function_key: inv.function_key ?? (role === "admin" ? "socio" : "advogado"), oab_uf: uf, oab_number: num };
    const r = await admin.from("office_members").upsert(full, { onConflict: "office_id,user_id", ignoreDuplicates: true });
    if (r.error) await admin.from("office_members").upsert({ office_id: inv.office_id, user_id: user.id, role }, { onConflict: "office_id,user_id", ignoreDuplicates: true });
    else {
      // financeiro (RLS por office_members.can_finance) acompanha a permissão "fin.ver" da função
      const { data: roles } = await admin.from("office_roles").select("key, name, description, base_role, perms").eq("office_id", inv.office_id);
      const fn = funcoesDoEscritorio((roles ?? []) as CustomRoleRow[]).find((f) => f.key === full.function_key);
      const finVer = resolvePerms({ role, functionPerms: fn ? fn.perms : null }).has("fin.ver");
      await admin.from("office_members").update({ can_finance: finVer }).eq("office_id", inv.office_id).eq("user_id", user.id).neq("role", "owner");
    }

    if (inv.full_name) await admin.from("profiles").update({ full_name: inv.full_name.slice(0, 120) }).eq("id", user.id).is("full_name", null);
    // OAB monitorada de mesmo número e sem dono passa a ser desta pessoa
    if (uf && num) {
      const { data: oabs } = await admin.from("oabs").select("id, number, owner_id").eq("office_id", inv.office_id).eq("uf", uf);
      const alvo = (oabs ?? []).find((o) => String(o.number).replace(/^0+(?=\d)/, "").toUpperCase() === num.replace(/^0+(?=\d)/, "").toUpperCase() && !o.owner_id);
      if (alvo) await admin.from("oabs").update({ owner_id: user.id }).eq("id", alvo.id).eq("office_id", inv.office_id);
    }
    await logActivity(inv.office_id, user.id, "member.joined", "user", user.id, { role, function_key: inv.function_key ?? null });
    // avisa quem convidou (se ainda é da equipe)
    const { data: convidante } = inv.invited_by && inv.invited_by !== user.id
      ? await admin.from("office_members").select("user_id").eq("office_id", inv.office_id).eq("user_id", inv.invited_by).maybeSingle()
      : { data: null };
    if (convidante && inv.invited_by) {
      const nome = inv.full_name?.trim() || user.email || "A pessoa convidada";
      await admin.from("notifications").insert({
        user_id: inv.invited_by, office_id: inv.office_id, title: "Convite aceito",
        body: `${nome} entrou na equipe.`, link: "/app/escritorio?parte=equipe",
      }).then(() => {}, () => {});
    }
  }
  // A página não grava cookie: a tela "Convite aceito" abre o app já no escritório do convite.
  redirect(`/convite/${token}`);
}

function Msg({ title, text, cta, officeId, sair }: { title: string; text: string; cta?: boolean; officeId?: string; sair?: boolean }) {
  async function abrir() {
    "use server";
    const s = await createClient();
    const { data: { user: u } } = await s.auth.getUser();
    if (!u) redirect("/entrar");
    if (officeId) {
      const { data: m } = await s.from("office_members").select("office_id").eq("user_id", u.id).eq("office_id", officeId).maybeSingle();
      if (m) (await cookies()).set("adv_office", officeId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    redirect("/app/hoje");
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <div className="card p-8 text-center">
          <span aria-hidden className={`mx-auto grid size-12 place-items-center rounded-full ${cta ? "bg-brand-50 text-brand-700" : "bg-warn-50 text-warn"}`}>
            {cta ? <CircleCheck className="size-6" /> : <CircleAlert className="size-6" />}
          </span>
          <p className="eyebrow mt-5">Convite para o escritório</p>
          <h1 className="mt-2 text-title text-ink">{title}</h1>
          <p className="mx-auto mt-3 max-w-sm text-body text-ink-2">{text}</p>
          {sair ? (
            <form action="/auth/sair" method="post"><button className="btn-primary mt-7 w-full sm:w-auto sm:px-6">Sair desta conta</button></form>
          ) : cta && officeId ? (
            <form action={abrir}><button className="btn-brand mt-7 w-full sm:w-auto sm:px-6">Abrir o app</button></form>
          ) : (
            <Link href={cta ? "/app/hoje" : "/"} className={`${cta ? "btn-brand" : "btn-primary"} mt-7 w-full sm:w-auto sm:px-6`}>{cta ? "Abrir o app" : "Voltar ao início"}</Link>
          )}
        </div>
      </div>
    </main>
  );
}
