/**
 * Regras puras do botão "Instalar o Advogando" (PWA). Sem window nem navigator aqui:
 * o componente cliente (components/app/instalar-app.tsx) lê o navegador num efeito e passa os dados.
 */

export type SituacaoInstalacao = "instalado" | "prompt" | "ios" | "nada";

/**
 * iPhone/iPad (inclusive iPad que se apresenta como Mac: "Macintosh" com tela de toque).
 * No iOS não existe beforeinstallprompt: instala-se por Compartilhar › Adicionar à Tela de Início.
 */
export function ehIOS(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/**
 * O que mostrar:
 * - "instalado": aberto pelo ícone (display-mode standalone) → nada a oferecer;
 * - "prompt": o navegador ofereceu a instalação (beforeinstallprompt) → botão;
 * - "ios": iPhone/iPad fora do app instalado → instrução curta;
 * - "nada": navegador sem instalação disponível (desktop sem suporte, já recusado etc.).
 */
export function situacaoInstalacao(s: { standalone: boolean; temPrompt: boolean; ios: boolean }): SituacaoInstalacao {
  if (s.standalone) return "instalado";
  if (s.temPrompt) return "prompt";
  if (s.ios) return "ios";
  return "nada";
}
