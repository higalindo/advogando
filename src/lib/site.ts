export const SITE = {
  name: process.env.NEXT_PUBLIC_SITE_NAME ?? "Advogando",
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://advogando.io").replace(/\/$/, ""),
  tagline: "O diário lido, o prazo contado. Seu tempo de volta para os clientes.",
  description:
    "Software jurídico com IA que busca suas publicações no DJEN pela OAB, resume cada intimação e sugere o prazo com a conta explicada. Agenda, board, processos e financeiro.",
  email: "contato@advogando.io",
  locale: "pt_BR",
  /** Identificação legal (as variáveis de ambiente, se existirem, têm prioridade). */
  legal: {
    razaoSocial: process.env.NEXT_PUBLIC_LEGAL_NAME || "NEW GLANCE PROVEDOR DE CONTEUDO TECNOLOGICO LTDA",
    cnpj: process.env.NEXT_PUBLIC_LEGAL_CNPJ || "38.063.102/0001-29",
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

/**
 * Página da extensão na Chrome Web Store. Vazia até a extensão ser publicada: a página /extensao então
 * mostra "Em breve na Chrome Web Store" no lugar do botão de instalar.
 */
export const EXTENSAO_CHROME_URL = (process.env.NEXT_PUBLIC_EXTENSAO_CHROME_URL ?? "").trim();
