"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOffice } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";

/**
 * Escritório › Primeiros passos: dicas por tela ligadas/desligadas e "Rever as boas-vindas".
 * São preferências da pessoa (não mexem em dados do escritório): valem mesmo em modo leitura,
 * mas não durante "ver como função" (nada é salvo na visualização).
 */

type Fail = { ok: false; error: string };
type R = { ok: true } | Fail;
const fail = (error: string): Fail => ({ ok: false, error });

/** Telas com dica (mesmas chaves de src/components/app/screen-tip.tsx). */
const TELAS_COM_DICA = ["hoje", "publicacoes", "agenda", "board", "processos", "clientes", "financeiro", "escritorio", "notificacoes"] as const;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Desliga as dicas (marca todas como vistas) ou religa (limpa as vistas). */
export async function setDicasAction(ligadas: boolean): Promise<R> {
  const p = z.boolean().safeParse(ligadas);
  if (!p.success) return fail("Opção inválida.");
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  const tips = p.data ? {} : Object.fromEntries(TELAS_COM_DICA.map((k) => [k, true]));
  try {
    const { error } = await ctx.supabase.rpc("profile_prefs_merge", { p_patch: { tips }, p_tip: null });
    if (error) {
      // Sem a função atômica (migração pendente): lê e grava.
      const { data: cur, error: e1 } = await ctx.supabase.from("profiles").select("prefs").eq("id", ctx.user.id).maybeSingle();
      if (e1) return fail("Não foi possível salvar agora.");
      const prefs = { ...obj((cur as { prefs?: unknown } | null)?.prefs), tips };
      const { error: e2 } = await ctx.supabase.from("profiles").update({ prefs }).eq("id", ctx.user.id);
      if (e2) return fail("Não foi possível salvar agora.");
    }
  } catch {
    return fail("Não foi possível salvar agora.");
  }
  revalidatePath("/app", "layout");
  return { ok: true };
}

/**
 * "Rever as boas-vindas": tira a pessoa da lista de quem dispensou o cartão de boas-vindas do Hoje
 * (offices.onboarding.boas_vindas_ocultas, gravada por ocultarOnboardingAction).
 */
export async function reverBoasVindasAction(): Promise<R> {
  const ctx = await requireOffice();
  if (ctx.preview) return fail(PREVIEW_BLOCKED_MSG);
  try {
    const admin = createAdminClient(); // só mexe na marca da própria pessoa, no próprio escritório
    // Atômico no banco (migração 20261208000600_1): não sobrescreve o resto de offices.onboarding.
    const { error: rpcErr } = await admin.rpc("office_onboarding_mostrar_boas_vindas", { p_office: ctx.office.id, p_user: ctx.user.id });
    if (rpcErr) {
      // Função ainda não criada: lê e grava só se o onboarding não mudou desde a leitura (tenta de novo algumas vezes).
      let feito = false;
      for (let tentativa = 0; tentativa < 4 && !feito; tentativa++) {
        const { data, error } = await admin.from("offices").select("onboarding").eq("id", ctx.office.id).single();
        if (error) return fail("Não foi possível agora.");
        const original = (data as { onboarding?: unknown } | null)?.onboarding ?? null;
        const ob = obj(original);
        const lista = Array.isArray(ob.boas_vindas_ocultas) ? (ob.boas_vindas_ocultas as unknown[]).filter((x): x is string => typeof x === "string") : [];
        if (!lista.includes(ctx.user.id)) { feito = true; break; }
        let q = admin.from("offices")
          .update({ onboarding: { ...ob, boas_vindas_ocultas: lista.filter((id) => id !== ctx.user.id) } }).eq("id", ctx.office.id);
        q = original === null ? q.is("onboarding", null) : q.filter("onboarding", "eq", JSON.stringify(original));
        const { data: up, error: e2 } = await q.select("id");
        if (e2) return fail("Não foi possível agora.");
        feito = (up ?? []).length > 0;
      }
      if (!feito) return fail("Não foi possível agora. Tente de novo.");
    }
  } catch {
    return fail("Não foi possível agora.");
  }
  revalidatePath("/app/hoje");
  return { ok: true };
}
