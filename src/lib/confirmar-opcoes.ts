/** Opções da pergunta de confirmação do app (src/components/app/confirmar.tsx). Funções puras, testadas em tests/confirmar-opcoes.test.ts. */
export type OpcoesConfirmar = {
  titulo: string;
  texto?: string;
  /** Rótulo do botão principal. */
  ok?: string;
  /** Rótulo do botão de voltar. */
  cancelar?: string;
  /** Ação destrutiva: botão principal vermelho. */
  perigo?: boolean;
  /** Só informa (um botão "Entendi"), como o window.alert. */
  soAviso?: boolean;
};

const DESTRUTIVO = /^(excluir|apagar|remover|revogar|anonimizar|desfazer|desconectar|descartar|cancelar|parar|encerrar|arquivar|sair)\b/i;
const VERBO = /^([A-Za-zÀ-ÿ]+r)\b/; // infinitivo no início: "Excluir", "Gerar", "Mover"…

/** Divide "Pergunta? Explicação." em título e texto, e escolhe rótulos. Exportada para testes. */
export function montarOpcoes(entrada: string | OpcoesConfirmar): OpcoesConfirmar {
  if (typeof entrada !== "string") return { ...derivar(entrada.titulo), ...tirarIndefinidos(entrada), titulo: entrada.titulo };
  const s = entrada.trim();
  const i = s.indexOf("?");
  const titulo = i > 0 && i < s.length - 1 ? s.slice(0, i + 1) : s;
  const texto = i > 0 && i < s.length - 1 ? s.slice(i + 1).trim() : undefined;
  return { ...derivar(titulo), titulo, texto };
}

function derivar(titulo: string): Omit<OpcoesConfirmar, "titulo"> {
  const perigo = DESTRUTIVO.test(titulo);
  const verbo = titulo.match(VERBO)?.[1];
  // "Cancelar o convite?": o principal não pode se chamar "Cancelar" ao lado do botão de voltar.
  if (verbo && /^cancelar$/i.test(verbo)) return { ok: "Sim, cancelar", cancelar: "Voltar", perigo };
  return { ok: verbo ? verbo[0].toUpperCase() + verbo.slice(1).toLowerCase() : "Continuar", cancelar: "Cancelar", perigo };
}

const tirarIndefinidos = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

