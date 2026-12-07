"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

/** Mesmo espaço que a moldura ocupa (celular em tela estreita, janela de navegador nas demais), para a página não pular. */
const RESERVA = "mx-auto w-full max-w-[406px] h-[min(196vw,796px)] rounded-[20px] border border-line bg-sheet md:h-auto md:max-w-[1120px] md:aspect-[1120/700]";

const DemoLocal = dynamic(() => import("./demo-local"), {
  ssr: false,
  loading: () => <div className={`${RESERVA} animate-pulse`} aria-hidden />,
});

/**
 * Demonstração navegável na página inicial. O código das telas é grande, então só é baixado quando a seção
 * está chegando à tela (ou assim que a pessoa clica em "Ver demonstração", que rola até aqui).
 */
export function DemoSobDemanda() {
  const alvo = useRef<HTMLDivElement>(null);
  const [carregar, setCarregar] = useState(false);
  useEffect(() => {
    const el = alvo.current;
    if (!el || carregar) return;
    if (!("IntersectionObserver" in window)) { setCarregar(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setCarregar(true); }, { rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [carregar]);
  return (
    <div ref={alvo}>
      {carregar ? <DemoLocal /> : (
        <div className={`${RESERVA} grid place-items-center`}>
          <button type="button" className="btn-ghost" onClick={() => setCarregar(true)}>Abrir a demonstração</button>
        </div>
      )}
    </div>
  );
}
