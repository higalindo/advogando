/**
 * Service worker da extensão.
 *  - Menu do botão direito: "Enviar a intimação selecionada ao Advogando", "Cadastrar este processo no Advogando"
 *    e "Procurar este processo no Advogando" (os dois últimos só com número de processo válido: é o único dado que
 *    vai no endereço do painel).
 *  - Guarda a intimação capturada em chrome.storage.session (só na memória do navegador) até o painel pedir;
 *    entrega UMA vez e apaga. Um alarme apaga em VALIDADE_MS se ninguém pedir; fechar o navegador também apaga.
 *  - Só a ponte (ponte.js, no domínio do painel) e as páginas da própria extensão podem pedir ou guardar.
 * Nada é enviado a servidor nenhum por aqui: quem grava é o próprio painel, quando a pessoa clica em
 * "Incluir na caixa", com a sessão dela.
 */
import { PAINEL, VALIDADE_MS, detectarFonte, envioValido, montarEnvio, numerosNoTexto, urlDoProcesso } from "./nucleo.js";

const CHAVE = "pendente";
const ALARME = "apagar-pendente";
const MENU_ENVIAR = "enviar-selecao";
const MENU_PROCURAR = "procurar-processo";
const MENU_CADASTRAR = "cadastrar-processo";

/**
 * Quem lê e grava a CHAVE passa por aqui, um de cada vez: duas entregas simultâneas ("pegar" de duas abas)
 * não podem receber a mesma intimação.
 */
let fila = Promise.resolve();
const emSerie = (fn) => {
  const r = fila.then(fn, fn);
  fila = r.catch(() => {});
  return r;
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_ENVIAR, title: "Enviar a intimação selecionada ao Advogando", contexts: ["selection"] });
    chrome.contextMenus.create({ id: MENU_CADASTRAR, title: "Cadastrar este processo no Advogando", contexts: ["selection"] });
    chrome.contextMenus.create({ id: MENU_PROCURAR, title: "Procurar este processo no Advogando", contexts: ["selection"] });
  });
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARME) emSerie(() => chrome.storage.session.remove(CHAVE));
});

/** Ao acordar, descarta o que já venceu (o alarme pode ter tocado com o worker parado). */
emSerie(() => lerPendente());

/** Lê a seleção com as quebras de linha (info.selectionText vem achatado). Quadro de outro domínio: "". */
async function selecaoDoQuadro(tabId, frameId) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId ?? 0] },
      func: () => String(getSelection()?.toString() ?? ""),
    });
    return typeof r?.result === "string" ? r.result : "";
  } catch {
    return "";
  }
}

/** Aviso curto no ícone (vermelho, some em 8 s), para o menu do botão direito. */
async function avisarNoIcone(tabId, texto) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#b42318", tabId });
    await chrome.action.setBadgeText({ text: "!", tabId });
    await chrome.action.setTitle({ title: texto, tabId });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: "", tabId }).catch(() => {});
      chrome.action.setTitle({ title: "Enviar intimação ao Advogando", tabId }).catch(() => {});
    }, 8000);
  } catch {}
}

/** Guarda a intimação, agenda a exclusão e abre o painel numa aba nova, ao lado da atual. */
async function guardarEAbrir(dados, aba) {
  await emSerie(async () => {
    await chrome.storage.session.set({ [CHAVE]: { dados, redirecionado: false } });
    await chrome.alarms.create(ALARME, { when: Date.now() + VALIDADE_MS });
  });
  await chrome.tabs.create({
    url: `${PAINEL}/publicacoes?colar=extensao`,
    ...(aba && Number.isInteger(aba.id) && Number.isInteger(aba.index) ? { index: aba.index + 1, openerTabId: aba.id } : {}),
  });
}

chrome.contextMenus.onClicked.addListener(async (info, aba) => {
  if (!aba?.id) return;
  if (info.menuItemId === MENU_PROCURAR || info.menuItemId === MENU_CADASTRAR) {
    const num = numerosNoTexto(String(info.selectionText ?? ""))[0];
    if (!num) return avisarNoIcone(aba.id, "Selecione um número de processo válido (NNNNNNN-DD.AAAA.J.TR.OOOO).");
    await chrome.tabs.create({ url: urlDoProcesso(num, info.menuItemId === MENU_CADASTRAR), index: aba.index + 1, openerTabId: aba.id });
    return;
  }
  if (info.menuItemId !== MENU_ENVIAR) return;
  const texto = (await selecaoDoQuadro(aba.id, info.frameId)) || String(info.selectionText ?? "");
  const r = montarEnvio({ tipo: "texto", texto, fonte: detectarFonte(info.frameUrl || aba.url), numero: numerosNoTexto(texto)[0] ?? "", pagina: info.frameUrl || aba.url });
  if (!r.ok) return avisarNoIcone(aba.id, r.erro);
  await guardarEAbrir(r.dados, aba);
});

/** Quem está falando: a ponte (aba do painel) ou uma página da própria extensão (popup). */
const daPonte = (s) => s?.id === chrome.runtime.id && s.origin === PAINEL && !!s.tab;
const daExtensao = (s) => s?.id === chrome.runtime.id && typeof s.url === "string" && s.url.startsWith(`chrome-extension://${chrome.runtime.id}/`);

/** Páginas do painel em que a ponte não deve redirecionar (login, cadastro e primeiros passos). */
const SEM_REDIRECIONAR = /^\/(app\/)?(entrar|comecar|auth|convite|onboarding)(\/|$)/;

async function lerPendente() {
  const { [CHAVE]: p } = await chrome.storage.session.get(CHAVE);
  if (!p) return null;
  if (!envioValido(p.dados)) {
    await chrome.storage.session.remove(CHAVE);
    await chrome.alarms.clear(ALARME);
    return null;
  }
  return p;
}

chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  (async () => {
    if (!msg || typeof msg !== "object") return null;
    if (msg.tipo === "enviar" && daExtensao(sender)) {
      // Popup: confere de novo aqui (não confia no que veio) e abre o painel.
      const r = montarEnvio(msg.entrada ?? {});
      if (!r.ok) return { ok: false, erro: r.erro };
      await guardarEAbrir(r.dados, msg.aba ?? null);
      return { ok: true };
    }
    if (!daPonte(sender)) return null;
    if (msg.tipo === "pendente") {
      // A pessoa pode ter caído no login: depois de entrar, leva UMA vez para a tela de colar.
      return emSerie(async () => {
        const p = await lerPendente();
        if (!p) return { redirecionar: false };
        let caminho = "/";
        try { caminho = new URL(sender.url).pathname; } catch {}
        if (SEM_REDIRECIONAR.test(caminho)) return { redirecionar: false };
        const redirecionar = !msg.naTela && !p.redirecionado;
        if (!p.redirecionado) await chrome.storage.session.set({ [CHAVE]: { ...p, redirecionado: true } });
        return { redirecionar };
      });
    }
    if (msg.tipo === "pegar") {
      // Entrega uma vez só e apaga, sem deixar outra entrega ler no meio.
      return emSerie(async () => {
        const p = await lerPendente();
        if (!p) return { dados: null };
        await chrome.storage.session.remove(CHAVE);
        await chrome.alarms.clear(ALARME);
        return { dados: p.dados };
      });
    }
    return null;
  })().then(responder, () => responder(null));
  return true;
});
