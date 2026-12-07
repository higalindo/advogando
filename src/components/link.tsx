import NextLink from "next/link";
import type { ComponentProps } from "react";
import { caminhoPublico } from "@/lib/dominio";

/**
 * Link do projeto: o código escreve a rota interna ("/app/hoje") e o endereço sai sem o prefixo ("/hoje").
 * Sem isto o link funcionaria do mesmo jeito, mas passando por um redirecionamento a cada clique.
 */
export default function Link({ href, ...resto }: ComponentProps<typeof NextLink>) {
  return <NextLink href={typeof href === "string" ? caminhoPublico(href) : href} {...resto} />;
}
