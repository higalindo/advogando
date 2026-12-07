"use client";
import { useEffect } from "react";
import { pwaNoHost } from "@/lib/pwa-host";

/**
 * Registra o service worker só no host do app (app.advogando.io). No host do site (advogando.io), o
 * manifesto e o sw.js respondem 404 (middleware); aqui tiramos o <link rel="manifest"> da página e
 * desfazemos o registro antigo do service worker de quem já visitou o site antes desta mudança.
 */
export function PwaRegister() {
  useEffect(() => {
    if (!pwaNoHost(location.host, process.env.NEXT_PUBLIC_APP_URL)) {
      document.querySelectorAll('link[rel="manifest"]').forEach((l) => l.remove());
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
      }
      return;
    }
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
  }, []);
  return null;
}
