// Tipos de nucleo.js, só para o TypeScript do painel (testes). Não vai no pacote da extensão.
export const PAINEL: string;
export const TEXTO_MIN: number;
export const TEXTO_MAX: number;
export const PDF_MAX_BYTES: number;
export const VALIDADE_MS: number;
export const FONTES: { v: string; label: string }[];
export function ehFonte(v: unknown): boolean;
export function detectarFonte(url: string): string;
export function ehJusBr(url: string): boolean;
export function limparTexto(texto: unknown): string;
export function digitos(s: unknown): string;
export function cnjValido(numero: unknown): boolean;
export function mascaraCNJ(numero: string): string;
export function numerosNoTexto(texto: unknown): string[];
export type Envio = { versao: 1; tipo: "texto" | "pdf"; texto?: string; pdf?: { nome: string; base64: string }; fonte: string; numero: string; pagina: string; criadoEm: number };
export function montarEnvio(
  e: { tipo: "texto" | "pdf"; texto?: string; pdf?: { nome?: string; base64: string }; fonte?: string; numero?: string; pagina?: string },
  agora?: number,
): { ok: true; dados: Envio; erro?: undefined } | { ok: false; erro: string; dados?: undefined };
export function paginaSegura(url: unknown): string;
export function nomeDePdf(nome: unknown): string;
export function envioValido(d: unknown, agora?: number): boolean;
export function urlDoProcesso(numero: string, cadastrar?: boolean): string;
