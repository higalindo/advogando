import { createAdminClient } from "@/lib/supabase/server";
import { DJEN_HORA_BRT, DJEN_MIN_BRT } from "@/lib/djen-agenda";
import {
  ALVO_GERAL, INTERVALO_SONDA_MIN, LIBERACAO_KEY, MIN_DIAS_PARA_RESUMO, RITMO_CHEIO_ATE_MIN, TETO_DJEN, TRIBUNAIS_SONDADOS,
  diaBrt, diaDaSemana, diaUtilBrt, hhmm, horaBrt, janelaEncerrada, lerEstado, linhaDoDia, resumoLiberacao,
  type Faixa, type LinhaDia, type RegistroDia,
} from "@/lib/djen-liberacao";

const num = (n: number) => n.toLocaleString("pt-BR");
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const hora = (min: number | null) => (min === null ? "—" : hhmm(min));
const total = (n: number | null, teto: boolean) => (n === null ? "—" : `${num(n)}${teto ? "+" : ""}`);

/** "entre 02:10 e 02:20" ou, sem sondagem zerada antes, "até 00:00". */
const intervalo = (l: LinhaDia) =>
  l.liberadaMin === null ? null : l.zeroAteMin !== null ? `entre ${hhmm(l.zeroAteMin)} e ${hhmm(l.liberadaMin)}` : `até ${hhmm(l.liberadaMin)} (já no ar na primeira conferência)`;

/** "entre 08:20 e 08:30": a conferência anterior ao último aumento e a que o viu. */
const intervaloParou = (l: LinhaDia) => (l.parouMin !== null && l.parouDesdeMin !== null ? `entre ${hhmm(l.parouDesdeMin)} e ${hhmm(l.parouMin)}` : null);

const FaixaTexto = ({ rotulo, f }: { rotulo: string; f: Faixa | null }) => (
  <li>
    <span className="text-muted">{rotulo}:</span>{" "}
    {f ? <>mais cedo <span className="text-data text-ink">{hhmm(f.cedo)}</span> · mediana <span className="text-data text-ink">{hhmm(f.mediana)}</span> · mais tarde <span className="text-data text-ink">{hhmm(f.tarde)}</span></> : "sem medição"}
  </li>
);

/**
 * Cartão "Horário de liberação da edição" (admin → Captura do DJEN). Lê site_settings.djen_liberacao, gravado
 * pela sonda /api/cron/djen/liberacao. Horários em Brasília: o da conferência que viu a mudança, com a
 * conferência anterior como limite inferior ("entre HH:MM e HH:MM").
 */
