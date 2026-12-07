import Link from "@/components/link";
import { Escudo } from "@/components/illustrations";

/** Tela de "sem acesso" para quem não tem a permissão de leitura (pub.ver, cliente.ver). */
export function SemAcesso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div role="status" className="card mx-auto max-w-xl px-6 py-12 text-center text-body">
      <Escudo size={132} className="mx-auto text-ink-2" />
      <h1 className="mt-4 text-title-3 text-ink">{titulo}</h1>
      <p className="mx-auto mt-1 max-w-[48ch] text-ink-2">{texto}</p>
      <Link href="/app/hoje" className="btn-ghost mt-5">Voltar para o Hoje</Link>
    </div>
  );
}
