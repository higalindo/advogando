"use client";
import Link from "@/components/link";
import { BellRing } from "lucide-react";
import { appUrl } from "@/lib/site";
import { QrCode } from "@/app/app/(shell)/hoje/qr";
import { CopiarLink } from "@/app/app/(shell)/hoje/copiar-link";

/**
 * "Receber os avisos no celular": QR do endereço do app, o endereço para digitar e o passo a passo
 * de Android e iPhone. Usado dentro da gaveta de Primeiros passos ("Ver como instalar").
 * O QR é gerado aqui mesmo (hoje/qr.tsx é puro, sem dependência de servidor).
 */
export function InstalarPainel({ onDone }: { onDone?: () => void }) {
  const url = appUrl("/app/hoje");
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start sm:gap-5">
        <QrCode text={url} label={`Código QR com o endereço ${url}`} className="size-36 shrink-0 rounded-lg border border-line" />
        <div className="min-w-0 text-small text-ink-2">
          <p>Aponte a câmera do celular para o código. Ele abre o Advogando no navegador do telefone.</p>
          <p className="mt-2 text-muted">Ou digite no celular:</p>
          <p className="mono mt-0.5 break-all text-ink">{url.replace(/^https?:\/\//, "")}</p>
        </div>
      </div>
      <CopiarLink url={url} />
      <div className="grid gap-4 sm:grid-cols-2">
        <section aria-label="Android">
          <h3 className="text-overline text-ink-2">No Android</h3>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-small text-ink-2">
            <li>Abra o endereço no Chrome e entre na sua conta.</li>
            <li>Toque nos três pontos e escolha “Instalar app”.</li>
            <li>Na tela Avisos, toque em “Ativar avisos neste aparelho”.</li>
          </ol>
        </section>
        <section aria-label="iPhone">
          <h3 className="text-overline text-ink-2">No iPhone</h3>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-small text-ink-2">
            <li>Abra o endereço no Safari.</li>
            <li>Toque em Compartilhar e depois em “Adicionar à Tela de Início”.</li>
            <li>Abra pelo ícone novo e entre de novo na sua conta.</li>
            <li>Na tela Avisos, toque em “Ativar avisos neste aparelho”.</li>
          </ol>
        </section>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Link href="/app/notificacoes?aba=preferencias" onClick={onDone} className="btn-ghost"><BellRing size={15} aria-hidden />Ativar avisos neste aparelho</Link>
        <Link href="/app/ajuda#celular" onClick={onDone} className="btn-link self-center text-small">Mais detalhes na Ajuda</Link>
      </div>
    </div>
  );
}