export async function LiberacaoEdicao() {
  let dias: Record<string, RegistroDia> = {};
  let falhou = false;
  try {
    const { data, error } = await createAdminClient().from("site_settings").select("value").eq("key", LIBERACAO_KEY).maybeSingle();
    if (error) falhou = true;
    else dias = lerEstado(data?.value).dias;
  } catch {
    falhou = true;
  }

  const agora = new Date();
  const hoje = diaBrt(agora);
  const regHoje = dias[hoje];
  const linhaHoje = regHoje ? linhaDoDia(regHoje) : null;
  const linhas = Object.values(dias).sort((a, b) => (a.dia < b.dia ? 1 : -1)).slice(0, 30).map(linhaDoDia);
  const buscaMin = DJEN_HORA_BRT * 60 + DJEN_MIN_BRT;
  const busca = hhmm(buscaMin);
  const encerrado = janelaEncerrada(agora);
  const r = resumoLiberacao(Object.values(dias).map(linhaDoDia), buscaMin, hoje, encerrado);
  const alvosHoje = regHoje ? [ALVO_GERAL, ...TRIBUNAIS_SONDADOS].filter((n) => regHoje.alvos?.[n]) : [];

  return (
    <section aria-labelledby="liberacao" className="card mb-10 p-4">
      <h2 id="liberacao" className="text-ui font-semibold text-ink">Horário de liberação da edição</h2>
      <p className="mt-0.5 text-small text-muted">
        A cada {INTERVALO_SONDA_MIN} minutos, em dias úteis da meia-noite às 13h, uma sonda pergunta ao DJEN quantas comunicações já existem com a data de hoje
        (no geral e em {TRIBUNAIS_SONDADOS.join(", ")}). Horários de Brasília. Cada horário é o da conferência que viu a mudança; ela aconteceu depois da conferência anterior,
        por isso o intervalo &quot;entre HH:MM e HH:MM&quot;. Depois das {hhmm(RITMO_CHEIO_ATE_MIN)}, se nada aumentou por 1 hora, a sonda confere só de hora em hora. A busca diária roda às {busca}.
      </p>
      {falhou && <p role="alert" className="mt-3 rounded-lg border border-warn/25 bg-warn-50 p-3 text-small text-ink">Não foi possível ler as medições agora. Atualize a página.</p>}

      <p className="mt-3 text-small text-ink-2">
        <span className="font-semibold text-ink">Hoje ({dmy(hoje)}):</span>{" "}
        {linhaHoje?.liberadaMin != null ? (
          <>
            <span className="text-brand">liberada às <span className="text-data">{hhmm(linhaHoje.liberadaMin)}</span></span> ({intervalo(linhaHoje)})
            {linhaHoje.parouMin !== null && <> · último aumento às <span className="text-data text-ink">{hhmm(linhaHoje.parouMin)}</span>{intervaloParou(linhaHoje) ? <> ({intervaloParou(linhaHoje)})</> : null}</>}
            {" "}· última conferência às <span className="text-data text-ink">{hora(linhaHoje.conferidoMin)}</span>
          </>
        ) : linhaHoje && linhaHoje.conferidoMin !== null ? (
          <span className="text-warn">ainda não liberada (última conferência às <span className="text-data">{hhmm(linhaHoje.conferidoMin)}</span>)</span>
        ) : linhaHoje ? (
          <span className="text-warn">ainda sem resposta da consulta geral hoje; os tribunais sondados estão zerados.</span>
        ) : diaUtilBrt(agora) ? (
          "nenhuma conferência registrada ainda."
        ) : (
          "fim de semana: não há edição nem sonda."
        )}
      </p>

      {regHoje && alvosHoje.length > 0 && (
        <div className="relative mt-3 overflow-x-auto rounded-lg border border-line">
          <table className="data-table">
            <caption className="sr-only">Sondagem de hoje por tribunal</caption>
            <thead>
              <tr><th scope="col">Alvo</th><th scope="col">Liberada</th><th scope="col">Total na 1ª vez</th><th scope="col">Total atual</th><th scope="col">Último aumento</th></tr>
            </thead>
            <tbody>
              {alvosHoje.map((n) => {
                const a = regHoje.alvos[n];
                const teto = a.total >= TETO_DJEN;
                return (
                  <tr key={n}>
                    <th scope="row" className="whitespace-nowrap text-data">{n === ALVO_GERAL ? "Geral" : n}</th>
                    <td className="whitespace-nowrap text-data text-ink-2">
                      {a.primeira_em ? <>{horaBrt(a.primeira_em)}{a.zero_ate ? <span className="text-muted"> (zerada às {horaBrt(a.zero_ate)})</span> : null}</> : <>não (conferida às {horaBrt(a.conferido_em)})</>}
                    </td>
                    <td className="tabular">{total(a.total_primeira, (a.total_primeira ?? 0) >= TETO_DJEN)}</td>
                    <td className="tabular">{total(a.total, teto)}</td>
                    <td className="whitespace-nowrap text-data text-ink-2">
                      {horaBrt(a.ultimo_aumento_em)}
                      {a.ultimo_aumento_em && a.aumento_desde ? <span className="text-muted"> (depois das {horaBrt(a.aumento_desde)})</span> : null}
                      {teto ? <span className="text-muted"> (teto)</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="mt-5 text-overline text-ink-2">Resumo</h3>
      {r.coletando ? (
        <p className="mt-1 text-small text-ink-2">
          Ainda coletando: {r.diasMedidos} de {MIN_DIAS_PARA_RESUMO} dias medidos. O resumo aparece com {MIN_DIAS_PARA_RESUMO} dias ou mais.
        </p>
      ) : (
        <>
          <ul className="mt-1 space-y-1 text-small text-ink-2">
            <FaixaTexto rotulo="Liberação" f={r.liberacao} />
            <FaixaTexto rotulo="Parou de crescer" f={r.parou} />
          </ul>
          <p className="mt-2 text-small text-ink">
            Em {r.buscaAntesDeCompleta} de {r.diasMedidos} dias medidos, a busca das {busca} teria rodado antes de a edição estar completa
            {r.buscaAntesDeLiberar > 0 ? ` (em ${r.buscaAntesDeLiberar}, antes mesmo de a edição aparecer)` : ""}.
            {r.buscaIncerta > 0 ? ` Em mais ${r.buscaIncerta}, o último aumento foi visto na conferência seguinte à busca e não dá para saber se veio antes ou depois dela.` : ""}
          </p>
          {r.crescendoNoFim > 0 && <p className="mt-1 text-caption text-muted">Em {r.crescendoNoFim} dia(s) o total ainda crescia no fim da janela da sonda (13h): nesses dias o &quot;parou de crescer&quot; é o último aumento visto, não o fim da edição.</p>}
          {r.jaNoAr > 0 && <p className="mt-1 text-caption text-muted">Em {r.jaNoAr} dia(s) a edição já estava no ar na primeira conferência do dia: o horário real da liberação é anterior ao mostrado.</p>}
        </>
      )}
      <p className="mt-1 text-caption text-muted">
        O DJEN não conta além de {num(TETO_DJEN)} por consulta. Total com &quot;+&quot; quer dizer que algum tribunal bateu esse teto: a partir daí não dá para ver se continuou crescendo
        {r.comTeto > 0 ? ` (aconteceu em ${r.comTeto} dia(s) medido(s))` : ""}.
      </p>

      <h3 className="mt-5 text-overline text-ink-2">Últimos 30 dias úteis</h3>
      <div className="relative mt-2 overflow-x-auto rounded-lg border border-line">
        <table className="data-table">
          <caption className="sr-only">Horário de liberação da edição do DJEN por dia. Geral: total da consulta sem tribunal. Tribunais: soma dos tribunais sondados.</caption>
          <thead>
            <tr>
              <th scope="col">Data</th><th scope="col">Dia</th><th scope="col">Liberação</th>
              <th scope="col" className="whitespace-nowrap">Geral na 1ª vez</th><th scope="col" className="whitespace-nowrap">Tribunais na 1ª vez</th>
              <th scope="col" className="whitespace-nowrap">Tribunais no fim</th><th scope="col" className="whitespace-nowrap">Parou de crescer</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-small text-muted">Nenhuma medição ainda. A primeira aparece na próxima rodada da sonda em dia útil.</td></tr>}
            {linhas.map((l) => (
              <tr key={l.dia}>
                <th scope="row" className="whitespace-nowrap text-data">{dmy(l.dia)}</th>
                <td className="whitespace-nowrap text-ink-2">{diaDaSemana(l.dia)}</td>
                <td className="text-ink-2">
                  {l.liberadaMin !== null
                    ? <><span className="text-data text-ink">{hhmm(l.liberadaMin)}</span> <span className="whitespace-nowrap text-caption text-muted">{intervalo(l)}</span></>
                    : <span className="text-muted">não liberada até {hora(l.conferidoMin)}</span>}
                </td>
                <td className="tabular">{total(l.geralPrimeira, (l.geralPrimeira ?? 0) >= TETO_DJEN)}</td>
                <td className="tabular">{total(l.tribunaisPrimeira, (l.tribunaisPrimeira ?? 0) >= TETO_DJEN)}</td>
                <td className="tabular">{l.liberadaMin !== null ? total(l.totalFinal, l.teto) : "—"}</td>
                <td className="whitespace-nowrap text-data text-ink-2">
                  {hora(l.parouMin)}
                  {intervaloParou(l) ? <span className="text-caption text-muted"> {intervaloParou(l)}</span> : null}
                  {l.parouMin === null ? null
                    : l.dia === hoje && !encerrado ? <span className="text-muted"> (em andamento)</span>
                    : l.crescendoNoFim ? <span className="text-muted"> ou depois (ainda crescia no fim da janela)</span>
                    : l.teto ? <span className="text-muted"> ou depois</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-caption text-muted">
        Geral na 1ª vez: total da consulta sem tribunal quando a edição apareceu. Tribunais: soma de {TRIBUNAIS_SONDADOS.join(", ")} (não do DJEN inteiro), cada um na sua primeira vez e no fim;
        se os dois números são iguais, a edição desses tribunais saiu de uma vez. Ficam guardados os últimos 90 dias.
      </p>
    </section>
  );
}
