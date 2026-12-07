"use client";
import { useEffect, useState } from "react";
import { Radar, Sparkles, CalendarCheck2, BellRing, Check, ShieldCheck, CreditCard } from "lucide-react";
import { SITE } from "@/lib/site";

/**
 * Painel lateral do cadastro (/comecar): uma demonstração animada, em loop, do que o app faz depois que
 * a conta é criada — captura no DJEN → resumo pela IA → prazo sugerido → aviso no celular.
 * Pausa com o mouse em cima ou com foco; com "reduzir movimento" não troca sozinho (as etapas viram abas).
 * Dados fictícios.
 */
const ETAPAS = [
  { id: "captura", rotulo: "Captura", titulo: "Buscamos suas publicações no DJEN", icone: Radar },
  { id: "resumo", rotulo: "Resumo", titulo: "A IA lê e resume cada uma", icone: Sparkles },
  { id: "prazo", rotulo: "Prazo", titulo: "O prazo vem calculado; você confirma", icone: CalendarCheck2 },
  { id: "aviso", rotulo: "Aviso", titulo: "E você é avisado no celular", icone: BellRing },
] as const;

const DURACAO = 4200;

const PUBLICACOES = [
  { tribunal: "TJSP", processo: "1004512-33.2025.8.26.0100", tipo: "Intimação" },
  { tribunal: "TRT-2", processo: "1000873-10.2025.5.02.0031", tipo: "Despacho" },
  { tribunal: "TJMG", processo: "5012345-77.2025.8.13.0024", tipo: "Sentença" },
];

export function PainelCadastro({ regraTeste }: { regraTeste: string }) {
  const [ativa, setAtiva] = useState(0);
  const [pausado, setPausado] = useState(false);
  const [reduzir, setReduzir] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduzir(mq.matches);
    const on = () => setReduzir(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (pausado || reduzir) return;
    const t = window.setTimeout(() => setAtiva((a) => (a + 1) % ETAPAS.length), DURACAO);
    return () => window.clearTimeout(t);
  }, [ativa, pausado, reduzir]);

  const etapa = ETAPAS[ativa];

  return (
    <div
      className="pc relative flex h-full flex-col"
      onMouseEnter={() => setPausado(true)}
      onMouseLeave={() => setPausado(false)}
      onFocus={() => setPausado(true)}
      onBlur={() => setPausado(false)}
    >
      <p className="overline-rule text-overline text-panel-accent">Depois do cadastro</p>

      {/* Etapas: barra de progresso por etapa, clicável */}
      <div role="tablist" aria-label="Etapas da demonstração" className="mt-8 grid grid-cols-4 gap-2">
        {ETAPAS.map((e, i) => {
          const Icone = e.icone;
          const feita = i < ativa;
          const atual = i === ativa;
          return (
            <button
              key={e.id}
              role="tab"
              type="button"
              aria-selected={atual}
              aria-controls="pc-cena"
              onClick={() => setAtiva(i)}
              className="group text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-panel-accent rounded-sm"
            >
              <span className="block h-1 overflow-hidden rounded-full bg-white/12">
                <span
                  key={`${e.id}-${ativa}`}
                  className={`block h-full rounded-full bg-panel-accent ${atual && !reduzir ? (pausado ? "pc-barra pc-pausa" : "pc-barra") : ""}`}
                  style={{ width: feita || (atual && reduzir) ? "100%" : atual ? undefined : "0%" }}
                />
              </span>
              <span className={`mt-2.5 flex items-center gap-1.5 text-caption transition-colors ${atual ? "text-white" : "text-white/55 group-hover:text-white/80"}`}>
                <Icone className="size-3.5 shrink-0" aria-hidden /> {e.rotulo}
              </span>
            </button>
          );
        })}
      </div>

      <h2 key={`t-${etapa.id}`} className="pc-entra mt-8 font-display text-[1.75rem] leading-tight font-semibold text-white" aria-live="polite">
        {etapa.titulo}
      </h2>

      {/* Palco */}
      <div id="pc-cena" role="tabpanel" aria-label={etapa.titulo} className="relative mt-8 min-h-[19rem] flex-1">
        <div aria-hidden className="pointer-events-none absolute -inset-10 rounded-full bg-[radial-gradient(closest-side,rgb(108_194_170/0.10),transparent)] blur-2xl" />
        <div key={etapa.id} className="relative">
          {etapa.id === "captura" && <CenaCaptura />}
          {etapa.id === "resumo" && <CenaResumo />}
          {etapa.id === "prazo" && <CenaPrazo />}
          {etapa.id === "aviso" && <CenaAviso />}
        </div>
      </div>

      <ul className="mt-10 grid gap-2.5 text-small text-white/80">
        <li className="flex gap-2.5"><CreditCard className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /> {regraTeste}</li>
        <li className="flex gap-2.5"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-panel-accent" aria-hidden /> Sem fidelidade e sem multa. Você confirma cada prazo; a IA só sugere.</li>
      </ul>
      <p className="mt-4 text-caption text-white/45">Demonstração com dados fictícios.</p>

      <style>{`
        .pc-entra { animation: pc-entra .5s cubic-bezier(.2,.8,.2,1) both; }
        .pc-item { animation: pc-entra .5s cubic-bezier(.2,.8,.2,1) both; }
        .pc-barra { animation: pc-barra ${DURACAO}ms linear both; }
        .pc-pausa { animation-play-state: paused; }
        .pc-linha { animation: pc-linha .9s cubic-bezier(.2,.8,.2,1) both; transform-origin: left; }
        .pc-radar { animation: pc-radar 1.8s ease-out infinite; }
        .pc-carimbo { animation: pc-carimbo .52s cubic-bezier(.2,.9,.3,1.1) both; }
        .pc-cai { animation: pc-cai .6s cubic-bezier(.2,.9,.3,1.1) both; }
        .pc-cursor::after { content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 2px; vertical-align: -2px; background: currentColor; animation: pc-pisca 1s steps(1) infinite; }
        @keyframes pc-entra { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        @keyframes pc-barra { from { width: 0%; } to { width: 100%; } }
        @keyframes pc-linha { from { transform: scaleX(0); opacity: .3; } to { transform: scaleX(1); opacity: 1; } }
        @keyframes pc-radar { from { transform: scale(.6); opacity: .7; } to { transform: scale(2.2); opacity: 0; } }
        @keyframes pc-carimbo { 0% { opacity: 0; transform: scale(1.35) rotate(-8deg); } 60% { opacity: 1; transform: scale(.96) rotate(-3deg); } 100% { opacity: 1; transform: scale(1) rotate(-3deg); } }
        @keyframes pc-cai { from { opacity: 0; transform: translateY(-24px) scale(.97); } to { opacity: 1; transform: none; } }
        @keyframes pc-pisca { 50% { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) {
          .pc *, .pc *::after { animation: none !important; }
        }
      `}</style>
    </div>
  );
}

