import type { Metadata } from "next";
import Link from "@/components/link";

export const metadata: Metadata = { title: "Não encontrado", robots: { index: false, follow: false } };

/**
 * 404 dentro do app (processo, publicação, recibo… inexistente ou de outro escritório).
 * Substitui a 404 do site público para quem já está logado: leva de volta às telas do app.
 */
export default function AppNotFound() {
  return (
    <main id="conteudo" className="mx-auto max-w-2xl px-4 py-20 text-center">
      <p className="eyebrow">Erro 404</p>
      <h1 className="mt-3 font-display text-4xl">Não encontramos esta página</h1>
      <p className="mx-auto mt-3 max-w-lg text-ink-2">
        O item pode ter sido excluído, o endereço pode estar incompleto ou ele pertence a outro escritório.
      </p>
      <ul className="mt-8 grid gap-3 text-left sm:grid-cols-2">
        {[
          { href: "/app/hoje", t: "Hoje", d: "Prazos e publicações que pedem você." },
          { href: "/app/processos", t: "Processos", d: "Todos os processos do escritório." },
          { href: "/app/publicacoes", t: "Publicações", d: "Comunicações do DJEN." },
          { href: "/app/clientes", t: "Clientes", d: "Cadastro de clientes." },
        ].map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="card block h-full p-4 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand">
              <span className="font-semibold">{l.t}</span>
              <span className="mt-1 block text-sm text-ink-2">{l.d}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-8"><Link href="/app/hoje" className="btn-primary">Voltar para o Hoje</Link></div>
    </main>
  );
}
