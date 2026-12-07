/**
 * Popup: lê a aba atual (só quando a pessoa clica no ícone, pela permissão activeTab), mostra o que dá para
 * enviar (texto selecionado, PDF da aba ou texto da página) e entrega ao service worker, que abre o painel.
 */
import { FONTES, PAINEL, PDF_MAX_BYTES, urlDoProcesso, TEXTO_MAX, TEXTO_MIN, detectarFonte, ehJusBr, limparTexto, nomeDePdf, numerosNoTexto } from "./nucleo.js";

/** Permissão opcional para ler quadros de outro domínio da Justiça (o PJe às vezes abre a intimação num quadro). */
const PERMISSAO_JUS = { origins: ["https://*.jus.br/*"] };

const $ = (id) => document.getElementById(id);
const conteudo = $("conteudo");
const usar = (idTemplate) => { conteudo.replaceChildren($(idTemplate).content.cloneNode(true)); };

/** Roda dentro de cada quadro da página: seleção, texto visível e tipo do documento. */
function lerQuadro() {
  const sel = String(getSelection()?.toString() ?? "");
  const corpo = document.body ? document.body.innerText : "";
  return { sel, pagina: String(corpo ?? "").slice(0, 200000), tipo: document.contentType, url: location.href, quadros: window.frames.length };
}

async function lerAba(tabId) {
  try {
    const r = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: lerQuadro });
    return r.map((x) => ({ ...(x.result ?? {}), frameId: x.frameId })).filter((x) => typeof x.sel === "string");
  } catch {
    try {
      const [x] = await chrome.scripting.executeScript({ target: { tabId }, func: lerQuadro });
      return x?.result ? [{ ...x.result, frameId: 0 }] : [];
    } catch {
      return [];
    }
  }
}

const maior = (lista, campo) => lista.reduce((a, b) => (String(b[campo] ?? "").trim().length > String(a?.[campo] ?? "").trim().length ? b : a), null);

/** ArrayBuffer → base64 em blocos (não estoura a pilha com PDFs grandes). */
function paraBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Baixa o PDF de dentro da própria aba (mesma origem, com a sessão do tribunal), pela permissão activeTab.
 * Devolve { base64, tipo, tamanho } ou { erro }. Roda na página: precisa ser autossuficiente.
 */
async function baixarNaAba(limite) {
  try {
    const r = await fetch(location.href, { credentials: "include" });
    if (!r.ok) return { erro: "http " + r.status };
    const buf = await r.arrayBuffer();
    if (buf.byteLength > limite) return { erro: "grande" };
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { base64: btoa(s), tipo: r.headers.get("content-type") ?? "", tamanho: buf.byteLength };
  } catch (e) {
    return { erro: String(e) };
  }
}

async function baixarPdf(aba) {
  const url = aba.url;
  const nome = nomeDePdf(decodeURIComponent(new URL(url).pathname.split("/").pop() || "intimacao.pdf"));
  // 1º: dentro da aba. 2º: daqui do popup (funciona quando a pessoa liberou os sites .jus.br).
  try {
    const [x] = await chrome.scripting.executeScript({ target: { tabId: aba.id }, func: baixarNaAba, args: [PDF_MAX_BYTES] });
    const r = x?.result;
    if (r?.erro === "grande") throw new Error("O PDF passa de 4 MB. Selecione o texto da intimação e envie o texto.");
    if (r?.base64 && atob(r.base64.slice(0, 8)).startsWith("%PDF-")) return { nome, base64: r.base64 };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("O PDF passa")) throw e;
  }
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error("Não foi possível baixar o PDF desta aba. Baixe o arquivo e envie pelo painel, ou selecione o texto.");
  const tipo = res.headers.get("content-type") ?? "";
  const buf = await res.arrayBuffer();
  if (buf.byteLength > PDF_MAX_BYTES) throw new Error("O PDF passa de 4 MB. Selecione o texto da intimação e envie o texto.");
  const cab = new Uint8Array(buf.slice(0, 5));
  const ehPdf = String.fromCharCode(...cab) === "%PDF-";
  if (!ehPdf && !/pdf/i.test(tipo)) throw new Error("Esta aba não tem um PDF que dê para ler. Selecione o texto da intimação.");
  return { nome, base64: paraBase64(buf) };
}

