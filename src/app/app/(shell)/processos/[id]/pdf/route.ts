import { NextResponse } from "next/server";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { areaLabel, faseLabel, formatValorBR, papelLabel, papelDoPolo, nomeExibicao, tituloProcesso } from "../../dados";

export const runtime = "nodejs";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

/**
 * Ficha do processo para imprimir ou salvar em PDF ("Exportar PDF" abre esta página e chama a impressão).
 * HTML simples, sem script; tudo escapado.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Processo não encontrado.", { status: 404 });
  const ctx = await requireOffice();
  const { supabase, office } = ctx;
  const socio = ctx.role === "owner" || ctx.role === "admin";
  const [verClientes, verPubs] = await Promise.all([socio || can(ctx, "cliente.ver"), socio || can(ctx, "pub.ver")]);
  const { data: p } = await supabase.from("processes").select("*, clients(name)").eq("id", id).eq("office_id", office.id).maybeSingle();
  if (!p) return new NextResponse("Processo não encontrado.", { status: 404 });

  const [partesRes, dlsRes, pubsRes] = await Promise.all([
    supabase.from("process_parties").select("*").eq("office_id", office.id).eq("process_id", id).order("polo").order("nome").limit(200),
    supabase.from("deadlines").select("title, data_fim, status").eq("office_id", office.id).eq("process_id", id).in("status", ["sugerido", "confirmado"]).order("data_fim").limit(50),
    verPubs
      ? supabase.from("publications").select("data_disponibilizacao, ai_title, ai_summary, tipo_documento").eq("office_id", office.id).eq("process_id", id).order("data_disponibilizacao", { ascending: false }).limit(15)
      : Promise.resolve({ data: [] as { data_disponibilizacao: string; ai_title: string | null; ai_summary: string | null; tipo_documento: string | null }[] }),
  ]);
  const partes = (partesRes.data ?? []) as { nome: string; polo: string; papel?: string | null; documento: string | null }[];
  // Mesma ordem da ficha e da lista (parte cliente primeiro, depois a mais antiga): o título do PDF bate com a tela.
  const paraTitulo = [...((partesRes.data ?? []) as { nome: string; polo: string; client_id?: string | null; created_at?: string | null }[])].sort((a, b) =>
    Number(!!b.client_id) - Number(!!a.client_id) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.nome.localeCompare(b.nome));
  const titulo = tituloProcesso(p.nome_curto as string | null, paraTitulo) ?? "";
  const numero = String(p.numero_mask ?? p.numero);
  const cliente = verClientes ? (p.clients as { name: string } | null)?.name ?? null : null;
  // O resumo da IA sai das publicações: sem "pub.ver", fica fora da ficha.
  const resumo = verPubs && !p.ia_desligada ? (p.resumo_ia as { linha?: string; bullets?: { texto: string }[]; proximo?: { texto: string } | null } | null) : null;

  const linha = (k: string, v: string | null | undefined) => (v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : "");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo || numero)}</title>
<meta name="robots" content="noindex">
<style>
body{font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1a1a1a;margin:32px auto;max-width:760px;padding:0 24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#555;margin:24px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
.mono{font-family:ui-monospace,Menlo,Consolas,monospace}table{border-collapse:collapse;width:100%}th{text-align:left;color:#555;font-weight:500;width:34%;padding:3px 8px 3px 0;vertical-align:top}td{padding:3px 0}
ul{margin:0;padding-left:18px}li{margin:2px 0}.muted{color:#666}.rod{margin-top:32px;font-size:11px;color:#888}
@media print{body{margin:0}}
</style></head><body>
<h1>${esc(titulo || numero)}</h1>
${titulo ? `<p class="mono">${esc(numero)}</p>` : ""}
<h2>Dados</h2><table>
${linha("Tribunal", p.tribunal as string | null)}${linha("Vara/órgão", p.orgao as string | null)}${linha("Classe", p.classe as string | null)}
${linha("Área", areaLabel(p.area as string | null))}${linha("Fase", faseLabel(p.etapa as string | null))}
${linha("Valor da causa", typeof p.valor_causa_cents === "number" ? formatValorBR(p.valor_causa_cents) : null)}${linha("Cliente", cliente)}
</table>
<h2>Partes</h2>${partes.length ? `<ul>${partes.map((x) => `<li>${esc(nomeExibicao(x.nome))} <span class="muted">(${esc(papelLabel(x.papel) ?? papelLabel(papelDoPolo(x.polo)))})</span></li>`).join("")}</ul>` : `<p class="muted">Nenhuma parte registrada.</p>`}
${resumo?.bullets?.length ? `<h2>Resumo da IA</h2><ul>${resumo.bullets.map((b) => `<li>${esc(b.texto)}</li>`).join("")}</ul>${resumo.proximo ? `<p><strong>Próximo passo:</strong> ${esc(resumo.proximo.texto)}</p>` : ""}<p class="muted">Gerado por IA a partir das publicações; confira antes de agir.</p>` : ""}
<h2>Prazos em aberto</h2>${(dlsRes.data ?? []).length ? `<ul>${(dlsRes.data ?? []).map((d) => `<li><span class="mono">${esc(br(d.data_fim as string | null))}</span> ${esc(d.title)}${d.status === "sugerido" ? ' <span class="muted">(a confirmar)</span>' : ""}</li>`).join("")}</ul>` : `<p class="muted">Nenhum prazo em aberto.</p>`}
${verPubs ? `<h2>Últimas publicações</h2>${(pubsRes.data ?? []).length ? `<ul>${(pubsRes.data ?? []).map((x) => `<li><span class="mono">${esc(br(x.data_disponibilizacao))}</span> ${esc(x.ai_title ?? x.tipo_documento ?? "Publicação")}${x.ai_summary ? `<br><span class="muted">${esc(x.ai_summary)}</span>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Nenhuma publicação.</p>`}` : ""}
<p class="rod">Emitido em ${esc(new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}</p>
</body></html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
