/**
 * /favicon.ico: navegadores e robôs pedem esse caminho direto; o ícone de verdade é gerado em /icon.
 * Location relativa: não depende do host do build nem do pedido (atrás de proxy o req.url pode vir com o host interno).
 */
export function GET() {
  return new Response(null, { status: 308, headers: { location: "/icon", "cache-control": "public, max-age=86400" } });
}
