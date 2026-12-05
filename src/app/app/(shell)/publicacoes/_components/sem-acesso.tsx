import Link from "next/link";
import { Lock } from "lucide-react";

/** Tela de "sem acesso" para quem não tem a permissão de leitura (pub.ver, cliente.ver). */
export function SemAcesso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div role="status" className="card mx-auto max-w-xl border-dashed px-6 py-12 text-center text-body">
      <Lock size={26} aria-hidden className="mx-auto text-muted" />
      <h1 className="mt-3 text-heading text-ink">{titulo}</h1>
      <p className="mt-1 text-ink-2">{texto}</p>
      <Link href="/app/hoje" className="btn-ghost mt-4">Voltar para o Hoje</Link>
    </div>
  );
}