(async () => {
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!aba?.id || !/^https?:/i.test(aba.url ?? "") || (aba.url ?? "").startsWith(PAINEL)) return usar("t-sem-pagina");

  const quadros = await lerAba(aba.id);
  const principal = quadros.find((q) => q.frameId === 0) ?? quadros[0] ?? { sel: "", pagina: "", tipo: "", url: aba.url };
  const comSelecao = maior(quadros, "sel");
  const selecao = limparTexto(comSelecao?.sel ?? "");
  const comTexto = maior(quadros, "pagina");
  const pagina = limparTexto(comTexto?.pagina ?? "");
  let caminho = "";
  try { caminho = new URL(aba.url).pathname; } catch {}
  const ehPdf = principal.tipo === "application/pdf" || /\.pdf$/i.test(caminho);
  if (!quadros.length && !ehPdf) return usar("t-sem-pagina");

  usar("t-form");
  const host = new URL(aba.url).hostname;
  $("host").textContent = host;

  // De onde veio: pelo endereço do quadro com a seleção (PJe às vezes abre a intimação num quadro de outro host)
  const fonteDetectada = detectarFonte(comSelecao?.sel?.trim() ? comSelecao.url : aba.url);
  const selFonte = $("fonte");
  for (const f of FONTES) selFonte.add(new Option(f.label, f.v, false, f.v === fonteDetectada));
  $("selo-fonte").textContent = FONTES.find((f) => f.v === fonteDetectada)?.label ?? "Outro sistema";

  const opSel = $("op-selecao"), opPdf = $("op-pdf"), opPag = $("op-pagina");
  if (selecao.length >= TEXTO_MIN) { opSel.hidden = false; $("tam-selecao").textContent = `${selecao.length.toLocaleString("pt-BR")} caracteres`; }
  if (ehPdf) opPdf.hidden = false;
  if (pagina.length >= TEXTO_MIN && !ehPdf) opPag.hidden = false;
  if (selecao.length < TEXTO_MIN) {
    $("dica-selecao").hidden = false;
    // Página com quadros de outro domínio da Justiça: o popup não lê a seleção lá dentro sem a permissão opcional.
    const temQuadros = quadros.some((q) => (q.quadros ?? 0) > 0);
    if (temQuadros && ehJusBr(aba.url) && !(await chrome.permissions.contains(PERMISSAO_JUS))) {
      const b = $("permitir");
      b.hidden = false;
      b.addEventListener("click", async () => { if (await chrome.permissions.request(PERMISSAO_JUS)) location.reload(); });
    }
  }
  if (opSel.hidden && opPdf.hidden && opPag.hidden) {
    $("escolha").hidden = true;
    $("enviar").hidden = true;
  }
  const inicial = !opSel.hidden ? "selecao" : !opPdf.hidden ? "pdf" : null;
  if (inicial) document.querySelector(`input[name=tipo][value=${inicial}]`).checked = true;

  const textoDe = (tipo) => (tipo === "selecao" ? selecao : tipo === "pagina" ? pagina : "");
  const escolhido = () => document.querySelector("input[name=tipo]:checked")?.value ?? null;

  function atualizar() {
    const tipo = escolhido();
    const t = textoDe(tipo);
    $("previa").hidden = !t;
    $("previa-texto").textContent = t.length > 600 ? t.slice(0, 600) + "…" : t;
    const nums = numerosNoTexto(t || pagina);
    const selNum = $("numero");
    selNum.replaceChildren(new Option("Ler do texto", ""), ...nums.slice(0, 6).map((n, i) => new Option(n, n, false, i === 0)));
    $("campo-numero").hidden = !nums.length;
    $("processo-acoes").hidden = !nums.length;
    $("erro").hidden = true;
  }
  document.querySelectorAll("input[name=tipo]").forEach((r) => r.addEventListener("change", atualizar));
  atualizar();

  const irAoProcesso = (cadastrar) => async (e) => {
    e.preventDefault();
    const n = $("numero").value || numerosNoTexto(textoDe(escolhido()) || pagina)[0];
    if (n) await chrome.tabs.create({ url: urlDoProcesso(n, cadastrar), index: aba.index + 1, openerTabId: aba.id });
  };
  $("abrir-processo").addEventListener("click", irAoProcesso(false));
  $("cadastrar-processo").addEventListener("click", irAoProcesso(true));

  const erro = (msg) => { $("erro").textContent = msg; $("erro").hidden = false; };

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const tipo = escolhido();
    if (!tipo) return erro("Escolha o que enviar.");
    const botao = $("enviar");
    botao.disabled = true;
    botao.textContent = tipo === "pdf" ? "Lendo o PDF…" : "Abrindo o Advogando…";
    try {
      const entrada = {
        tipo: tipo === "pdf" ? "pdf" : "texto",
        fonte: selFonte.value,
        numero: $("numero").value,
        pagina: aba.url,
        ...(tipo === "pdf" ? { pdf: await baixarPdf(aba) } : { texto: textoDe(tipo).slice(0, TEXTO_MAX) }),
      };
      const r = await chrome.runtime.sendMessage({ tipo: "enviar", entrada, aba: { id: aba.id, index: aba.index } });
      if (!r?.ok) throw new Error(r?.erro ?? "Não foi possível abrir o Advogando. Tente de novo.");
      usar("t-enviado");
    } catch (err) {
      erro(err instanceof Error ? err.message : String(err));
      botao.disabled = false;
      botao.textContent = "Conferir no Advogando";
    }
  });
})();
