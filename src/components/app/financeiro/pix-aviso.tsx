import Link from "next/link";
import { Landmark } from "lucide-react";

/**
 * Aviso curto: o Pix das cobranças cai direto na conta do escritório (mesmo conteúdo de Financeiro › Configurações).
 * Usado em A receber e no diálogo de cobrança. Sem chave Pix configurada, aponta para Configurações.
 * Componente sem estado: serve tanto em página do servidor quanto dentro de componente cliente.
 */
export function PixDiretoAviso({ configurado, compacto = false }: { configurado: boolean; compacto?: boolean }) {
  return (
    <p role="note" className={`flex items-start gap-2 rounded-xl border border-line bg-sunken text-ink-2 ${compacto ? "p-2 text-xs" : "p-3 text-sm"}`}>
      <Landmark size={compacto ? 14 : 16} className="mt-0.5 shrink-0 text-brand" aria-hidden />
      <span>
        {configurado
          ? "O Pix das cobranças cai direto na conta do escritório. O Advogando só gera o código copia e cola com o valor; não recebe nem repassa o dinheiro."
          : <>Sem chave Pix configurada, a cobrança vai sem o código copia e cola. <Link href="/app/financeiro/configuracoes" className="btn-link">Configurar o Pix</Link>: o dinheiro cai direto na conta do escritório.</>}
      </span>
    </p>
  );
}
