import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/server";
import { rateLimit, sameOrigin } from "@/lib/security";
import { responder, sugestoesIniciais } from "@/lib/chat-base/motor";

export const runtime = "nodejs";

/**
 * Chat do site. NÃO usa IA: responde só com o banco de perguntas (src/lib/chat-base) e sempre fecha com o
 * convite ao teste grátis. A conversa fica em chat_sessions.messages; cada resposta guarda a pergunta do banco
 * usada (item), a confiança e se ficou sem resposta (semResposta), para o admin ver o que falta no banco.
 */
const schema = z.object({
  visitorId: z.string().min(8).max(64),
  sessionId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(600),
  /** id da pergunta quando o visitante toca numa sugestão. */
  perguntaId: z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
});

type Mensagem = { role: string; content: string; item?: string | null; confianca?: string | null; semResposta?: boolean; fechamento?: number };

export async function POST(req: Request) {
  if (!(await sameOrigin())) return NextResponse.json({ error: "origem inválida" }, { status: 403 });
  // Limite simples contra abuso (por IP)
  if (!(await rateLimit("chat", 30, 600))) return NextResponse.json({ error: "Muitas mensagens. Aguarde um pouco." }, { status: 429 });
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Mensagem inválida" }, { status: 400 });

  const sb = createAdminClient();
  let session: { id: string; messages: Mensagem[] } | null = null;
  if (p.data.sessionId) {
    // Sessão informada mas não encontrada (ou de outro visitante): responde sem gravar, em vez de abrir outra linha.
    // Assim, repetir mensagens com um sessionId inventado não enche chat_sessions.
    const { data } = await sb.from("chat_sessions").select("id, messages")
      .eq("id", p.data.sessionId).eq("visitor_id", p.data.visitorId).maybeSingle();
    session = data;
  } else {
    // Só a primeira mensagem da conversa (sem sessionId) cria a sessão.
    const { data } = await sb.from("chat_sessions").insert({ visitor_id: p.data.visitorId }).select("id, messages").single();
    session = data;
  }
  const anteriores: Mensagem[] = Array.isArray(session?.messages) ? session!.messages : [];
  const ultimo = [...anteriores].reverse().find((m) => m.role === "assistant" && typeof m.fechamento === "number");

  const r = responder(p.data.message, {
    ultimoFechamento: ultimo?.fechamento ?? null,
    semente: anteriores.length,
    perguntaId: p.data.perguntaId ?? null,
  });

  // Guardar a conversa não pode impedir a resposta (o visitante recebe a resposta mesmo se o banco falhar).
  if (session) {
    const messages = [
      ...anteriores,
      { role: "user", content: p.data.message },
      { role: "assistant", content: r.resposta, item: r.itemId, confianca: r.confianca, semResposta: r.tipo === "sem-resposta", fechamento: r.cta.fechamento },
    ].slice(-40);
    await sb.from("chat_sessions").update({ messages, updated_at: new Date().toISOString() }).eq("id", session.id);
  }

  return NextResponse.json({
    sessionId: session?.id,
    resposta: r.resposta,
    sugestoes: r.sugestoes,
    sugestoesTitulo: r.sugestoesTitulo,
    cta: { href: r.cta.href, rotulo: r.cta.rotulo },
    tipo: r.tipo,
  });
}

export async function GET() {
  // Só as mais importantes (maior "destaque"), não a lista toda
  return NextResponse.json({ sugestoes: sugestoesIniciais(5) });
}
