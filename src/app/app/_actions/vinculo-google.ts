"use server";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireUser, logActivity } from "@/lib/auth";
import { sameOrigin } from "@/lib/security";
import { exigeSenhaAtual } from "@/lib/conta-avisos";
import { segredoRecuperacao } from "@/lib/recuperacao";
import { assinarVinculo, CONTA_ACESSO_PATH, VINCULO_COOKIE, VINCULO_VALIDADE_MS } from "@/lib/vinculo-google";

type R = { ok: true } | { ok: false; error: string };

/** Começa a conexão do Google: grava o selo do vínculo (o navegador segue para o Google com linkIdentity). */
export async function iniciarVinculoGoogle(): Promise<R> {
  if (!(await sameOrigin())) return { ok: false, error: "Origem inválida. Recarregue a página." };
  const { user } = await requireUser();
  const segredo = segredoRecuperacao();
  if (!segredo) return { ok: false, error: "Conexão com o Google indisponível agora." };
  if ((user.identities ?? []).some((i) => i.provider === "google")) return { ok: false, error: "A conta do Google já está conectada." };
  const https = (await headers()).get("x-forwarded-proto") === "https" || process.env.NODE_ENV === "production";
  (await cookies()).set(VINCULO_COOKIE, assinarVinculo(user.id, Date.now(), segredo), {
    httpOnly: true, secure: https, sameSite: "lax", path: "/", maxAge: Math.floor(VINCULO_VALIDADE_MS / 1000),
  });
  return { ok: true };
}

/** Desconecta o Google. Só com senha criada: sem ela a pessoa ficaria sem forma de entrar. */
export async function desconectarGoogle(): Promise<R> {
  if (!(await sameOrigin())) return { ok: false, error: "Origem inválida. Recarregue a página." };
  const { supabase, user } = await requireUser();
  if (!(await exigeSenhaAtual(user))) return { ok: false, error: "Crie uma senha antes de desconectar o Google, para não ficar sem forma de entrar." };
  const { data, error } = await supabase.auth.getUserIdentities();
  const google = data?.identities?.find((i) => i.provider === "google");
  if (error || !google) return { ok: false, error: "Não encontramos a conta do Google conectada." };
  const { error: e2 } = await supabase.auth.unlinkIdentity(google);
  if (e2) return { ok: false, error: "Não foi possível desconectar agora. Tente de novo." };
  await logActivity(null, user.id, "conta.google_desconectado", "user", user.id).catch(() => null);
  revalidatePath(CONTA_ACESSO_PATH);
  return { ok: true };
}
