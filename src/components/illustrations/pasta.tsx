import { ACENTO, ACENTO_SUAVE, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Pasta com documentos — nenhum processo ainda. */
export function Pasta(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={54} />
      {/* costas da pasta */}
      <path d="M30 50a6 6 0 0 1 6-6h24l8 8h56a6 6 0 0 1 6 6v58a6 6 0 0 1-6 6H36a6 6 0 0 1-6-6Z" fill={PAPEL_FUNDO} />
      {/* documentos */}
      <g transform="rotate(-5 70 66)">
        <rect x="44" y="40" width="54" height="52" rx="3" fill={PAPEL} />
        <path d="M51 50h26M51 57h36" strokeOpacity={DETALHE} />
      </g>
      <g transform="rotate(4 86 62)">
        <rect x="60" y="36" width="54" height="52" rx="3" fill={PAPEL} />
        <path d="M67 46h20M67 53h38M67 60h32" strokeOpacity={DETALHE} />
      </g>
      {/* frente da pasta */}
      <path d="M26 74a6 6 0 0 1 6-6h96a6 6 0 0 1 6 6l-5.2 44.7a6 6 0 0 1-6 5.3H37.2a6 6 0 0 1-6-5.3Z" fill={PAPEL} />
      <rect x="66" y="84" width="28" height="11" rx="2.5" fill={ACENTO_SUAVE} stroke={ACENTO} />
      <path d="M72 89.5h16" stroke={ACENTO} strokeOpacity={0.8} />
    </Ilustracao>
  );
}
