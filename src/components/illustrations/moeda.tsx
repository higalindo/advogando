import { ACENTO, ACENTO_SUAVE, Chao, DETALHE, Ilustracao, PAPEL, type IlustracaoProps } from "./base";

function Moedinha({ y, destaque = false }: { y: number; destaque?: boolean }) {
  const fill = destaque ? ACENTO_SUAVE : PAPEL;
  return (
    <g>
      <path d={`M98 ${y}v6a16 5 0 0 0 32 0v-6`} fill={fill} />
      <ellipse cx="114" cy={y} rx="16" ry="5" fill={fill} stroke={destaque ? ACENTO : undefined} />
      {destaque ? <ellipse cx="114" cy={y} rx="9" ry="2.6" stroke={ACENTO} strokeOpacity={0.7} /> : null}
    </g>
  );
}

/** Recibo com moedas — nenhum lançamento financeiro. */
export function Moeda(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={54} />
      <path
        d="M48 24h52a4 4 0 0 1 4 4v88l-7.5 5-7.5-5-7.5 5-7.5-5-7.5 5-7.5-5-7.5 5-7.5-5V28a4 4 0 0 1 4-4Z"
        fill={PAPEL}
      />
      <path d="M56 40h20" strokeWidth={2} strokeOpacity={0.7} />
      <g strokeOpacity={DETALHE}>
        <path d="M56 56h22M86 56h10M56 66h18M86 66h10M56 76h24M86 76h10" />
        <path d="M56 90h40" strokeDasharray="1 3.5" />
        <path d="M56 100h14M82 100h14" strokeOpacity={0.7} strokeWidth={1.8} />
      </g>
      <Moedinha y={120} />
      <Moedinha y={112} />
      <Moedinha y={104} destaque />
    </Ilustracao>
  );
}
