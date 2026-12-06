/**
 * Rótulos e cores dos chamados de suporte (usados no app e no admin).
 * Todas as combinações passam AA (texto ≥ 4.5:1) no claro e no escuro; nada de opacity no texto.
 */
export const STATUS_LABEL: Record<string, string> = { aberto: "Aguardando suporte", respondido: "Respondido", resolvido: "Resolvido" };
export const STATUS_CLS: Record<string, string> = {
  aberto: "border-warn/40 bg-warn-50 text-ink",
  respondido: "border-brand/30 bg-brand-50 text-brand-700",
  resolvido: "border-line-strong/40 bg-sunken text-ink-2",
};
/** Opções do "Sobre o quê" de uma conversa nova (padrão: "Outro"). Mesma lista do z.enum em _actions/shell.ts. */
export const CATEGORIAS: [string, string][] = [
  ["publicacoes", "Publicações e prazos"],
  ["processos", "Processos"],
  ["agenda", "Agenda e tarefas"],
  ["cobranca", "Cobrança e plano"],
  ["outro", "Outro"],
];
export const CATEGORIA_PADRAO = "outro";
/** Categorias antigas: seguem valendo nos chamados já abertos (rótulo) e em links antigos (?categoria=prazo). */
const CATEGORIAS_ANTIGAS: [string, string][] = [
  ["duvida", "Dúvida de uso"],
  ["prazo", "Prazo ou contagem"],
  ["captura", "Captura do DJEN"],
  ["erro", "Algo não funciona"],
  ["sugestao", "Sugestão"],
];
const DE_ANTIGA: Record<string, string> = { prazo: "publicacoes", captura: "publicacoes", duvida: "outro", erro: "outro", sugestao: "outro" };
/** Categoria inicial do formulário: uma das 5 atuais (uma antiga vira a atual equivalente). */
export function categoriaInicial(v: string | undefined | null): string {
  if (v && CATEGORIAS.some(([k]) => k === v)) return v;
  return (v && DE_ANTIGA[v]) || CATEGORIA_PADRAO;
}
export const CATEGORIA_LABEL: Record<string, string> = Object.fromEntries([...CATEGORIAS, ...CATEGORIAS_ANTIGAS]);

/* ---------- Anexos ---------- */

/** Arquivo anexado a uma mensagem do chamado (support_messages.attachments). */
export type Anexo = { path: string; name: string; size: number; mime: string };

export const ANEXO_MAX_BYTES = 4 * 1024 * 1024;
export const ANEXO_MAX_ARQUIVOS = 3;
export const ANEXO_MIMES = ["image/png", "image/jpeg", "image/webp", "application/pdf"] as const;
export const ANEXO_ACCEPT = ANEXO_MIMES.join(",");

/** Lê a coluna jsonb com segurança (linhas antigas, coluna ausente ou valor estranho viram lista vazia). */
export function anexosDe(v: unknown): Anexo[] {
  if (!Array.isArray(v)) return [];
  return v.filter((a): a is Anexo =>
    !!a && typeof a === "object" && typeof (a as Anexo).path === "string" && typeof (a as Anexo).name === "string");
}

/** Link que abre o anexo (o servidor confere o acesso e redireciona para uma URL assinada de 5 minutos). */
export const anexoHref = (ticketId: string, a: Anexo) =>
  `/app/ajuda/suporte/anexo?chamado=${ticketId}&arquivo=${encodeURIComponent(a.path)}`;

export function tamanho(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
