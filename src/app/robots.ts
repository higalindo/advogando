import type { MetadataRoute } from "next";
import { SITE, abs } from "@/lib/site";

/** Libera buscadores e robôs de IA (ChatGPT, Claude, Gemini, Perplexity...) nas páginas públicas. */
export default function robots(): MetadataRoute.Robots {
  // Só o que não deve ser rastreado. /app, /admin, /convite e /entrar ficam liberados de propósito:
  // eles respondem com X-Robots-Tag noindex (next.config.ts) e meta noindex, e o Google só lê esse
  // noindex se puder rastrear a URL. Com Disallow, a URL poderia ser indexada "sem descrição".
  const disallow = ["/api/", "/auth/", "/onboarding"];
  const aiBots = [
    "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "anthropic-ai",
    "Google-Extended", "GoogleOther", "PerplexityBot", "Perplexity-User", "Applebot-Extended", "Bingbot",
    "CCBot", "Meta-ExternalAgent", "Amazonbot", "DuckAssistBot", "YouBot", "MistralAI-User", "cohere-ai",
  ];
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      ...aiBots.map((userAgent) => ({ userAgent, allow: ["/", "/llms.txt", "/llms-full.txt"], disallow })),
    ],
    sitemap: abs("/sitemap.xml"),
    host: SITE.url,
  };
}