const cartao = "rounded-[14px] border border-white/10 bg-white/[0.05] backdrop-blur-sm";

function CenaCaptura() {
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="relative grid size-10 place-items-center rounded-full bg-panel-accent/15 text-panel-accent">
          <span aria-hidden className="pc-radar absolute inset-0 rounded-full border border-panel-accent/60" />
          <Radar className="size-5" aria-hidden />
        </span>
        <div>
          <p className="text-ui font-medium text-white">OAB SP 123.456</p>
          <p className="text-caption text-white/60">Últimos 30 dias · Diário de Justiça Eletrônico Nacional</p>
        </div>
        <span className="pc-carimbo ml-auto rounded-full bg-panel-accent px-2.5 py-1 text-caption font-semibold text-panel" style={{ animationDelay: "1.6s" }}>
          3 novas
        </span>
      </div>
      <ul className="mt-5 space-y-2.5">
        {PUBLICACOES.map((p, i) => (
          <li key={p.processo} className={`pc-item ${cartao} flex items-center gap-3 px-4 py-3`} style={{ animationDelay: `${300 + i * 380}ms` }}>
            <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[0.6875rem] text-white/80">{p.tribunal}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] text-white/85">{p.processo}</span>
            <span className="text-caption text-panel-accent">{p.tipo}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CenaResumo() {
  const linhas = ["w-[92%]", "w-[78%]", "w-[85%]"];
  return (
    <div className={`${cartao} p-5`}>
      <div className="flex items-center gap-2">
        <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[0.6875rem] text-white/80">TJSP</span>
        <span className="truncate font-mono text-[0.8125rem] text-white/70">1004512-33.2025.8.26.0100</span>
      </div>
      <div className="mt-4 space-y-2" aria-hidden>
        {linhas.map((w, i) => (
          <span key={w} className={`pc-linha block h-2 rounded-full bg-white/10 ${w}`} style={{ animationDelay: `${i * 150}ms` }} />
        ))}
      </div>
      <div className="pc-item mt-5 rounded-[10px] border border-panel-accent/25 bg-panel-accent/[0.08] p-4" style={{ animationDelay: "900ms" }}>
        <p className="flex items-center gap-1.5 text-caption font-semibold text-panel-accent"><Sparkles className="size-3.5" aria-hidden /> Resumo</p>
        <p className="pc-cursor mt-1.5 text-small leading-relaxed text-white/90">
          O juiz intimou o autor para apresentar réplica à contestação. Não há audiência marcada.
        </p>
      </div>
    </div>
  );
}

function CenaPrazo() {
  return (
    <div className={`${cartao} relative p-5`}>
      <p className="text-caption text-white/60">Prazo sugerido</p>
      <div className="mt-2 flex items-end gap-4">
        <p className="font-display text-[3rem] leading-none font-semibold text-white tabular-nums">15</p>
        <p className="pb-1 text-small text-white/75">dias úteis<br />para a réplica</p>
      </div>
      <div className="mt-5 grid grid-cols-7 gap-1.5" aria-hidden>
        {Array.from({ length: 21 }, (_, i) => {
          const fds = i % 7 >= 5;
          const fim = i === 18; // 15º dia útil (a grade começa numa segunda)
          const depois = i > 18;
          return (
            <span
              key={i}
              className={`pc-item grid h-7 place-items-center rounded-md text-[0.6875rem] tabular-nums ${fim ? "bg-panel-accent font-semibold text-panel" : fds || depois ? "bg-white/[0.03] text-white/30" : "bg-white/10 text-white/70"}`}
              style={{ animationDelay: `${i * 45}ms` }}
            >
              {i + 7}
            </span>
          );
        })}
      </div>
      <p className="mt-4 text-caption text-white/60">Fins de semana e feriados forenses fora da conta.</p>
      <span className="pc-carimbo absolute right-4 top-4 flex items-center gap-1 rounded-md border-2 border-panel-accent px-2 py-1 text-caption font-bold tracking-wide text-panel-accent uppercase" style={{ animationDelay: "1.5s" }}>
        <Check className="size-3.5" aria-hidden /> Confirmado
      </span>
    </div>
  );
}

function CenaAviso() {
  return (
    <div className="mx-auto max-w-[19rem]">
      <div className="rounded-[2rem] border border-white/12 bg-black/30 p-2">
        <div className="rounded-[1.6rem] bg-[radial-gradient(120%_80%_at_50%_0%,#2a433c_0%,#1c1e21_60%)] px-3.5 pb-5 pt-5">
          <p className="text-center text-caption text-white/60">terça-feira</p>
          <p className="text-center font-display text-[2.5rem] leading-none font-semibold text-white tabular-nums">08:04</p>
          <div className="pc-cai mt-6 rounded-[14px] bg-white/95 px-3 py-2.5 text-[#18191a] shadow-[0_12px_32px_-8px_rgb(0_0_0/0.5)]" style={{ animationDelay: "350ms" }}>
            <div className="flex items-center gap-2">
              <span aria-hidden className="grid size-5 place-items-center rounded-md bg-[#3a9e86] font-display text-[0.6875rem] font-semibold text-white">A</span>
              <span className="text-[0.6875rem] font-semibold tracking-[0.08em] text-[#4d4d4d] uppercase">{SITE.name}</span>
              <span className="ml-auto text-[0.6875rem] text-[#5c5c5c]">agora</span>
            </div>
            <p className="mt-1 text-[0.8125rem] leading-snug font-semibold">Réplica vence em 3 dias</p>
            <p className="text-[0.75rem] leading-snug text-[#4d4d4d]">Processo 1004512-33 · TJSP</p>
          </div>
          <div className="pc-cai mt-2 rounded-[14px] bg-white/80 px-3 py-2 text-[#18191a]" style={{ animationDelay: "1.1s" }}>
            <p className="text-[0.75rem] leading-snug"><span className="font-semibold">Resumo do dia:</span> 3 publicações, 1 prazo novo</p>
          </div>
        </div>
      </div>
    </div>
  );
}
