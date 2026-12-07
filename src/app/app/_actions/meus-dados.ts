"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { sameOrigin } from "@/lib/security";
import { telefoneOk } from "@/lib/cadastro";

type R = { ok: true } | { ok: false; error: string };

const schema = z.object({
  fullName: z.string().trim().min(2, "Informe seu nome.").max(120, "O nome pode ter até 120 caracteres."),
  phone: z.string().max(30).refine(telefoneOk, "Informe o celular com DDD, ex.: (11) 91234-5678."),
  roleType: z.enum(["advogado", "escritorio", "nao_advogado"], { errorMap: () => ({ message: "Escolha uma opção." }) }),
});

/** Meus dados: nome, celular e se a pessoa é advogado(a). Só o próprio perfil (RLS "perfil: editar o próprio"). */
export async function salvarMeusDados(fd: FormData): Promise<R> {
  if (!(await sameOrigin())) return { ok: false, error: "Origem inválida. Recarregue a página." };
  const { supabase, user } = await requireUser();
  const p = schema.safeParse({ fullName: fd.get("fullName") ?? "", phone: fd.get("phone") ?? "", roleType: fd.get("roleType") ?? "" });
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Confira os dados." };
  const { error } = await supabase.from("profiles").update({
    full_name: p.data.fullName.replace(/\s+/g, " "),
    phone: p.data.phone.replace(/\D/g, ""),
    role_type: p.data.roleType,
  }).eq("id", user.id);
  if (error) return { ok: false, error: "Não foi possível salvar agora. Tente de novo." };
  revalidatePath("/app", "layout");
  return { ok: true };
}
