import type { MetadataRoute } from "next";
import { abs } from "@/lib/site";

/** Libera buscadores e robôs de IA (ChatGPT, Claude, Gemini, Perplexity...) nas páginas públicas. */
export default function robots(): MetadataRoute.Robots {
  const disallow = ["/api/", "/app/", "/admin","/entrar", "/auth/", "/convite/", "/onboarding"];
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
    host: abs("/"),
  };
}
