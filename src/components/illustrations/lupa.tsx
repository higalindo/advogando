import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Lupa sobre uma folha — busca sem resultados. */
export function Lupa(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={50} />
      <rect x="32" y="24" width="64" height="92" rx="6" fill={PAPEL} />
      <g strokeOpacity={DETALHE}>
        <path d="M42 40h28M42 52h44M42 60h40M42 68h44M42 76h24" />
      </g>
      {/* cabo */}
      <rect x="119" y="99" width="10" height="26" rx="5" fill={PAPEL_FUNDO} transform="rotate(-45 124 112)" />
      {/* lente */}
      <circle cx="100" cy="88" r="22" fill={PAPEL} />
      <circle cx="100" cy="88" r="17" strokeOpacity={DETALHE} />
      <path d="M89 82a12 12 0 0 1 8-6" stroke={ACENTO} strokeWidth={1.8} />
      <path d="M91 92h18M91 98h10" strokeOpacity={DETALHE} strokeDasharray="1 3.5" />
    </Ilustracao>
  );
}
