"use client";
import { useEffect, useRef, useState } from "react";

/** Capítulos do vídeo "Um dia com o Advogando" (início em segundos, tirado da linha do tempo da narração). */
const CAPITULOS = [
  { titulo: "Publicações", ini: 9.6 },
  { titulo: "Prazo", ini: 35.7 },
  { titulo: "Agenda", ini: 64.8 },
  { titulo: "Board", ini: 88.7 },
  { titulo: "Ficha do processo", ini: 108.2 },
  { titulo: "Celular", ini: 129.5 },
  { titulo: "Extensão do Chrome", ini: 157.1 },
  { titulo: "Financeiro", ini: 189.3 },
] as const;
const DURACAO = 221;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Vídeo da landing com os capítulos embaixo (só a partir de md; no celular fica só o vídeo): clicar num capítulo pula para ele, e a barra segmentada mostra
 * onde o vídeo está. As legendas já vêm gravadas na imagem; a faixa de legendas serve a leitores de tela e tradutores.
 */
export function VideoTour() {
  const ref = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(DURACAO);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const tempo = () => setT(v.currentTime);
    const meta = () => { if (Number.isFinite(v.duration) && v.duration > 0) setDur(v.duration); };
    v.addEventListener("timeupdate", tempo);
    v.addEventListener("seeked", tempo);
    v.addEventListener("loadedmetadata", meta);
    meta();
    return () => { v.removeEventListener("timeupdate", tempo); v.removeEventListener("seeked", tempo); v.removeEventListener("loadedmetadata", meta); };
  }, []);

  const ir = (s: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = s;
    setT(s);
    void v.play().catch(() => {});
  };
  const fimDe = (i: number) => (i + 1 < CAPITULOS.length ? CAPITULOS[i + 1].ini : dur);
  let atual = -1;
  if (t > 0) CAPITULOS.forEach((c, i) => { if (t >= c.ini - 0.05) atual = i; });

  return (
    <div className="mx-auto w-full max-w-[1120px]">
      <div className="overflow-hidden rounded-[20px] border border-line bg-sheet shadow-landing">
        <video
          ref={ref}
          className="block aspect-video w-full bg-canvas"
          controls
          playsInline
          preload="metadata"
          poster="/video/um-dia-com-o-advogando.jpg"
          aria-label="Vídeo: um dia com o Advogando, do começo ao fim. Telas reais, dados fictícios."
        >
          <source src="/video/um-dia-com-o-advogando.mp4" type="video/mp4" />
          <track kind="captions" src="/video/um-dia-com-o-advogando.vtt" srcLang="pt-BR" label="Português" />
        </video>
      </div>

      {/* Linha do tempo por capítulo */}
      <div className="mt-4 hidden gap-1 md:flex" aria-hidden>
        {CAPITULOS.map((c, i) => {
          const fim = fimDe(i);
          const p = Math.min(1, Math.max(0, (t - c.ini) / (fim - c.ini)));
          return (
            <button key={c.titulo} type="button" tabIndex={-1} onClick={() => ir(c.ini)} className="group h-3 py-1" style={{ flexGrow: fim - c.ini }}>
              <span className="block h-1 overflow-hidden rounded-full bg-sunken transition-[height] group-hover:h-1.5">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${p * 100}%` }} />
              </span>
            </button>
          );
        })}
      </div>

      <nav aria-label="Capítulos do vídeo" className="mt-4 hidden md:block">
        <ol className="grid grid-cols-4 gap-2">
          {CAPITULOS.map((c, i) => {
            const ativo = i === atual;
            return (
              <li key={c.titulo}>
                <button
                  type="button"
                  onClick={() => ir(c.ini)}
                  aria-current={ativo ? "true" : undefined}
                  className={`flex w-full items-baseline gap-3 rounded-[14px] border px-4 py-3 text-left transition-colors ${ativo ? "border-brand-100 bg-brand-50" : "border-line bg-sheet hover:bg-sunken"}`}
                >
                  <span className={`font-mono text-xs ${ativo ? "text-brand-700" : "text-muted"}`}>{String(i + 1).padStart(2, "0")}</span>
                  <span className="min-w-0 flex-1 text-[0.9375rem] font-medium text-ink">{c.titulo}</span>
                  <span className="font-mono text-xs text-muted">{mmss(c.ini)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
