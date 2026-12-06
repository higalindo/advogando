/**
 * Primeiros passos (item 62): fonte única dos 6 passos, usada pela lateral do shell (layout.tsx),
 * pelo Hoje e por Escritório › Primeiros passos. Os passos se completam pelo uso: nada de "marcar como feito".
 * Estados: feito, a_fazer, aguardando (depende de algo chegar antes).
 * Função pura, sem dependências (os testes em node importam direto).
 *
 * Marcas em offices.onboarding.steps (setOnboardingStep, src/lib/onboarding.ts):
 *   oab, celular, ver_prazo (abrir "Como contamos"), processos, primeiro_prazo, equipe.
 *   As marcas antigas "cliente" e "ficha" continuam sendo gravadas, mas não são mais passos da lista.
 * Ocultar vale para a pessoa: profiles.prefs.passos_ocultos (setStepsHidden, _actions/shell.ts).
 */
export type PassoEstado = "feito" | "a_fazer" | "aguardando";
/**
 * `cta`: rótulo do botão do passo pendente. `acao = "instalar"` abre o painel "Receber os avisos no celular"
 * dentro da gaveta (em vez de navegar); os demais navegam para `href`.
 * `extra`: segundo link opcional (ex.: importar processos).
 */
export type Passo = {
  key: string; label: string; detalhe: string; href: string; estado: PassoEstado;
  cta: string; acao?: "instalar"; extra?: { label: string; href: string };
};

export type PassosInput = {
  steps: Record<string, boolean>;
  temOab: boolean;
  temCelular: boolean;
  temProcesso: boolean;
  temPrazoConfirmado: boolean;
  /** Mantido por compatibilidade (o passo "Ligar um cliente" saiu da lista). */
  temClienteLigado?: boolean;
  /** Há mais alguém no escritório ou convite pendente? Sem o dado, vale só a marca "equipe". */
  temEquipe?: boolean;
  /** Há prazo sugerido esperando confirmação? */
  temSugerido?: boolean;
  /** href da visão rápida do primeiro prazo sugerido, se houver */
  prazoParaVer?: string | null;
};

export function passosJuridicos(i: PassosInput): Passo[] {
  const s = i.steps;
  const temSugerido = i.temSugerido ?? !!i.prazoParaVer;
  return [
    {
      key: "oab", label: "Informe sua OAB", detalhe: "É por ela que as publicações do DJEN chegam, todo dia útil.",
      href: "/app/escritorio?parte=captura", estado: i.temOab || s.oab ? "feito" : "a_fazer", cta: "Cadastrar a OAB",
    },
    {
      key: "celular", label: "Instale no celular", detalhe: "Aviso de publicação nova e de prazo no bolso, mesmo com o app fechado.",
      href: "/app/notificacoes?aba=preferencias", estado: i.temCelular || s.celular ? "feito" : "a_fazer",
      cta: "Ver como instalar", acao: "instalar",
    },
    {
      key: "ver_prazo", label: "Veja um prazo contado", detalhe: "Abra uma publicação e confira cada dia contado, com feriados e fundamento.",
      href: i.prazoParaVer ?? "/app/publicacoes",
      estado: s.ver_prazo ? "feito" : i.prazoParaVer || temSugerido || i.temPrazoConfirmado ? "a_fazer" : "aguardando",
      cta: i.prazoParaVer ? "Ver a contagem" : "Abrir as publicações",
    },
    {
      key: "processos", label: "Traga seus processos", detalhe: "Cadastre o primeiro processo ou importe a carteira de uma planilha ou do Astrea.",
      href: "/app/processos?novo=1", estado: i.temProcesso || s.processos ? "feito" : "a_fazer",
      cta: "Cadastrar processo", extra: { label: "Importar", href: "/app/escritorio?parte=importacao" },
    },
    {
      key: "primeiro_prazo", label: "Confirme seu primeiro prazo", detalhe: "O prazo só vale depois que alguém confere a data e confirma.",
      href: i.prazoParaVer ?? "/app/board?tab=prazos&meus=0",
      estado: s.primeiro_prazo || i.temPrazoConfirmado ? "feito" : temSugerido ? "a_fazer" : "aguardando",
      cta: "Ver prazos a confirmar",
    },
    {
      key: "equipe", label: "Chame sua equipe", detalhe: "Cada pessoa entra com o próprio e-mail e uma função com os acessos dela.",
      href: "/app/escritorio?parte=equipe", estado: i.temEquipe || s.equipe ? "feito" : "a_fazer", cta: "Convidar pessoa",
    },
  ];
}

/** Texto do estado "Aguardando" de cada passo. */
export function motivoAguardando(key: string) {
  if (key === "ver_prazo") return "Aguardando: libera quando chegar o primeiro prazo.";
  if (key === "primeiro_prazo") return "Aguardando: libera quando chegar um prazo para confirmar.";
  return "Aguardando: libera quando houver um processo cadastrado.";
}
