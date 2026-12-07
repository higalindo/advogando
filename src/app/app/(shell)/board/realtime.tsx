"use client";
import { useEffect } from "react";
import { useRouter } from "@/lib/nav-painel";
import { createClient } from "@/lib/supabase/client";

const TABELAS = ["tasks", "deadlines", "processes"] as const;

/**
 * Atualiza o Board quando outra pessoa da equipe mexe em tarefas, prazos ou processos (Supabase Realtime,
 * que respeita o RLS). Agrupa mudanças próximas, não atualiza no meio de um arraste e, com a aba escondida,
 * deixa para quando a pessoa voltar. O estado local (formulários abertos) é preservado pelo router.refresh().
 */
export function BoardRealtime({ officeId }: { officeId: string }) {
  const router = useRouter();

  useEffect(() => {
    const sb = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendente = false;

    const atualizar = () => {
      if (document.visibilityState !== "visible" || document.body.dataset.boardArrastando === "1") { pendente = true; return; }
      pendente = false;
      router.refresh();
    };
    const agendar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(atualizar, 1_200);
    };

    const canal = sb.channel(`board:${officeId}`);
    for (const table of TABELAS) {
      canal.on("postgres_changes", { event: "*", schema: "public", table, filter: `office_id=eq.${officeId}` }, agendar);
    }
    canal.subscribe();

    const aoVoltar = () => { if (pendente) agendar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("dragend", aoVoltar);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("dragend", aoVoltar);
      void sb.removeChannel(canal);
    };
  }, [officeId, router]);

  return null;
}
