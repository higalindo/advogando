import { ACENTO, Chao, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Dois bustos simples — nenhum cliente cadastrado. */
export function Pessoas(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={52} />
      {/* pessoa de trás */}
      <circle cx="100" cy="60" r="14" fill={PAPEL_FUNDO} />
      <path d="M74 122v-8a26 23 0 0 1 52 0v8Z" fill={PAPEL_FUNDO} />
      {/* pessoa da frente */}
      <circle cx="64" cy="68" r="15.5" fill={PAPEL} />
      <path d="M36 128v-10a28 25 0 0 1 56 0v10Z" fill={PAPEL} />
      <path d="m57 94 7 8 7-8" fill={ACENTO} stroke={ACENTO} />
    </Ilustracao>
  );
}
