import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/** Fora do arquivo "use server" de propósito: não pode virar endpoint chamável pelo navegador. */
export async function setOnboardingStep(officeId: string, step: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("offices").select("onboarding").eq("id", officeId).single();
  const ob = (data?.onboarding ?? {}) as { steps?: Record<string, boolean> };
  if (ob.steps?.[step]) return;
  await admin.from("offices").update({ onboarding: { ...ob, steps: { ...(ob.steps ?? {}), [step]: true } } }).eq("id", officeId);
}

export const PRIMEIROS_PASSOS = [
  { key: "oab", label: "Cadastrar sua OAB", href: "/app/escritorio?parte=captura" },
  { key: "primeiro_prazo", label: "Confirmar o primeiro prazo", href: "/app/publicacoes" },
  { key: "processos", label: "Cadastrar um processo", href: "/app/processos" },
  { key: "equipe", label: "Convidar a equipe", href: "/app/escritorio?parte=equipe" },
  { key: "celular", label: "Instalar no celular e ativar avisos", href: "/app/ajuda#celular" },
  { key: "plano", label: "Escolher o plano", href: "/app/escritorio?parte=plano" },
] as const;
