"use client";
import { useEffect } from "react";
import { track } from "@/components/tracking";
import { LEAD_GOOGLE_KEY } from "@/lib/cadastro";

/**
 * Conta nova criada pelo Google em /comecar: o "Lead" sai aqui, na primeira tela do cadastro (uma vez só).
 * Quem já tinha conta e usou o botão do Google para entrar vai direto ao app e não conta como lead.
 */
export function RastreioLead() {
  useEffect(() => {
    try {
      if (localStorage.getItem(LEAD_GOOGLE_KEY)) { localStorage.removeItem(LEAD_GOOGLE_KEY); track("Lead", { method: "google" }); }
    } catch { /* ok */ }
  }, []);
  return null;
}
