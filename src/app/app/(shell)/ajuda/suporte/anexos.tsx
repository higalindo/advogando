import { FileText, ImageIcon } from "lucide-react";
import { anexoHref, tamanho, type Anexo } from "./status";

/** Lista de anexos de uma mensagem (abre em nova aba por URL assinada). Usada no app e no admin. */
export function AnexosList({ ticketId, anexos }: { ticketId: string; anexos: Anexo[] }) {
  if (!anexos.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2" aria-label="Anexos">
      {anexos.map((a) => {
        const Icon = a.mime === "application/pdf" ? FileText : ImageIcon;
        return (
          <li key={a.path}>
            <a href={anexoHref(ticketId, a)} target="_blank" rel="noopener noreferrer"
              className="badge max-w-[16rem] border-line bg-sheet px-2.5 py-1 text-xs hover:bg-sunken">
              <Icon size={13} aria-hidden />
              <span className="truncate" title={a.name}>{a.name}</span>
              {tamanho(a.size) && <span className="shrink-0 font-mono text-muted">{tamanho(a.size)}</span>}
              <span className="sr-only"> (abre em nova aba)</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
