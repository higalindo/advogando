"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { calcularPrazo, fmtBR, type Contagem, type Holiday } from "@/lib/prazos";
import { FERIADOS_NACIONAIS, FERIADOS_JF } from "@/lib/feriados-nacionais";
import { PrazoExplicacao } from "@/components/prazo-explicacao";

/** Hoje no fuso de Brasília, em AAAA-MM-DD (evita "amanhã" depois das 21h). */
function hojeBrasilia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), em UTC. */
function pascoa(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}
const shift = (d: Date, n: number) => iso(new Date(d.getTime() + n * 86_400_000));

/** Feriados gerados por regra, para anos fora da tabela fixa. */
function feriadosDoAno(y: number, federal: boolean): Holiday[] {
  const p = pascoa(y);
  const nac: [string, string][] = [
    [`${y}-01-01`, "Confraternização Universal"], [shift(p, -48), "Carnaval"], [shift(p, -47), "Carnaval"],
    [shift(p, -2), "Sexta-feira da Paixão"], [`${y}-04-21`, "Tiradentes"], [`${y}-05-01`, "Dia do Trabalho"],
    [shift(p, 60), "Corpus Christi"], [`${y}-09-07`, "Independência"], [`${y}-10-12`, "N. Sra. Aparecida"],
    [`${y}-11-02`, "Finados"], [`${y}-11-15`, "Proclamação da República"], [`${y}-11-20`, "Consciência Negra"], [`${y}-12-25`, "Natal"],
  ];
  const jf: [string, string][] = federal ? [
    [shift(p, -4), "Semana Santa (Lei 5.010/66)"], [shift(p, -3), "Semana Santa (Lei 5.010/66)"],
    [`${y}-08-11`, "Lei 5.010/66"], [`${y}-11-01`, "Todos os Santos (Lei 5.010/66)"], [`${y}-12-08`, "Dia da Justiça (Lei 5.010/66)"],
  ] : [];
  return [
    ...nac.map(([day, name]) => ({ day, name, scope: "NACIONAL" })),
    ...jf.map(([day, name]) => ({ day, name, scope: "JF" })),
  ];
}

const ANOS_TABELA = new Set(FERIADOS_NACIONAIS.map((h) => h.day.slice(0, 4)));

function feriadosPara(dataISO: string, federal: boolean): { holidays: Holiday[]; gerados: boolean } {
  const base = federal ? [...FERIADOS_NACIONAIS, ...FERIADOS_JF] : [...FERIADOS_NACIONAIS];
  const y = Number(dataISO.slice(0, 4));
  let gerados = false;
  // O prazo pode atravessar até 2 viradas de ano (prazo máximo de 365 dias + recesso)
  for (const ano of [y, y + 1, y + 2]) {
    if (!ANOS_TABELA.has(String(ano))) { base.push(...feriadosDoAno(ano, federal)); if (ano === y) gerados = true; }
  }
  const seen = new Set<string>();
  return { holidays: base.filter((h) => (seen.has(h.day) ? false : (seen.add(h.day), true))), gerados };
}

