import Link from "@/components/link";
import { entePublico } from "@/lib/lembretes";

/**
 * Selo "Prazo em dobro?" nos prazos sugeridos: aparece quando um destinatário da publicação parece
 * ente público (Fazenda, União, Estado, Município, INSS, autarquia, MP, Defensoria) e o prazo não foi
 * marcado em dobro. Só levanta a dúvida: quem decide é a pessoa, em "Ajustar o prazo" (no link).
 * Sem estado: serve em páginas de servidor e de cliente.
 */
export function DobroDuvida({ destinatarios, partes, emDobro, href }: {
  destinatarios?: unknown; partes?: unknown; emDobro?: boolean | null; href: string;
}) {
  if (emDobro) return null;
  const ente = entePublico(destinatarios, partes);
  if (!ente) return null;
  const dica = `Entre os destinatários há ${ente}. Fazenda Pública, autarquias, MP e Defensoria podem ter prazo em dobro. Confira para quem o prazo corre e, se for o caso, use "Ajustar o prazo".`;
  return (
    <Link href={href} scroll={false} title={dica} className="badge border-warn/40 bg-warn-50 text-ink hover:underline">
      Prazo em dobro?<span className="sr-only">. {dica}</span>
    </Link>
  );
}
