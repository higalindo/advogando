import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Celular com um balão de notificação — avisos no telefone. */
export function Celular(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao cx={84} rx={44} cy={140} />
      <rect x="46" y="20" width="58" height="114" rx="11" fill={PAPEL} />
      <rect x="52" y="32" width="46" height="90" rx="5" fill={PAPEL_FUNDO} />
      <path d="M69 26h12M68 128h14" strokeOpacity={DETALHE} />
      {/* cartões no fundo da tela */}
      <rect x="57" y="82" width="36" height="14" rx="3" fill={PAPEL} strokeOpacity={DETALHE} />
      <rect x="57" y="100" width="36" height="14" rx="3" fill={PAPEL} strokeOpacity={DETALHE} />
      {/* balão de notificação, saindo da tela */}
      <rect x="66" y="46" width="70" height="28" rx="9" fill={PAPEL} />
      <circle cx="78" cy="60" r="4.5" fill={ACENTO} stroke="none" />
      <path d="M89 55h36M89 64h24" strokeOpacity={DETALHE} />
    </Ilustracao>
  );
}
