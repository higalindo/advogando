"use client";
import { useMemo } from "react";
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
