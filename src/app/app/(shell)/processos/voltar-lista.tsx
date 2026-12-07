"use client";

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import Link from "@/components/link";

/**
 * Ida e volta entre a lista e a ficha do processo sem perder filtros, ordenação e página.
 * Vale só para o fluxo lista > ficha > lista: quando a pessoa clica num processo da lista, a lista guarda
 * no sessionStorage (só desta aba do navegador) o próprio endereço, para qual ficha foi, de quem é e a hora.
 * A ficha só usa o valor se for a mesma ficha, a mesma pessoa no mesmo escritório e dentro da validade;
 * em qualquer outro caso (chegou por Hoje, busca, Agenda, notificação, outra conta) o link vai para a lista pura.
 * Ao voltar para a lista o valor é apagado.
 */
const CHAVE = "advogando:processos:lista";
const LISTA = "/app/processos";
const VALIDADE_MS = 60 * 60 * 1000;

type Guardado = { d: string; q: string; p: string; t: number };

/** Só aceita a própria lista (com ou sem query): nunca outro caminho, nem endereço externo. */
const ehLista = (v: unknown): v is string => typeof v === "string" && (v === LISTA || v.startsWith(LISTA + "?"));

const apagar = () => { try { sessionStorage.removeItem(CHAVE); } catch { /* armazenamento bloqueado */ } };

/**
 * Id do processo de um link de ficha, ou null se o link não for de ficha. O endereço público sai sem o
 * prefixo "/app" (/processos/<id>), então os dois formatos valem.
 */
function fichaDoLink(a: HTMLAnchorElement): string | null {
  try {
    const u = new URL(a.href, window.location.href);
    if (u.origin !== window.location.origin) return null;
    return /^(?:\/app)?\/processos\/([^/]+)$/.exec(u.pathname)?.[1] ?? null;
  } catch { return null; }
}

/**
 * Na lista: ao chegar, apaga o que estava guardado (a volta já aconteceu, ou o valor é de outra visita);
 * ao clicar num processo, guarda o endereço atual (montado no servidor, já sem os parâmetros que abrem modais).
 * `dono` identifica a pessoa e o escritório, para o valor não servir a outra conta na mesma aba.
 */
export function GuardarLista({ destino, dono }: { destino: string; dono: string }) {
  useEffect(() => { apagar(); }, []);
  useEffect(() => {
    if (!ehLista(destino)) return;
    const aoClicar = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      const p = a ? fichaDoLink(a) : null;
      if (!p) return;
      const v: Guardado = { d: destino, q: dono, p, t: Date.now() };
      try { sessionStorage.setItem(CHAVE, JSON.stringify(v)); } catch { /* armazenamento bloqueado: o link volta para a lista pura */ }
    };
    document.addEventListener("click", aoClicar, true);
    return () => document.removeEventListener("click", aoClicar, true);
  }, [destino, dono]);
  return null;
}

/** Na ficha: link "Processos" que, depois de montar, aponta para a lista como a pessoa deixou, se ela veio de lá. */
export function VoltarLista({ dono, processoId }: { dono: string; processoId: string }) {
  const [href, setHref] = useState(LISTA);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CHAVE);
      if (!raw) return;
      let v: Partial<Guardado> | null = null;
      try { v = JSON.parse(raw) as Partial<Guardado>; } catch { /* formato antigo ou inválido */ }
      const idade = v && typeof v.t === "number" ? Date.now() - v.t : -1;
      // De outra conta, vencido ou ilegível: apaga, para o termo de busca não ficar guardado à toa.
      if (!v || typeof v !== "object" || v.q !== dono || idade < 0 || idade > VALIDADE_MS || !ehLista(v.d)) { apagar(); return; }
      // De outra ficha: a pessoa não veio da lista para cá; fica na lista pura.
      if (v.p === processoId) setHref(v.d);
    } catch { /* fica na lista pura */ }
  }, [dono, processoId]);
  return (
    <Link href={href} className="btn-link inline-flex items-center gap-1 text-ink-2 max-sm:min-h-10">
      <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />Processos
    </Link>
  );
}
