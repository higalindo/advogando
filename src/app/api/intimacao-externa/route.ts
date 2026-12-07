import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireOffice, officeHasAccess } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { PREVIEW_BLOCKED_MSG } from "@/lib/preview";
import { rateLimitKey, sameOrigin } from "@/lib/security";
import { hojeBR } from "@/lib/sync";
import { extrairTextoPdf, MENSAGEM_PDF } from "@/lib/pdf-texto";
import {
  PDF_MAX_BYTES, TEXTO_MAX, TEXTO_MIN, isFonteExterna, isModoData, limparTextoColado, validarDataInformada, validarNumeroInformado,
} from "@/lib/intimacao-externa";
import { lancarIntimacaoExterna } from "@/lib/intimacao-externa-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Leitura pela IA pode levar alguns segundos
export const maxDuration = 60;

const err = (error: string, status: number, field?: string) => NextResponse.json({ ok: false, error, ...(field ? { field } : {}) }, { status });

/**
 * "Colar intimação" (Publicações e "+ Novo"): recebe o texto colado OU o PDF (multipart), a data da ciência
 * ou da publicação, o sistema de origem e, se a pessoa quiser, o número do processo.
 * Quem pode: quem lança prazo ("prazo.lancar") e vê publicações. Limite: 20 por hora por pessoa e 100 por dia
 * no escritório (cada uma é uma leitura de IA, que entra no orçamento mensal).
 * Resposta: { ok, id, duplicada, ia, prazo, numero, processoCadastrado, audiencia, auto } ou { ok:false, error, field? }.
 * auto = prazo agendado automaticamente (escritório em "Agendar automaticamente" e quem colou confirma prazos).
 */
export async function POST(req: Request) {
  try {
    if (!(await sameOrigin())) return err("Origem inválida.", 403);
    const ctx = await requireOffice();
    if (ctx.preview) return err(PREVIEW_BLOCKED_MSG, 403);
    if (!officeHasAccess(ctx.office)) return err("Seu escritório está em modo leitura. Assine um plano para continuar.", 403);
    const socio = ctx.role === "owner" || ctx.role === "admin";
    const [lancar, ver, confirmar] = socio ? [true, true, true] : await Promise.all([can(ctx, "prazo.lancar"), can(ctx, "pub.ver"), can(ctx, "prazo.confirmar")]);
    if (!lancar || !ver) return err("Sua função não permite lançar prazos. Peça a um(a) sócio(a).", 403);

    const form = await req.formData().catch(() => null);
    if (!form) return err("Envio inválido.", 400);
    const s = (k: string) => (typeof form.get(k) === "string" ? String(form.get(k)) : "");
    const fonte = s("fonte") || "outro";
    const modo = s("modo");
    const data = s("data").trim();
    const numero = s("numero").trim();
    if (!isFonteExterna(fonte)) return err("Escolha de qual sistema veio a intimação.", 400, "fonte");
    if (!isModoData(modo)) return err("Diga como a intimação chegou (ciência no portal ou Diário).", 400, "modo");
    const erroData = validarDataInformada(data, hojeBR());
    if (erroData) return err(erroData, 400, "data");
    const erroNumero = validarNumeroInformado(numero);
    if (erroNumero) return err(erroNumero, 400, "numero");

    // ---------- Limites: antes de ler o PDF (a leitura gasta CPU) e a IA ----------
    if (!(await rateLimitKey("intimacao-externa", `${ctx.office.id}:${ctx.user.id}`, 20, 3600, { failClosed: true }))) {
      return err("Muitas intimações em pouco tempo. Tente de novo daqui a pouco.", 429);
    }
    if (!(await rateLimitKey("intimacao-externa-dia", ctx.office.id, 100, 86_400, { failClosed: true }))) {
      return err("O escritório chegou ao limite de intimações coladas hoje. Tente amanhã.", 429);
    }

    // ---------- Texto: colado ou do PDF ----------
    const arquivo = form.get("arquivo");
    let texto = "";
    let entrada: "texto" | "pdf" = "texto";
    if (arquivo && typeof arquivo === "object" && "arrayBuffer" in arquivo && (arquivo as File).size > 0) {
      const f = arquivo as File;
      if (f.size > PDF_MAX_BYTES) return err("O PDF passa de 4 MB. Envie só a intimação ou cole o texto.", 413, "arquivo");
      const bytes = new Uint8Array(await f.arrayBuffer());
      // Confere pelos bytes iniciais, não pela extensão
      if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return err(MENSAGEM_PDF.nao_pdf, 415, "arquivo");
      const r = extrairTextoPdf(bytes);
      if (!r.ok) return err(MENSAGEM_PDF[r.motivo], 422, "arquivo");
      texto = limparTextoColado(r.texto);
      entrada = "pdf";
    } else {
      const bruto = s("texto");
      if (bruto.length > TEXTO_MAX * 2) return err("Texto longo demais. Cole só a intimação.", 413, "texto");
      texto = limparTextoColado(bruto);
    }
    if (texto.length < TEXTO_MIN) {
      return err(entrada === "pdf" ? MENSAGEM_PDF.sem_texto : `Cole o texto completo da intimação (pelo menos ${TEXTO_MIN} caracteres).`, 400, entrada === "pdf" ? "arquivo" : "texto");
    }

    const nome = (ctx.profile as { full_name?: string | null } | null)?.full_name?.trim() || ctx.user.email || "Alguém da equipe";
    const r = await lancarIntimacaoExterna({
      officeId: ctx.office.id, office: ctx.office, userId: ctx.user.id, nomeUsuario: nome, podeConfirmar: confirmar,
      metaDias: ctx.office.meta_dias, texto, entrada, fonte, modo, dataInformada: data, numeroInformado: numero || null,
    });
    if (!r.ok) return err(r.error, 500);
    revalidatePath("/app/publicacoes");
    revalidatePath("/app/agenda");
    revalidatePath("/app/hoje");
    return NextResponse.json(r);
  } catch (e) {
    const digest = (e as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_")) throw e; // redirect para /entrar
    console.error("[intimacao-externa] rota", (e as Error)?.message?.slice(0, 120));
    return err("Algo deu errado. Tente de novo em instantes.", 500);
  }
}
