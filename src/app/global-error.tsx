"use client";
import { useEffect } from "react";

/**
 * Último recurso: falha no próprio layout raiz. Substitui <html> inteiro, então não usa
 * fontes nem classes do tema; estilos inline simples e links comuns (<a>).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <html lang="pt-BR">
      <head>
        <title>Erro inesperado</title>
        <meta name="robots" content="noindex" />
      </head>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f7f4ee", color: "#101828" }}>
        <main style={{ maxWidth: 560, margin: "0 auto", padding: "96px 16px", textAlign: "center" }}>
          <h1 style={{ fontSize: 28, margin: 0 }}>Algo deu errado</h1>
          <p style={{ marginTop: 16, lineHeight: 1.6 }}>Não conseguimos carregar o site agora. Tente de novo em alguns segundos.</p>
          <p style={{ marginTop: 24 }}>
            <button type="button" onClick={reset} style={{ padding: "10px 20px", borderRadius: 8, border: 0, background: "#101828", color: "#fff", cursor: "pointer" }}>Tentar de novo</button>
            {" "}
            <a href="/" style={{ marginLeft: 12, color: "#101828" }}>Ir para o início</a>
          </p>
          {error.digest && <p style={{ marginTop: 24, fontSize: 12, opacity: 0.7 }}>Código do erro: {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
