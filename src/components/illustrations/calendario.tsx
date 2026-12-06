import { ACENTO, ACENTO_SUAVE, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Folha de calendário com um dia marcado — agenda vazia. */
export function Calendario(props: IlustracaoProps) {
  const cols = [52, 66, 80, 94, 108];
  const rows = [70, 84, 98, 112];
  return (
    <Ilustracao {...props}>
      <Chao rx={50} />
      <rect x="36" y="34" width="88" height="92" rx="8" fill={PAPEL} />
      <path d="M36 54V42a8 8 0 0 1 8-8h72a8 8 0 0 1 8 8v12Z" fill={PAPEL_FUNDO} />
      <path d="M58 28v12M102 28v12" strokeWidth={1.8} />
      <path d="M68 45h24" strokeOpacity={DETALHE} />
      <g fill="currentColor" stroke="none" fillOpacity={0.28}>
        {rows.flatMap((y, j) =>
          cols.map((x, i) => (j === 1 && i === 3 ? null : <circle key={`${i}-${j}`} cx={x} cy={y} r="1.7" />)),
        )}
      </g>
      {/* dia marcado */}
      <circle cx="94" cy="84" r="8.5" fill={ACENTO_SUAVE} stroke={ACENTO} />
      <circle cx="94" cy="84" r="2.4" fill={ACENTO} stroke="none" />
    </Ilustracao>
  );
}
