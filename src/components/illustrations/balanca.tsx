import { ACENTO, Chao, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Balança da justiça, mínima. */
export function Balanca(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={44} cy={132} />
      <path d="M80 38v76" />
      <path d="M38 46h84" />
      {/* cordões */}
      <path d="M38 46 26 86M38 46l12 40M122 46l-12 40M122 46l12 40" strokeOpacity={0.6} />
      {/* pratos */}
      <path d="M22 86h32a16 8 0 0 1-32 0Z" fill={PAPEL} />
      <path d="M106 86h32a16 8 0 0 1-32 0Z" fill={PAPEL} />
      {/* base */}
      <path d="M70 120l4-6h12l4 6Z" fill={PAPEL_FUNDO} />
      <rect x="58" y="120" width="44" height="7" rx="3.5" fill={PAPEL} />
      {/* remate */}
      <circle cx="80" cy="36" r="5" fill={ACENTO} stroke="none" />
    </Ilustracao>
  );
}
