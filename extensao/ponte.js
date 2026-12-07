/**
 * Ponte entre a extensão e o painel. Roda só em https://app.advogando.io (ver manifest.json).
 *  1. Marca a página: <html data-advogando-extensao="1.0.0">, para o painel saber que a extensão está instalada.
 *  2. Quando o diálogo "Colar intimação" do painel avisa que está pronto (postMessage "extensao:pronto"),
 *     pede ao service worker a intimação capturada e a entrega ao diálogo (postMessage "extensao:intimacao").
 *  3. Se a pessoa caiu no login, depois de entrar leva uma vez para a tela de colar.
 * A ponte não lê nada da página do painel e não envia nada a servidor nenhum.
 */
(() => {
  const ORIGEM = location.origin;
  try { document.documentElement.dataset.advogandoExtensao = chrome.runtime.getManifest().version; } catch {}

  // Extensão atualizada ou recarregada: o contexto antigo some e sendMessage lança na hora.
  const pedir = (m) => { try { return chrome.runtime.sendMessage(m).catch(() => null); } catch { return Promise.resolve(null); } };
  const naTelaDeColar = () =>
    /^\/(app\/)?publicacoes\/?$/.test(location.pathname) && new URLSearchParams(location.search).get("colar") === "extensao";
  // Só entrega na página que ABRIU como tela de colar (o painel limpa o ?colar logo depois; por isso guarda aqui).
  const abriuNaTela = naTelaDeColar();

  window.addEventListener("message", async (ev) => {
    if (ev.source !== window || ev.origin !== ORIGEM) return;
    const d = ev.data;
    if (!d || typeof d !== "object" || d.origem !== "advogando-painel" || d.tipo !== "extensao:pronto") return;
    const r = abriuNaTela ? await pedir({ tipo: "pegar" }) : null;
    window.postMessage({ origem: "advogando-extensao", tipo: "extensao:intimacao", dados: r?.dados ?? null }, ORIGEM);
  });

  pedir({ tipo: "pendente", naTela: abriuNaTela }).then((r) => {
    if (r?.redirecionar && !naTelaDeColar()) location.assign(`${ORIGEM}/publicacoes?colar=extensao`);
  });
})();
