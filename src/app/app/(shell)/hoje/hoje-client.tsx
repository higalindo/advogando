"use client";
/**
 * Peças de cliente do Hoje: botão da visita guiada e atualização automática (Supabase Realtime).
 */
import { useRouter } from "@/lib/nav-painel";
import { useEffect, useRef } from "react";
import { Compass } from "lucide-react";
import { startTour } from "@/lib/use-hotkeys";
import { createClient } from "@/lib/supabase/client";

/** Abre a visita de 1 minuto (o componente Tour do shell escuta o evento). */
export function VisitaButton({ className = "btn-ghost" }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => startTour()}>
      <Compass size={15} aria-hidden />Ver como funciona
    </button>
  );
}

/**
 * Atualiza o Hoje sozinho quando um prazo ou compromisso do escritório muda (outro membro confirmou,
 * a captura trouxe prazo novo etc.). Junta várias mudanças numa atualização só e espera a aba ficar
 * visível. Ao voltar para a aba depois de alguns minutos, atualiza também (cobre publicações novas).
 * Sem Realtime habilitado no banco, só a parte de "voltar para a aba" funciona.
 */
export function HojeAoVivo({ officeId }: { officeId: string }) {
  const router = useRouter();
  const pendente = useRef(false);
  const ultima = useRef(Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const atualizar = () => {
      if (document.visibilityState !== "visible") { pendente.current = true; return; }
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        pendente.current = false;
        ultima.current = Date.now();
        router.refresh();
      }, 2000);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (pendente.current || Date.now() - ultima.current > 5 * 60_000) atualizar();
    };
    document.addEventListener("visibilitychange", onVisible);

    let supabase: ReturnType<typeof createClient> | null = null;
    let canal: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    try {
      supabase = createClient();
      canal = supabase.channel(`hoje:${officeId}`);
      for (const table of ["deadlines", "events"]) {
        canal.on("postgres_changes", { event: "*", schema: "public", table, filter: `office_id=eq.${officeId}` }, atualizar);
      }
      canal.subscribe();
    } catch {
      /* sem Realtime: segue só com o "voltar para a aba" */
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
      if (supabase && canal) supabase.removeChannel(canal).catch(() => {});
    };
  }, [officeId, router]);

  return null;
}
