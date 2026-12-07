import Link from "@/components/link";
import { TriangleAlert } from "lucide-react";
import { saudeDjen, horaBR } from "./djen-saude";

/**
 * Faixa de aviso quando a leitura do DJEN está atrasada ou fora do ar (fonte nacional, não por escritório).
 * Componente de servidor para Hoje e Publicações: `<DjenAviso />`. Sem problema, não desenha nada.
 */
export async function DjenAviso({ className = "" }: { className?: string }) {
  const s = await saudeDjen();
  if (s.estado === "ok" || s.estado === "sem_dados" || s.estado === "instavel") return null;
  const ultima = horaBR(s.ultimaOkEm);
  const texto = s.estado === "fora"
    ? "O DJEN não respondeu na última conferência. Publicações novas podem demorar a chegar; tentamos de novo ao longo do dia."
    : "A leitura do DJEN está atrasada. Publicações novas podem demorar a chegar.";
  return (
    <div role="status" className={`flex items-start gap-2.5 rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-sm text-ink ${className}`}>
      <TriangleAlert size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-warn" aria-hidden />
      <p className="min-w-0 flex-1">
        {texto}{ultima ? ` Última leitura completa às ${ultima}.` : ""}{" "}
        <Link href="/app/escritorio?aba=captura" className="font-semibold underline">Ver a captura</Link>
      </p>
    </div>
  );
}
