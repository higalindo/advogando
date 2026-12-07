/**
 * PDF da calculadora judicial gerado no próprio aparelho (sem servidor, sem janela de impressão).
 * Funciona igual no computador, no navegador do celular e no app instalado (PWA), onde window.print()
 * não abre ou não oferece "salvar em PDF". O cálculo não sai do aparelho.
 *
 * Visual: faixa da marca no topo, cartões com os valores, barra colorida da composição do total,
 * total em destaque e memória de cálculo em tabela zebrada. Valores muito grandes encolhem para caber.
 * Puro (sem React/DOM): testado em tests/calculo-pdf.test.ts.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import {
  AVISO_GERAL, INDICE_LABEL, JUROS_LABEL, SERIES_SGS, brl, dataBR, mesBR, pct,
  type EntradaCalculo, type ResultadoCalculo, type SerieKey,
} from "@/lib/calculo-judicial";
import { composicaoTotal } from "@/lib/calculo-composicao";

export type InfoSeriePdf = Partial<Record<SerieKey, { ultimo: string | null; fonte: string } | undefined>>;

/** Caracteres extras da codificação WinAnsi (fontes padrão do PDF), além do Latin-1. */
const WINANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Troca o que a fonte padrão não desenha (sinal de menos, espaços finos, setas) e remove o resto. */
export function textoPdf(s: string): string {
  const t = String(s ?? "")
    .replace(/[−‐‑]/g, "-")
    .replace(/[      ]/g, " ")
    .replace(/[≤]/g, "<=").replace(/[≥]/g, ">=");
  let out = "";
  for (const ch of t) {
    const c = ch.codePointAt(0)!;
    if (ch === "\n" || ch === "\t" || ch === "\r") out += " ";
    else if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WINANSI_EXTRA.has(ch)) out += ch;
  }
  return out;
}

