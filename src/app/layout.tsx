import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4, JetBrains_Mono } from "next/font/google";
import { SITE } from "@/lib/site";
import { OG_IMAGE } from "@/lib/seo";
import { PwaRegister } from "@/components/pwa-register";
import "./globals.css";

/*
 * Tipografia (ver docs/design-system.md):
 * - Inter: interface e texto corrido (variável, latin + latin-ext; números tabulares via tabular-nums).
 * - Source Serif 4: títulos e leitura longa (variável, com eixo de tamanho óptico "opsz").
 * - JetBrains Mono: CNJ, números, datas e valores alinhados em coluna.
 */
const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
const serif = Source_Serif_4({ subsets: ["latin", "latin-ext"], axes: ["opsz"], style: ["normal", "italic"], variable: "--font-source-serif", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin", "latin-ext"], variable: "--font-jetbrains-mono", display: "swap", preload: false });

/*
 * Metadados padrão. Sem canonical aqui: um canonical "/" no layout raiz seria herdado por páginas
 * sem metadados próprios e apontaria todas para a home. Cada página pública define o seu via pageMeta().
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${SITE.name}: software jurídico com IA para DJEN e prazos`, template: `%s | ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  authors: [{ name: `Equipe ${SITE.name}`, url: SITE.url }],
  creator: SITE.name,
  publisher: SITE.name,
  category: "software jurídico",
  keywords: ["software jurídico", "DJEN", "publicações", "intimações", "controle de prazos", "prazo processual", "sistema para advogados", "IA jurídica"],
  // Sem url/title aqui: seriam herdados por páginas sem pageMeta (404, erros) com og:url da home.
  openGraph: { type: "website", locale: SITE.locale, siteName: SITE.name, description: SITE.description, images: [OG_IMAGE] },
  twitter: { card: "summary_large_image", title: SITE.name, description: SITE.description, images: [OG_IMAGE.url] },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
  appleWebApp: { capable: true, title: SITE.name, statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f7f7f4" }, { media: "(prefers-color-scheme: dark)", color: "#0b1322" }],
  width: "device-width",
  initialScale: 1,
};

/**
 * Layout raiz sem headers() (as páginas públicas continuam estáticas) e sem <script> inline:
 * - o tema escuro do app é aplicado no layout do shell (/app), com o nonce da CSP;
 * - Google Tag / Meta Pixel e a verificação do Search Console ficam só no layout do site público
 *   (src/app/(marketing)/layout.tsx): /app e /admin não carregam pixel nem recebem os IDs.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${serif.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh font-sans">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}

