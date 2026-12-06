import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, type IlustracaoProps } from "./base";

/** Escudo com cadeado — segurança e privacidade. */
export function Escudo(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={42} cy={138} />
      <path d="M80 22 118 34v30c0 29-16 49-38 60-22-11-38-31-38-60V34Z" fill={PAPEL} />
      <path d="M80 32 108 41v23c0 22-12 38-28 47-16-9-28-25-28-47V41Z" strokeOpacity={DETALHE} strokeDasharray="1 3.5" />
      {/* cadeado */}
      <path d="M72 72v-7a8 8 0 0 1 16 0v7" strokeWidth={1.8} />
      <rect x="67" y="71" width="26" height="22" rx="4.5" fill={ACENTO} stroke="none" />
      <circle cx="80" cy="80" r="2.6" fill={PAPEL} stroke="none" />
      <path d="M80 82v5" stroke={PAPEL} strokeWidth={2} />
    </Ilustracao>
  );
}
