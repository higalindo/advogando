import { ACENTO, Chao, DETALHE, Ilustracao, PAPEL, PAPEL_FUNDO, type IlustracaoProps } from "./base";

/** Prancheta com lista de afazeres e uma pena — quadro de tarefas vazio. */
export function Prancheta(props: IlustracaoProps) {
  return (
    <Ilustracao {...props}>
      <Chao rx={48} />
      {/* prancheta */}
      <rect x="40" y="30" width="70" height="98" rx="7" fill={PAPEL_FUNDO} />
      <rect x="47" y="40" width="56" height="80" rx="3" fill={PAPEL} />
      <rect x="62" y="24" width="26" height="12" rx="4" fill={PAPEL} />
      <path d="M70 30h10" strokeOpacity={DETALHE} />
      {/* itens: o primeiro marcado em destaque */}
      <rect x="54" y="52" width="8" height="8" rx="2" fill={ACENTO} stroke="none" />
      <path d="M55.6 56l1.8 1.8 3.2-3.6" stroke={PAPEL} />
      <path d="M67 56h28" strokeOpacity={DETALHE} />
      <rect x="54" y="68" width="8" height="8" rx="2" />
      <path d="M67 72h22" strokeOpacity={DETALHE} />
      <rect x="54" y="84" width="8" height="8" rx="2" />
      <path d="M67 88h26" strokeOpacity={DETALHE} />
      <rect x="54" y="100" width="8" height="8" rx="2" strokeOpacity={0.6} />
      <path d="M67 104h16" strokeOpacity={DETALHE} />
      {/* pena */}
      <g transform="rotate(28 120 78)">
        <path d="M120 40c9 10 11 26 4 44l-4 12-4-12c-7-18-5-34 4-44Z" fill={PAPEL} />
        <path d="M120 46v54" strokeOpacity={0.7} />
        <path d="M120 58l-5-4M120 66l5-4M120 74l-5-4M120 82l5-4" strokeOpacity={DETALHE} />
        <path d="M120 100v10" />
      </g>
    </Ilustracao>
  );
}
