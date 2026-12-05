/**
 * Primeiros passos com valor jurídico (item 62), com os mesmos 6 passos da lateral do shell
 * (src/app/app/(shell)/layout.tsx). Os passos se completam pelo uso: nada de "marcar como feito".
 * Estados: feito, a_fazer, aguardando (depende de algo chegar antes).
 * Função pura: o Hoje calcula com os dados que já busca.
 *
 * Marcas em offices.onboarding.steps (setOnboardingStep, src/lib/onboarding.ts):
 *   oab, celular, primeiro_prazo, ver_prazo (abrir "Como contamos"), cliente, ficha (abrir a ficha de um processo).
 * Ocultar vale para a pessoa: profiles.prefs.passos_ocultos (setStepsHidden, _actions/shell.ts).
 */
export type PassoEstado = "feito" | "a_fazer" | "aguardando";
export type Passo = { key: string; label: string; detalhe: string; href: string; estado: PassoEstado };

export type PassosInput = {
  steps: Record<string, boolean>;
  temOab: boolean;
  temCelular: boolean;
  temProcesso: boolean;
  temPrazoConfirmado: boolean;
  temClienteLigado: boolean;
  /** href da visão rápida do primeiro prazo sugerido, se houver */
  prazoParaVer?: string | null;
};

export function passosJuridicos(i: PassosInput): Passo[] {
  const s = i.steps;
  return [
    {
      key: "oab", label: "Cadastrar a OAB monitorada", detalhe: "As publicações do DJEN chegam por ela, todo dia útil.",
      href: "/app/escritorio?parte=captura", estado: i.temOab || s.oab ? "feito" : "a_fazer",
    },
    {
      key: "celular", label: "Ativar avisos no celular", detalhe: "Lembrete na véspera e no dia do prazo, mesmo com o app fechado.",
      href: "/app/notificacoes?aba=preferencias", estado: i.temCelular || s.celular ? "feito" : "a_fazer",
    },
    {
      key: "ver_prazo", label: "Ver como um prazo foi contado", detalhe: "Cada dia contado, com feriados e fundamento.",
      href: i.prazoParaVer ?? "/app/publicacoes",
      estado: s.ver_prazo ? "feito" : i.prazoParaVer || i.temPrazoConfirmado ? "a_fazer" : "aguardando",
    },
    {
      key: "primeiro_prazo", label: "Confirmar o primeiro prazo", detalhe: "Confirmado, ele vai para a Agenda e o Board e gera lembretes.",
      href: i.prazoParaVer ?? "/app/agenda?novo=prazo#novo",
      estado: s.primeiro_prazo || i.temPrazoConfirmado ? "feito" : "a_fazer",
    },
    {
      key: "cliente", label: "Ligar um cliente a um processo", detalhe: "Na ficha do processo, escolha o cliente.",
      href: "/app/processos", estado: i.temClienteLigado || s.cliente ? "feito" : i.temProcesso ? "a_fazer" : "aguardando",
    },
    {
      key: "ficha", label: "Abrir a ficha de um processo", detalhe: "Publicações, prazos e cliente num lugar só.",
      href: "/app/processos", estado: s.ficha ? "feito" : i.temProcesso ? "a_fazer" : "aguardando",
    },
  ];
}

/** Texto do estado "Aguardando" de cada passo. */
export function motivoAguardando(key: string) {
  if (key === "ver_prazo") return "Aguardando: libera quando chegar o primeiro prazo.";
  return "Aguardando: libera quando houver um processo cadastrado.";
}