const hex = (h: string): RGB => {
  const n = parseInt(h.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

const A4: [number, number] = [595.28, 841.89];
const M = 40;                       // margem
const LARG = A4[0] - 2 * M;         // largura útil
const RODAPE = 46;                  // espaço reservado ao rodapé
const COR = {
  texto: hex("#141414"),
  suave: hex("#5f6368"),
  linha: hex("#e3ddd2"),
  sunken: hex("#efe9df"),
  canvas: hex("#f7f4ee"),
  brand: hex("#0a7d70"),
  brandEscuro: hex("#075f55"),
  brand50: hex("#e8f4f1"),
  brand100: hex("#cfe9e3"),
  branco: rgb(1, 1, 1),
  aviso: hex("#b54708"),
  aviso50: hex("#fdf3e7"),
  perigo: hex("#b42318"),
};

type Ctx = { doc: PDFDocument; page: PDFPage; y: number; f: PDFFont; fb: PDFFont; titulo: string };

/** Retângulo com cantos arredondados (x, topo, largura, altura). */
function caixa(c: Ctx, x: number, topo: number, w: number, h: number, o: { fill?: RGB; borda?: RGB; r?: number }) {
  const r = Math.min(o.r ?? 8, w / 2, h / 2);
  const path = `M ${r},0 H ${w - r} Q ${w},0 ${w},${r} V ${h - r} Q ${w},${h} ${w - r},${h} H ${r} Q 0,${h} 0,${h - r} V ${r} Q 0,0 ${r},0 Z`;
  c.page.drawSvgPath(path, { x, y: topo, color: o.fill, borderColor: o.borda, borderWidth: o.borda ? 0.8 : 0 });
}

/** Tamanho de fonte que faz o texto caber em `max` (encolhe até `min`). */
function caber(t: string, font: PDFFont, tam: number, max: number, min = 6): number {
  let s = tam;
  while (s > min && font.widthOfTextAtSize(t, s) > max) s -= 0.25;
  return s;
}

function texto(c: Ctx, t0: string, x: number, y: number, o: { tam: number; bold?: boolean; cor?: RGB; max?: number; dir?: boolean }) {
  const t = textoPdf(t0);
  const font = o.bold ? c.fb : c.f;
  const tam = o.max ? caber(t, font, o.tam, o.max) : o.tam;
  const w = font.widthOfTextAtSize(t, tam);
  c.page.drawText(t, { x: o.dir ? x - w : x, y, size: tam, font, color: o.cor ?? COR.texto });
  return tam;
}

/** Quebra o texto em linhas que cabem em `largura`. */
export function quebrar(t: string, font: PDFFont, tamanho: number, largura: number): string[] {
  const palavras = textoPdf(t).split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  for (const p0 of palavras) {
    // Palavra sozinha maior que a linha (link, hash, número colado): quebra por caracteres
    const pedacos: string[] = [];
    let p = p0;
    while (font.widthOfTextAtSize(p, tamanho) > largura && p.length > 1) {
      let n = p.length - 1;
      while (n > 1 && font.widthOfTextAtSize(p.slice(0, n), tamanho) > largura) n--;
      pedacos.push(p.slice(0, n));
      p = p.slice(n);
    }
    pedacos.push(p);
    for (const q of pedacos) {
      const tentativa = atual ? `${atual} ${q}` : q;
      if (font.widthOfTextAtSize(tentativa, tamanho) <= largura || !atual) atual = tentativa;
      else { linhas.push(atual); atual = q; }
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/** Faixa fina da marca no topo das páginas de continuação. */
function novaPagina(c: Ctx) {
  c.page = c.doc.addPage(A4);
  c.page.drawRectangle({ x: 0, y: A4[1] - 6, width: A4[0], height: 6, color: COR.brand });
  texto(c, c.titulo, M, A4[1] - 26, { tam: 8.5, bold: true, cor: COR.brandEscuro, max: LARG });
  c.y = A4[1] - 40;
}

function espaco(c: Ctx, altura: number): boolean {
  if (c.y - altura < RODAPE) { novaPagina(c); return true; }
  return false;
}

function paragrafo(c: Ctx, t: string, o: { tam?: number; bold?: boolean; cor?: RGB; x?: number; largura?: number; entre?: number } = {}) {
  const tam = o.tam ?? 9.5;
  const font = o.bold ? c.fb : c.f;
  const x = o.x ?? M;
  const larg = o.largura ?? A4[0] - M - x;
  for (const l of quebrar(t, font, tam, larg)) {
    espaco(c, tam * 1.4);
    c.y -= tam * 1.4;
    c.page.drawText(l, { x, y: c.y, size: tam, font, color: o.cor ?? COR.texto });
  }
  c.y -= o.entre ?? 0;
}

const fator6 = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 6, maximumFractionDigits: 6 });

/** Linha de critérios (mesma da tela). */
export function criteriosCalculo(e: EntradaCalculo, r: ResultadoCalculo): string {
  const selic = e.indice === "selic" ? (e.selicComposta ? " (composta)" : " (soma simples)") : "";
  const juros = r.jurosAplicados ? JUROS_LABEL[e.juros.tipo] : "não aplicados";
  const desde = r.jurosAplicados && e.juros.desde ? ` desde ${dataBR(e.juros.desde)}` : "";
  return `Correção: ${INDICE_LABEL[e.indice]}${selic} · Juros: ${juros}${desde}`;
}

/** Nome do arquivo: calculo-AAAA-MM-DD[-referencia].pdf (só letras, números e hífen). */
export function nomeArquivoPdf(dataFinal: string, referencia?: string | null): string {
  const ref = (referencia ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `calculo-${dataFinal}${ref ? `-${ref}` : ""}.pdf`;
}

/* ------------------------------ blocos ------------------------------ */

function cabecalho(c: Ctx, e: EntradaCalculo, r: ResultadoCalculo, referencia: string | null | undefined) {
  const alt = 104;
  c.page.drawRectangle({ x: 0, y: A4[1] - alt, width: A4[0], height: alt, color: COR.brand });
  // detalhe decorativo: faixas diagonais claras à direita
  for (let i = 0; i < 5; i++) {
    c.page.drawRectangle({ x: A4[0] - 150 + i * 26, y: A4[1] - alt, width: 12, height: alt, color: COR.branco, opacity: 0.05 + i * 0.012 });
  }
  texto(c, "ADVOGANDO  ·  CALCULADORA JUDICIAL", M, A4[1] - 30, { tam: 8, bold: true, cor: COR.brand100 });
  texto(c, "Atualização de débito", M, A4[1] - 56, { tam: 21, bold: true, cor: COR.branco, max: LARG - 150 });
  texto(c, `até ${dataBR(e.dataFinal)}`, M, A4[1] - 76, { tam: 12, cor: COR.brand100 });
  // selo do total no canto
  const selo = brl(r.totalCentavos);
  texto(c, "TOTAL", A4[0] - M, A4[1] - 52, { tam: 7.5, bold: true, cor: COR.brand100, dir: true });
  texto(c, selo, A4[0] - M, A4[1] - 70, { tam: 14, bold: true, cor: COR.branco, dir: true, max: 190 });
  c.y = A4[1] - alt - 16;

  // Caixa de referência e critérios
  const linhas: { t: string; bold?: boolean; cor?: RGB; tam: number }[] = [];
  if (referencia?.trim()) linhas.push({ t: referencia.trim(), bold: true, tam: 10 });
  linhas.push({ t: criteriosCalculo(e, r), cor: COR.suave, tam: 8.5 });
  const conteudo = linhas.flatMap((l) => quebrar(l.t, l.bold ? c.fb : c.f, l.tam, LARG - 24).map((x) => ({ ...l, t: x })));
  const h = conteudo.reduce((s, l) => s + l.tam * 1.45, 0) + 14;
  caixa(c, M, c.y, LARG, h, { fill: COR.canvas, borda: COR.linha, r: 8 });
  c.page.drawRectangle({ x: M, y: c.y - h, width: 3.5, height: h, color: COR.brand });
  let y = c.y - 7;
  for (const l of conteudo) {
    y -= l.tam * 1.45;
    texto(c, l.t, M + 14, y + 2, { tam: l.tam, bold: l.bold, cor: l.cor });
  }
  c.y -= h + 16;
}

function cartoes(c: Ctx, e: EntradaCalculo, r: ResultadoCalculo) {
  const partes = composicaoTotal(e, r);
  const itens: { rotulo: string; valor: string; cor: RGB; neg?: boolean }[] = [
    { rotulo: "Principal", valor: brl(r.principal), cor: hex(partes.find((p) => p.chave === "principal")!.cor) },
    { rotulo: "Corrigido", valor: brl(r.corrigido), cor: hex(partes.find((p) => p.chave === "correcao")!.cor) },
    { rotulo: "Juros de mora", valor: brl(r.juros), cor: hex(partes.find((p) => p.chave === "juros")!.cor) },
    ...(r.pagamentos ? [{ rotulo: "Pagamentos abatidos", valor: `- ${brl(Math.abs(r.pagamentos))}`, cor: COR.perigo, neg: true }] : []),
    { rotulo: "Saldo atualizado", valor: brl(r.saldo), cor: COR.brandEscuro },
    ...partes.filter((p) => p.chave === "multa" || p.chave === "honorarios").map((p) => ({
      rotulo: p.chave === "multa" ? `Multa (${pct(Number(e.multaPct), 2)})` : `Honorários (${pct(Number(e.honorariosPct), 2)})`,
      valor: brl(p.valor), cor: hex(p.cor),
    })),
  ];
  const colunas = 3, gap = 10, w = (LARG - gap * (colunas - 1)) / colunas, h = 52;
  for (let i = 0; i < itens.length; i += colunas) {
    espaco(c, h + gap);
    itens.slice(i, i + colunas).forEach((it, j) => {
      const x = M + j * (w + gap);
      caixa(c, x, c.y, w, h, { fill: COR.branco, borda: COR.linha, r: 8 });
      c.page.drawRectangle({ x: x + 10, y: c.y - 20, width: 7, height: 7, color: it.cor });
      texto(c, it.rotulo, x + 22, c.y - 19.5, { tam: 8, cor: COR.suave, max: w - 30 });
      texto(c, it.valor, x + 10, c.y - 40, { tam: 12, bold: true, cor: it.neg ? COR.perigo : COR.texto, max: w - 20 });
    });
    c.y -= h + gap;
  }
}

function barraComposicao(c: Ctx, e: EntradaCalculo, r: ResultadoCalculo) {
  const partes = composicaoTotal(e, r).filter((p) => p.fracao > 0);
  if (!partes.length) return;
  espaco(c, 70);
  c.y -= 4;
  texto(c, "Composição do valor", M, c.y - 10, { tam: 9.5, bold: true });
  c.y -= 20;
  const h = 12;
  caixa(c, M, c.y, LARG, h, { fill: COR.sunken, r: 6 });
  let x = M;
  partes.forEach((p, i) => {
    const w = Math.max(p.fracao * LARG, 1.5);
    const ultimo = i === partes.length - 1;
    c.page.drawRectangle({ x, y: c.y - h, width: ultimo ? M + LARG - x : w, height: h, color: hex(p.cor) });
    x += w;
  });
  c.y -= h + 12;
  // legenda
  let lx = M;
  for (const p of partes) {
    const t = textoPdf(`${p.rotulo} ${(p.fracao * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
    const w = c.f.widthOfTextAtSize(t, 8) + 22;
    if (lx + w > M + LARG) { lx = M; c.y -= 13; }
    c.page.drawRectangle({ x: lx, y: c.y - 7.5, width: 7, height: 7, color: hex(p.cor) });
    c.page.drawText(t, { x: lx + 11, y: c.y - 7, size: 8, font: c.f, color: COR.suave });
    lx += w;
  }
  c.y -= 22;
}

function totalDestaque(c: Ctx, r: ResultadoCalculo) {
  const h = 60;
  espaco(c, h + 14);
  caixa(c, M, c.y, LARG, h, { fill: COR.brandEscuro, r: 10 });
  texto(c, "TOTAL DEVIDO", M + 18, c.y - 24, { tam: 8.5, bold: true, cor: COR.brand100 });
  texto(c, "Arredondado em centavos", M + 18, c.y - 40, { tam: 8, cor: COR.brand100 });
  texto(c, brl(r.totalCentavos), M + LARG - 18, c.y - 39, { tam: 24, bold: true, cor: COR.branco, dir: true, max: LARG - 170 });
  c.y -= h + 14;
}

function avisos(c: Ctx, r: ResultadoCalculo, info: InfoSeriePdf) {
  if (r.avisos.length) {
    const tam = 8.5;
    const linhas = r.avisos.flatMap((a) => quebrar(`•  ${a}`, c.f, tam, LARG - 28));
    const h = linhas.length * tam * 1.45 + 26;
    espaco(c, h + 8);
    caixa(c, M, c.y, LARG, h, { fill: COR.aviso50, borda: hex("#f3d5b5"), r: 8 });
    texto(c, "Atenção", M + 14, c.y - 15, { tam: 9, bold: true, cor: COR.aviso });
    let y = c.y - 18;
    for (const l of linhas) { y -= tam * 1.45; texto(c, l, M + 14, y, { tam, cor: COR.aviso }); }
    c.y -= h + 8;
  }
  paragrafo(c, AVISO_GERAL, { tam: 8.5, cor: COR.suave, entre: 1 });
  const fontes = Object.entries(info)
    .map(([k, v]) => `${SERIES_SGS[k as SerieKey]?.nome ?? k}: último publicado ${v?.ultimo ? mesBR(v.ultimo) : "—"} (${v?.fonte ?? "—"})`)
    .join(" · ");
  paragrafo(c, `Índices: Banco Central do Brasil (SGS).${fontes ? ` ${fontes}` : ""}`, { tam: 7.5, cor: COR.suave, entre: 12 });
}

const COLS = [
  { t: "Mês", w: 54, dir: false },
  { t: "Índice do mês", w: 70, dir: true },
  { t: "Fator acumulado", w: 78, dir: true },
  { t: "Valor corrigido", w: 0, dir: true },   // ocupa o resto
  { t: "Juros do mês", w: 64, dir: true },
  { t: "Juros do mês (R$)", w: 110, dir: true },
];
COLS[3].w = LARG - COLS.reduce((s, x) => s + x.w, 0);

function tabelaMemoria(c: Ctx, p: ResultadoCalculo["parcelas"][number], indice: number) {
  const pag = p.tipo === "pagamento";
  // Cabeçalho da parcela
  const tituloA = `${pag ? "Pagamento" : "Parcela"} ${indice}${p.descricao ? ` · ${p.descricao}` : ""}`;
  const tituloB = `${brl(p.valor)} em ${dataBR(p.data)}`;
  const tituloC = `corrigido ${brl(p.corrigido)} + juros ${brl(p.juros)} = ${brl(p.atualizado)}`;
  espaco(c, 100);
  const hT = 40;
  caixa(c, M, c.y, LARG, hT, { fill: pag ? hex("#fdecea") : COR.brand50, r: 8 });
  c.page.drawRectangle({ x: M, y: c.y - hT, width: 3.5, height: hT, color: pag ? COR.perigo : COR.brand });
  texto(c, tituloA, M + 14, c.y - 16, { tam: 10, bold: true, cor: pag ? COR.perigo : COR.brandEscuro, max: LARG / 2 });
  texto(c, tituloB, M + LARG - 12, c.y - 16, { tam: 9, bold: true, dir: true, max: LARG / 2 - 20 });
  texto(c, tituloC, M + 14, c.y - 31, { tam: 8, cor: COR.suave, max: LARG - 28 });
  c.y -= hT + 4;

  const tam = 8, alt = 14;
  const linha = (vals: string[], o: { bold?: boolean; cor?: RGB; fundo?: RGB }) => {
    if (o.fundo) c.page.drawRectangle({ x: M, y: c.y - 4, width: LARG, height: alt, color: o.fundo });
    let x = M;
    vals.forEach((v, i) => {
      const col = COLS[i];
      const pad = 6;
      texto(c, v, col.dir ? x + col.w - pad : x + pad, c.y, { tam, bold: o.bold, cor: o.cor, dir: col.dir, max: col.w - pad * 2 });
      x += col.w;
    });
  };
  const cabecalhoTabela = () => {
    c.y -= alt;
    linha(COLS.map((x) => x.t), { bold: true, cor: COR.suave, fundo: COR.sunken });
  };
  cabecalhoTabela();
  p.linhas.forEach((l, i) => {
    if (espaco(c, alt + 2)) cabecalhoTabela();
    c.y -= alt;
    linha([
      mesBR(l.mes),
      `${l.indicePct === null ? "—" : pct(l.indicePct)}${l.estimado ? " *" : ""}`,
      fator6(l.fatorAcumulado),
      brl(l.valorCorrigido),
      l.jurosPct ? pct(l.jurosPct) : "—",
      l.jurosValor ? brl(l.jurosValor) : "—",
    ], { fundo: i % 2 ? COR.canvas : undefined });
  });
  if (espaco(c, alt + 2)) cabecalhoTabela();
  c.y -= alt + 2;
  linha(["Total", "", fator6(p.fator), brl(p.corrigido), pct(p.jurosPct), brl(p.juros)], { bold: true, fundo: pag ? hex("#fdecea") : COR.brand100 });
  c.y -= 4;
  if (p.linhas.some((l) => l.estimado)) paragrafo(c, "* Índice ainda não publicado: repetido o último disponível.", { tam: 7.5, cor: COR.suave });
  if (p.jurosDesde) paragrafo(c, `Juros desde ${dataBR(p.jurosDesde)}.`, { tam: 7.5, cor: COR.suave });
  c.y -= 12;
}

export async function gerarPdfCalculo(i: {
  entrada: EntradaCalculo; resultado: ResultadoCalculo; info: InfoSeriePdf; referencia?: string | null; geradoEm: string;
}): Promise<Uint8Array> {
  const { entrada: e, resultado: r } = i;
  const doc = await PDFDocument.create();
  const titulo = `Atualização de débito até ${dataBR(e.dataFinal)}`;
  doc.setTitle(textoPdf(titulo));
  doc.setSubject(textoPdf(i.referencia?.trim() || "Calculadora judicial"));
  doc.setCreator("advogando.io");
  doc.setProducer("advogando.io");
  const c: Ctx = {
    doc, page: doc.addPage(A4), y: A4[1] - M,
    f: await doc.embedFont(StandardFonts.Helvetica), fb: await doc.embedFont(StandardFonts.HelveticaBold),
    titulo: `${titulo}${i.referencia?.trim() ? ` · ${i.referencia.trim()}` : ""}`,
  };

  cabecalho(c, e, r, i.referencia);
  cartoes(c, e, r);
  barraComposicao(c, e, r);
  totalDestaque(c, r);
  avisos(c, r, i.info);

  espaco(c, 120);
  texto(c, "Memória de cálculo", M, c.y - 14, { tam: 14, bold: true });
  c.y -= 18;
  paragrafo(c, "Por parcela, mês a mês. Fator e valor corrigido acumulados até o mês; juros do mês sobre o valor corrigido final.", { tam: 8.5, cor: COR.suave, entre: 10 });
  let nL = 0, nP = 0;
  for (const p of r.parcelas) tabelaMemoria(c, p, p.tipo === "pagamento" ? ++nP : ++nL);

  // Rodapé em todas as páginas
  const paginas = doc.getPages();
  paginas.forEach((pg, n) => {
    pg.drawLine({ start: { x: M, y: 32 }, end: { x: A4[0] - M, y: 32 }, thickness: 0.6, color: COR.linha });
    const esq = textoPdf(`Gerado pelo advogando.io em ${dataBR(i.geradoEm)} · Arredondamento em centavos apenas no total.`);
    pg.drawText(esq, { x: M, y: 20, size: 7.5, font: c.f, color: COR.suave });
    const dir = textoPdf(`Página ${n + 1} de ${paginas.length}`);
    pg.drawText(dir, { x: A4[0] - M - c.fb.widthOfTextAtSize(dir, 7.5), y: 20, size: 7.5, font: c.fb, color: COR.brandEscuro });
  });
  return doc.save();
}
