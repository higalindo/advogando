/**
 * Dados do suporte mostrados no app (Ajuda, Suporte e formulário de chamado).
 * Sem dependências de servidor: pode ser importado por componentes do cliente.
 */

/** Prazo de resposta prometido nos chamados. Mude aqui e todas as telas acompanham. */
export const SUPORTE_PRAZO_RESPOSTA = "Respondemos em até 1 dia útil.";

/**
 * WhatsApp do suporte (opcional). NEXT_PUBLIC_SUPORTE_WHATSAPP só com dígitos, com DDI e DDD (ex.: 5511999999999).
 * Vazio ou inválido: o atalho do WhatsApp não aparece.
 */
export function suporteWhatsapp(texto?: string): { href: string; horario: string | null } | null {
  const num = String(process.env.NEXT_PUBLIC_SUPORTE_WHATSAPP ?? "").replace(/\D/g, "");
  if (num.length < 10 || num.length > 15) return null;
  const horario = String(process.env.NEXT_PUBLIC_SUPORTE_HORARIO ?? "").trim().slice(0, 80) || null;
  const msg = (texto ?? "Olá! Uso o Advogando e preciso de ajuda.").slice(0, 500);
  return { href: `https://wa.me/${num}?text=${encodeURIComponent(msg)}`, horario };
}
