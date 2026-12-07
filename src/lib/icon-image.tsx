import { ImageResponse } from "next/og";

/**
 * Ícone do app gerado em código (sem arquivos binários no repositório): símbolo "prazo cumprido"
 * (A com o travessão em forma de visto verde) sobre grafite.
 * - padrão: quadrado arredondado com cantos transparentes (favicon do navegador, sem borda preta);
 * - maskable: margem de segurança e fundo cheio (o Android recorta no formato que quiser);
 * - opaco: sem cantos arredondados e sem transparência (apple-touch-icon: o iOS arredonda sozinho e
 *   pinta de preto qualquer área transparente).
 */
export function iconResponse(size: number, maskable = false, opaco = false) {
  const cheio = maskable || opaco;
  const s = maskable ? size * 0.64 : size; // zona segura do maskable
  return new ImageResponse(
    (
      <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", background: cheio ? "#1c1e21" : "transparent" }}>
        <svg width={s} height={s} viewBox="0 0 64 64">
          {!cheio && <rect width="64" height="64" rx="15" fill="#1c1e21" />}
          <path d="M18 52 L32 12 L39 32" stroke="#f7f4ee" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M22 38 L30 46 L50 24" stroke="#3a9e86" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
