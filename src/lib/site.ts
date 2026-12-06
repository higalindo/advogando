export const SITE = {
  name: process.env.NEXT_PUBLIC_SITE_NAME ?? "Advogando",
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://advogando.io").replace(/\/$/, ""),
  tagline: "Publicações do DJEN lidas. Prazos contados. Você decide.",
  description:
    "Software jurídico com IA que busca suas publicações no DJEN pela OAB, resume cada intimação e sugere o prazo com a conta explicada. Agenda, board, processos e financeiro. 7 dias grátis; a primeira cobrança é só no 8º dia.",
  email: "contato@advogando.io",
  locale: "pt_BR",
  /** Identificação legal. Preencha via variáveis de ambiente; sem elas o site não mostra colchetes vazios. */
  legal: {
    razaoSocial: process.env.NEXT_PUBLIC_LEGAL_NAME ?? "",
    cnpj: process.env.NEXT_PUBLIC_LEGAL_CNPJ ?? "",
    foro: process.env.NEXT_PUBLIC_LEGAL_FORO ?? "",
    dpoNome: process.env.NEXT_PUBLIC_DPO_NAME ?? "",
    dpoEmail: process.env.NEXT_PUBLIC_DPO_EMAIL ?? "contato@advogando.io",
  },
};

/** "Razão Social, CNPJ 00..." quando configurado; senão, só o nome do produto. */
export const legalIdentity = () =>
  [SITE.legal.razaoSocial || SITE.name, SITE.legal.cnpj ? `CNPJ ${SITE.legal.cnpj}` : ""].filter(Boolean).join(", ");

export const abs = (path = "/") => `${SITE.url}${path.startsWith("/") ? path : `/${path}`}`;

/** Endereço do painel logado (ex.: https://app.advogando.io). Sem NEXT_PUBLIC_APP_URL, é o próprio site. */
export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || SITE.url).replace(/\/$/, "");

/** URL absoluta de uma página do painel/login (links de e-mail, convite, indicação). */
export const appUrl = (path = "/") => `${APP_URL}${path.startsWith("/") ? path : `/${path}`}`;
