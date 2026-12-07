"use client";
import { useCallback, useMemo } from "react";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { usePathname, useRouter as useNextRouter } from "next/navigation";
import { caminhoInterno, caminhoPublico } from "@/lib/dominio";

/** Caminho atual na forma interna ("/app/hoje"), mesmo com o endereço público sem o prefixo ("/hoje"). */
export function usePainelPath(): string {
  return caminhoInterno(usePathname() ?? "");
}

/** useRouter que aceita a rota interna ("/app/...") e navega para o endereço público, sem redirecionamento. */
export function useRouter() {
  const r = useNextRouter();
  return useMemo(() => ({
    ...r,
    push: ((href, opts) => r.push(caminhoPublico(href), opts)) as typeof r.push,
    replace: ((href, opts) => r.replace(caminhoPublico(href), opts)) as typeof r.replace,
    prefetch: ((href, opts) => r.prefetch(caminhoPublico(href), opts)) as typeof r.prefetch,
  }), [r]);
}

const precarregados = new Map<string, number>();

/**
 * Adianta o carregamento completo de uma tela quando a pessoa aponta para a opção (menu Novo, busca):
 * no clique a tela já está pronta, em vez de começar a carregar só ali. Cada destino é pedido no máximo
 * uma vez a cada 4 minutos (o Next guarda o resultado por 5).
 */
export function usePrecarregar() {
  const r = useNextRouter();
  return useCallback((href: string | undefined | null) => {
    if (!href || !href.startsWith("/")) return;
    const alvo = caminhoPublico(href.split("#")[0]);
    const agora = Date.now();
    if (agora - (precarregados.get(alvo) ?? 0) < 240_000) return;
    precarregados.set(alvo, agora);
    try { r.prefetch(alvo, { kind: PrefetchKind.FULL }); } catch { /* sem pré-carga: o clique carrega normalmente */ }
  }, [r]);
}
