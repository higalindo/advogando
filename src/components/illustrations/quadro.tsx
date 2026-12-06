import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

function Cartao({ x, y, h = 18, linhas = 2 }: { x: number; y: number; h?: number; linhas?: number }) {
  return (
    <g>
      <rect x={x} y={y} width="24" height={h} rx="3" fill={PAPEL} />
      <g strokeOpacity={DETALHE}>
        {Array.from({ length: linhas }, (_, i) => (
          <path key={i} d={`M${x + 5} ${y + 6 + i * 5}h${i === linhas - 1 ? 9 : 14}`} />
        ))}
      </g>
    </g>
  );
}

/** Quadro em colunas com cartões — quadro de tarefas vazio. */
export function Quadro(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={56} />
      <rect x="26" y="32" width="108" height="92" rx="8" fill={PAPEL_FUNDO} />
      <path d="M62 40v76M98 40v76" strokeOpacity={DETALHE} strokeDasharray="1 4" />
      <path d="M33 44h14M69 44h18M105 44h12" strokeOpacity={0.7} />
      <Cartao x={32} y={52} />
      <Cartao x={32} y={76} h={22} linhas={3} />
      <Cartao x={104} y={52} />
      {/* cartão em destaque */}
      <rect x="68" y="52" width="24" height="24" rx="3" fill={PAPEL} />
      <path d="M68 55a3 3 0 0 1 3-3h0v24h0a3 3 0 0 1-3-3Z" fill={ACENTO} stroke="none" />
      <path d="M74 59h12M74 64h14M74 69h8" strokeOpacity={DETALHE} />
      {/* cartão sendo movido */}
      <g transform="rotate(8 110 96)">
        <rect x="97" y="86" width="28" height="20" rx="3" fill={PAPEL} />
        <path d="M102 93h16M102 98h10" strokeOpacity={DETALHE} />
      </g>
    </Ilustracao>
  );
}
