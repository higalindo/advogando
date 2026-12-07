"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check } from "lucide-react";
import { desfazerMarcacao } from "@/app/app/_actions/publicacoes";
import { mostrarToast } from "../publicacoes/_components/toast";
import { marcarLidaDaFila } from "./marcar-lida-acao";

/**
 * Item da fila "Para ler e decidir" com "Marcar como lida" sem abrir a publicação.
 * Mesma ação, permissão ("pub.triar") e Desfazer da lista de Publicações (LidaRapida em
 * ../publicacoes/_components/status-button.tsx): a publicação vai para "Lidas", nada é descartado.
 * O item some na hora; se a ação falhar, volta e o aviso mostra o motivo. O botão fica fora do link
 * do cartão (botão dentro de link não é válido). O aviso aparece no <Toaster /> montado na página.
 * A fila pode estar desatualizada: se a publicação já não está em "Para ler" (alguém a tratou), nada é
 * gravado e o item só sai da fila (marcarLidaDaFila).
 * Foco: ao sumir, o foco vai para o item vizinho (ou para o título da seção); no erro, volta ao botão.
 */
export function ItemLer({ id, titulo, podeMarcar, children }: { id: string; titulo: string; podeMarcar: boolean; children: ReactNode }) {
  const router = useRouter();
  const [oculto, setOculto] = useState(false);
  const [pending, start] = useTransition();
  const item = useRef<HTMLLIElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  /** O foco estava neste item quando ele sumiu: se a ação falhar e o item voltar, o foco volta ao botão. */
  const devolverFoco = useRef(false);

  useEffect(() => {
    if (oculto || !devolverFoco.current) return;
    devolverFoco.current = false;
    // só devolve se o foco ainda está onde foi deixado (vizinho, título) ou se perdeu; não rouba de outro controle
    const a = document.activeElement;
    if (!a || a === document.body || a.closest("#h-ler, [data-item-ler]")) botao.current?.focus();
  }, [oculto]);

  /** Antes de desmontar o item com o foco dentro: leva o foco ao vizinho (link do próximo, senão do anterior) ou ao título da seção. */
  const passarFoco = () => {
    const li = item.current;
    if (!li || !li.contains(document.activeElement)) return;
    devolverFoco.current = true;
    const vizinho = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector<HTMLElement>("a[href], button:not([disabled])");
    if (vizinho) { vizinho.focus(); return; }
    const h = document.getElementById("h-ler");
    if (h) { if (!h.hasAttribute("tabindex")) h.tabIndex = -1; h.focus(); }
  };

  const marcar = () => {
    passarFoco();
    setOculto(true);
    start(async () => {
      let r: Awaited<ReturnType<typeof marcarLidaDaFila>>;
      try { r = await marcarLidaDaFila(id); } catch { r = { ok: false, error: "Não foi possível marcar. Confira a conexão e tente de novo." }; }
      if (!r.ok) {
        if ("jaTratada" in r) {
          // outra pessoa já tratou: a decisão dela fica; o item continua fora e a fila vem atualizada do servidor
          devolverFoco.current = false;
          mostrarToast({ texto: r.error });
          router.refresh();
          return;
        }
        setOculto(false);
        mostrarToast({ texto: r.error, tom: "erro" });
        return;
      }
      devolverFoco.current = false;
      const { anterior, prazosDescartados } = r;
      mostrarToast({
        texto: "Marcada como lida.",
        ...(anterior !== "lida" ? {
          desfazer: async () => {
            const u = await desfazerMarcacao(id, anterior, prazosDescartados);
            if (u.ok) setOculto(false);
            mostrarToast(u.ok ? { texto: "Desfeito." } : { texto: u.error, tom: "erro" });
            router.refresh();
          },
        } : {}),
      });
      // contadores do cabeçalho, da seção e a ordem da visão rápida (j/k) vêm do servidor
      router.refresh();
    });
  };

  if (oculto) return null;
  return (
    <li ref={item} data-item-ler className="flex items-start">
      <div className="min-w-0 flex-1">{children}</div>
      {podeMarcar && (
        <button ref={botao} type="button" disabled={pending} aria-label={`Marcar como lida: ${titulo}`} title="Marcar como lida"
          className="btn-ghost mr-2 mt-3 size-10 shrink-0 p-0 sm:mr-3" onClick={marcar}>
          <Check size={18} strokeWidth={1.5} aria-hidden />
        </button>
      )}
    </li>
  );
}
