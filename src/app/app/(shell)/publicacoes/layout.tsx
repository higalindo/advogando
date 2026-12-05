import type { ReactNode } from "react";
import { Toaster } from "./_components/toast";

/**
 * O aviso com "Desfazer" fica no layout: ele sobrevive à navegação entre a lista e o detalhe
 * (ex.: "A" marca como lida e já abre a próxima; o Desfazer continua na tela).
 */
export default function PublicacoesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  );
}
