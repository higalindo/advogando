import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Bandeja de entrada com cartas — nenhuma publicação nova. */
export function CaixaEntrada(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={52} />
      {/* fundo da bandeja */}
      <path d="M46 70h68l12 22H34Z" fill={PAPEL_FUNDO} />
      {/* cartas */}
      <g transform="rotate(-7 74 62)">
        <rect x="50" y="42" width="48" height="34" rx="3" fill={PAPEL} />
        <path d="m50 45 24 16 24-16" strokeOpacity={DETALHE} />
      </g>
      <g transform="rotate(6 88 66)">
        <rect x="64" y="48" width="48" height="34" rx="3" fill={PAPEL} />
        <path d="M70 58h18M70 64h26M70 70h22" strokeOpacity={DETALHE} />
        <rect x="100" y="53" width="7" height="9" rx="1.5" fill={ACENTO} stroke="none" />
      </g>
      {/* frente da bandeja */}
      <path d="M34 92h24l6 10h32l6-10h24v26a6 6 0 0 1-6 6H40a6 6 0 0 1-6-6Z" fill={PAPEL} />
      <path d="M46 70 34 92M114 70l12 22" />
      <path d="M70 113h20" strokeOpacity={DETALHE} />
    </Ilustracao>
  );
}