export function Calculadora() {
  const [data, setData] = useState("");
  const [dias, setDias] = useState(15);
  const [contagem, setContagem] = useState<Contagem>("uteis");
  const [dobro, setDobro] = useState(false);
  const [federal, setFederal] = useState(false);
  const [reuPreso, setReuPreso] = useState(false);

  // Data de hoje só no navegador: a página é estática e o servidor não sabe o "hoje" do visitante
  const [montado, setMontado] = useState(false);
  useEffect(() => { setData((d) => d || hojeBrasilia()); setMontado(true); }, []);

  const calc = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !Number.isInteger(dias) || dias < 1 || dias > 365) return null;
    const y = Number(data.slice(0, 4));
    if (y < 2000 || y > 2100) return null;
    const { holidays, gerados } = feriadosPara(data, federal);
    return { r: calcularPrazo({ dataDisponibilizacao: data, dias, contagem, emDobro: dobro, reuPreso, holidays }), gerados };
  }, [data, dias, contagem, dobro, federal, reuPreso]);
  const r = calc?.r;
  // Por que não há resultado (mensagem específica para cada caso).
  const anoData = Number(data.slice(0, 4));
  const motivo = !montado ? "Carregando a data de hoje…"
    : !/^\d{4}-\d{2}-\d{2}$/.test(data) ? "Informe a data de disponibilização."
      : anoData < 2000 || anoData > 2100 ? "Use uma data entre 2000 e 2100."
        : !Number.isFinite(dias) ? "Informe o prazo em dias."
          : !Number.isInteger(dias) ? "Use um número inteiro de dias, sem vírgula (ex.: 15)."
            : "O prazo vai de 1 a 365 dias.";

  const radioCls = (on: boolean) =>
    `cursor-pointer rounded-lg border px-3 py-2.5 text-small leading-snug transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${on ? "border-brand bg-brand-50 font-semibold text-brand-700" : "border-line-strong/50 text-ink-2 hover:bg-sunken"}`;

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <form className="space-y-5 self-start rounded-[14px] border border-line bg-sheet p-6 shadow-sheet" onSubmit={(e) => e.preventDefault()} aria-label="Dados do prazo">
        <p className="overline-rule text-overline text-muted">Dados do prazo</p>
        <div>
          <label className="label" htmlFor="disp">Data de disponibilização no DJEN</label>
          <input id="disp" type="date" className="input mono" aria-describedby="disp-hint" value={data} onChange={(e) => setData(e.target.value)} />
          <p id="disp-hint" className="hint">É a data em que a comunicação apareceu no diário, não a da publicação.</p>
        </div>
        <div>
          <label className="label" htmlFor="dias">Prazo (dias)</label>
          <input id="dias" type="number" min={1} max={365} step={1} inputMode="numeric" className="input mono" value={Number.isFinite(dias) ? dias : ""} onChange={(e) => setDias(e.target.value === "" ? NaN : Number(e.target.value))} />
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Atalhos de prazo">
            {[5, 8, 10, 15, 30].map((n) => (
              <button type="button" key={n} onClick={() => setDias(n)} aria-pressed={dias === n} className={`rounded-sm border px-2.5 py-1 text-caption transition-colors hover:bg-sunken ${dias === n ? "border-ink bg-sunken font-semibold text-ink" : "border-line-strong/50 text-ink-2"}`}><span className="mono">{n}</span> dias</button>
            ))}
          </div>
        </div>
        <fieldset>
          <legend className="label">Contagem</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["uteis", "corridos"] as const).map((c) => (
              <label key={c} className={radioCls(contagem === c)}>
                <input type="radio" name="contagem" className="sr-only" checked={contagem === c} onChange={() => { setContagem(c); if (c === "uteis") setReuPreso(false); }} />
                {c === "uteis" ? "Dias úteis (CPC/CLT/JEC)" : "Dias corridos (penal)"}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand" checked={dobro} onChange={(e) => setDobro(e.target.checked)} /> Prazo em dobro (Fazenda, MP, Defensoria)</label>
        <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand" checked={federal} onChange={(e) => setFederal(e.target.checked)} /> Justiça Federal (feriados da Lei 5.010/66)</label>
        {contagem === "corridos" && <label className="flex cursor-pointer items-start gap-2.5 text-small text-ink"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand" checked={reuPreso} onChange={(e) => setReuPreso(e.target.checked)} /> Réu preso / medida urgente (corre no recesso)</label>}
      </form>

      <section className="rounded-[20px] border border-line bg-sheet p-6 shadow-landing sm:p-10" aria-live="polite" aria-label="Resultado">
        {r ? (
          <>
            <p className="overline-rule text-overline text-brand-700">Prazo fatal</p>
            <p className="mt-3 font-display text-[3rem] leading-none font-semibold tracking-[-0.02em] tabular-nums text-ink sm:text-[3.5rem]">{fmtBR(r.dataFim).split(" ")[0]}</p>
            <p className="mt-2 text-small text-ink-2"><span className="mono">{fmtBR(r.dataFim)}</span> · meta interna sugerida <span className="mono">{fmtBR(r.metaInterna)}</span></p>
            {calc?.gerados && (
              <p className="mt-4 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink-2">
                Para este ano, os feriados nacionais foram gerados por regra (datas fixas e móveis pela Páscoa). Confira se houve ponto facultativo ou portaria do tribunal.
              </p>
            )}
            <p className="mt-6 border-l-2 border-brand-100 pl-4 font-serif text-[1.0625rem] leading-[1.625rem] italic text-ink-2">{r.resumo}</p>
            <p className="overline-rule mt-8 text-overline text-muted">Como contamos</p>
            <div className="mt-3"><PrazoExplicacao steps={r.steps} avisos={r.avisos} /></div>
            <div className="mt-10 flex flex-col gap-3 rounded-[14px] border border-brand-100 bg-brand-50 p-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-small text-ink">Quer essa conta feita sozinha para cada publicação da sua OAB, com lembretes até o vencimento?</p>
              <Link href="/comecar" className="btn-primary shrink-0">Testar 7 dias grátis</Link>
            </div>
          </>
        ) : (
          <div className="grid min-h-48 place-items-center rounded-[14px] border border-dashed border-line-strong/50 p-6 text-center">
            <p className="text-body text-muted">{motivo}</p>
          </div>
        )}
      </section>
    </div>
  );
}
