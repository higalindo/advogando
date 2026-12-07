"use server";
/**
 * "Marcar como lida" da fila "Para ler e decidir" (tela Hoje). A fila pode estar desatualizada (a tela
 * fica aberta por horas e não escuta mudanças em publicações), então, antes de delegar a marcarPublicacao,
 * confere se a publicação ainda está em "nova". Se alguém já a tratou (lida, sem providência, descartada),
 * nada é gravado: a decisão da outra pessoa fica como está e a tela só atualiza a fila.
 * Permissões, gravação, registro e Desfazer continuam sendo os de marcarPublicacao.
 */
import { z } from "zod";
import { requireOffice } from "@/lib/auth";
import { marcarPublicacao } from "@/app/app/_actions/publicacoes";

type Marcada = Awaited<ReturnType<typeof marcarPublicacao>>;
export type MarcarLidaDaFila = Marcada | { ok: false; error: string; jaTratada: true };

export async function marcarLidaDaFila(id: string): Promise<MarcarLidaDaFila> {
  if (z.string().uuid().safeParse(id).success) {
    let status: string | null = null;
    try {
      const ctx = await requireOffice();
      const { data } = await ctx.supabase.from("publications").select("status").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
      status = data ? String(data.status) : null;
    } catch (e) {
      // redirect() do Next (sessão expirada, sem escritório) não pode ser engolido
      const digest = (e as { digest?: unknown } | null)?.digest;
      if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e;
    }
    if (status && status !== "nova") {
      return { ok: false, jaTratada: true, error: "Esta publicação já foi tratada por outra pessoa. A fila foi atualizada." };
    }
  }
  // Sem leitura (ou id inválido): marcarPublicacao confere acesso, permissão e existência e devolve o erro certo.
  return marcarPublicacao(id, "lida");
}
