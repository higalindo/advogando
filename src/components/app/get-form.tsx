"use client";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/nav-painel";
import type { ReactNode } from "react";

/**
 * Formulário de filtros (GET) que não leva campos vazios para a URL (evita "resp=&proc=").
 * Navega no cliente; sem JavaScript, funciona como um form GET comum.
 * A key segue a query atual: campos não controlados (defaultValue) se atualizam quando a URL muda por outro link
 * (ex.: "Só os meus" na agenda), senão "Aplicar" mandaria o valor antigo.
 */
export function GetForm({ action, className, children, ariaLabel }: { action: string; className?: string; children: ReactNode; ariaLabel?: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  return (
    <form key={sp.toString()} action={action} method="get" className={className} aria-label={ariaLabel}
      onSubmit={(e) => {
        if (!action.startsWith("/")) return; // só caminhos internos
        e.preventDefault();
        const p = new URLSearchParams();
        for (const [k, v] of new FormData(e.currentTarget)) {
          if (typeof v === "string" && v !== "") p.append(k, v);
        }
        const qs = p.toString();
        router.push(qs ? `${action}?${qs}` : action);
      }}>
      {children}
    </form>
  );
}
