import { ACENTO, ACENTO_SUAVE, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Folha com linhas de texto e um selo redondo com visto — boas-vindas, confirmação, tudo certo. */
export function DocumentoSelo(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={46} />
      {/* folha de trás, levemente girada */}
      <rect x="40" y="30" width="64" height="96" rx="6" fill={PAPEL_FUNDO} transform="rotate(-5 72 78)" />
      {/* folha principal com canto dobrado */}
      <path d="M52 22h40l16 16v80a6 6 0 0 1-6 6H52a6 6 0 0 1-6-6V28a6 6 0 0 1 6-6Z" fill={PAPEL} />
      <path d="M92 22v10a6 6 0 0 0 6 6h10" />
      <g strokeOpacity={DETALHE}>
        <path d="M57 44h22" strokeWidth={2} strokeOpacity={0.7} />
        <path d="M57 58h40M57 66h40M57 74h34M57 82h38M57 96h18" />
      </g>
      {/* selo */}
      <circle cx="104" cy="106" r="17" fill={ACENTO_SUAVE} />
      <circle cx="104" cy="106" r="12" stroke={ACENTO} strokeDasharray="2 3" />
      <path d="m98 106 4.5 4.5L111 102" stroke={ACENTO} strokeWidth={1.8} />
    </Ilustracao>
  );
}
