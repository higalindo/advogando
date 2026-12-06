import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Sino com um ponto de aviso — notificações. */
export function Sino(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={40} />
      <circle cx="80" cy="44" r="4" fill={PAPEL} />
      <path d="M80 120a9 9 0 0 1-9-9h18a9 9 0 0 1-9 9Z" fill={PAPEL_FUNDO} />
      <path d="M56 98V74a24 24 0 0 1 48 0v24l9 13H47Z" fill={PAPEL} />
      <path d="M66 76a14 14 0 0 1 7-12" strokeOpacity={DETALHE} />
      <path d="M38 62a44 44 0 0 1 8-14M34 80a48 48 0 0 1 1-8" strokeOpacity={DETALHE} />
      {/* ponto de aviso */}
      <circle cx="104" cy="54" r="10" fill={ACENTO} stroke={PAPEL} strokeWidth={3.5} />
    </Ilustracao>
  );
}
