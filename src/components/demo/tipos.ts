/**
 * ============================================================================================================
 * CONTRATO DAS TELAS — demonstração navegável do painel (rota pública /demonstracao)
 * ============================================================================================================
 *
 * O QUE É
 *   Uma cópia navegável do painel, dentro do site, sem conta e sem rede. Os dados são 100% fictícios, montados
 *   no servidor por `montarDados(hojeISO)` (dados.ts) e entregues ao cliente como props. Tudo o que a pessoa faz
 *   fica só na memória da aba (um reducer em contexto.tsx): nada de localStorage, fetch, server action ou cookie.
 *
 * ARQUIVOS
 *   tipos.ts       este arquivo: tipos, rótulos e o contrato. Sem "use client".
 *   formato.ts     formatadores puros (data, moeda, CNJ). Sem "use client".
 *   dados.ts       montarDados(hojeISO): DadosDemo. Puro, roda no servidor e nos testes.
 *   seletores.ts   contas derivadas dos dados (contadores, situação do prazo, resumo financeiro...). Puro.
 *   contexto.tsx   "use client": DemoProvider + useDemo().
 *   pecas.tsx      "use client": peças visuais compartilhadas; reexporta formato.ts e seletores.ts.
 *   demo.tsx       "use client": <Demo dados />: barra de controle, moldura, casco do painel, busca, avisos.
 *   telas/<key>.tsx  UMA tela por arquivo. Cada agente edita SÓ o seu arquivo de tela.
 *
 * COMO UMA TELA É ESCRITA
 *   - Arquivo src/components/demo/telas/<key>.tsx, começando com "use client".
 *   - Exporta UMA função SEM PROPS, com o nome exato que o demo.tsx já importa:
 *       hoje → TelaHoje · publicacoes → TelaPublicacoes · agenda → TelaAgenda · board → TelaBoard ·
 *       processos → TelaProcessos · clientes → TelaClientes · financeiro → TelaFinanceiro · indicadores → TelaIndicadores
 *   - Tudo vem de `useDemo()`, importado de "@/components/demo/contexto".
 *   - A tela devolve um fragmento/div simples. O casco (demo.tsx) já fornece a área rolável e o respiro lateral
 *     (px-4 py-5 no celular, px-8 py-7 no computador). NÃO crie outro contêiner com altura fixa nem outra rolagem
 *     vertical de página; rolagem horizontal local (ex.: colunas do board) pode, com overflow-x-auto.
 *   - Comece a tela com <CabecalhoDaTela titulo="..." subtitulo="..." acoes={...} /> (pecas.tsx).
 *   - Estado local de interface (aba, filtro, item aberto) pode ser useState na própria tela. Se o estado precisa
 *     sobreviver à navegação ou aparecer na "barra de endereço", use a rota: ir({ tela, id, aba }).
 *   - Proibido nas telas: fetch, server actions, next/navigation, next/link para dentro do painel, localStorage,
 *     window.location, `new Date()` / Date.now() (o "hoje" é `dados.hoje`, senão a hidratação quebra), ids
 *     aleatórios (Math.random, crypto), imagens externas, dependências novas.
 *   - Não edite os outros arquivos da pasta. Se faltar um dado, derive com useMemo dentro da sua tela.
 *
 * useDemo() — nomes exatos
 *   dados: DadosDemo            estado atual (já com as alterações que a pessoa fez). Trate como IMUTÁVEL.
 *   hoje: string                atalho para dados.hoje ("AAAA-MM-DD", dia civil em Brasília).
 *   rota: Rota                  { tela, id?, aba? } atual.
 *   podeVoltar: boolean         há para onde voltar (histórico da demo ou detalhe aberto por `id`).
 *   modo: Modo                  "computador" | "celular" (qual moldura está ativa). Para LAYOUT prefira as
 *                               variantes de container; use `modo` só quando o comportamento muda (ex.: arrastar).
 *   camada: HTMLElement | null  onde as peças Gaveta e Dialogo se desenham (portal). As telas não usam direto.
 *   ir(rota | telaId)           navega: ir("agenda"), ir({ tela: "processos", id: "proc-01" }),
 *                               ir({ tela: "publicacoes", id: "pub-03" }), ir({ tela: "processos", id, aba: "prazos" }).
 *   voltar()                    volta uma entrada no histórico; sem histórico, fecha o detalhe (tira o `id`).
 *   avisar(mensagem, tom?)      toast dentro da moldura. tom: "ok" (padrão) | "info" | "alerta". Some sozinho.
 *   marcarPublicacaoLida(id)            publicação → lida.
 *   confirmarPrazoDaPublicacao(id)      confirma o prazo sugerido (status "confirmado") e/ou a audiência sugerida
 *                                       (evento "confirmado") daquela publicação, marca como lida e registra um
 *                                       andamento no processo. A partir daí aparece como confirmado na Agenda/Hoje.
 *                                       Se o prazo ainda não tem cartão no Board, cria a tarefa ligada a ele
 *                                       (vencimento na meta interna), como no painel real.
 *   confirmarPrazo(id)                  o mesmo, pelo id do Prazo ou do Evento sugerido; serve também para o
 *                                       que foi lançado à mão, sem publicação de origem.
 *   concluirPrazo(id)                   prazo → "concluido" (concluidoEm = hoje), registra andamento e move para
 *                                       "Concluído" os cartões do board ligados a esse prazo.
 *   moverCartao(id, coluna)             cartão do board → coluna ("a_fazer" | "fazendo" | "revisao" | "concluido").
 *   marcarRecebido(idLancamento)        lançamento → "pago" com pagoEm = hoje (serve para receita e despesa).
 *   adicionarTarefa(titulo, extras?)    cria um cartão em "A fazer". extras: { descricao, coluna, prioridade,
 *                                       responsavelId, processoId, prazoId, vencimento }.
 *   definirModo(modo) · reiniciar()     usados pela barra de controle (demo.tsx). As telas não chamam.
 *   Ação que a demonstração não executa (editar, excluir, exportar...): avisar(AVISO_SO_NA_CONTA, "info"), de tipos.ts.
 *   As ações NÃO mostram toast sozinhas: depois de agir, a tela chama avisar("Prazo confirmado na agenda.").
 *   Ações são idempotentes (chamar duas vezes não duplica nada) e ignoram ids que não existem.
 *
 * ROTAS E DETALHES
 *   rota.id é o item aberto na tela: em "processos" o id de um Processo; em "clientes" o de um Cliente; em
 *   "publicacoes" o de uma Publicacao; em "agenda" o de um Prazo ou Evento; em "board" o de uma Tarefa; em
 *   "financeiro" o de um Lancamento. A busca do topo navega para ir({ tela: "processos", id }) e
 *   ir({ tela: "clientes", id }): essas duas telas PRECISAM abrir o detalhe quando rota.id vem preenchido.
 *   Para fechar uma GAVETA aberta por rota: fecharDetalhe() (fica na tela, mesmo vindo de outra); página inteira de
 *   detalhe (Processos, Clientes): voltar(). Anterior/próxima dentro de um detalhe: substituir(rota), sem empilhar. rota.aba é livre (cada tela define as suas).
 *   Ids são estáveis: "proc-01".."proc-12", "cli-01".., "pub-01".., "prazo-01".., "ev-01".., "tar-01"..,
 *   "lan-01".., "pes-01"..; cartões criados pela pessoa recebem "tar-n1", "tar-n2"...
 *
 * RESPONSIVIDADE (regra central)
 *   A moldura é um container query chamado "demo" (classe "@container/demo" no elemento de 1120px ou 390px).
 *   Dentro das telas é PROIBIDO usar variantes de viewport (sm: md: lg: xl: 2xl: max-sm: ...). Use SÓ variantes
 *   de container do Tailwind v4:
 *     base (sem prefixo)  = celular (390px)
 *     @3xl/demo:          = computador (container >= 48rem)
 *   Ex.: "grid grid-cols-1 gap-3 @3xl/demo:grid-cols-3", "hidden @3xl/demo:block", "@3xl/demo:hidden".
 *   (A classe `input` do projeto traz um sm: interno de tamanho de fonte; pode usar mesmo assim.)
 *   - Nada de position: fixed, nem portal para document.body. Gavetas e diálogos: peças <Gaveta> e <Dialogo>,
 *     que se desenham na camada absoluta da moldura. Menus pequenos: "absolute" dentro de um pai "relative".
 *     Toast: avisar() (no celular aparece no topo; no computador, no canto inferior esquerdo).
 *     Dentro de Gaveta/Dialogo, marque o campo que deve receber o foco ao abrir com o atributo data-foco-inicial.
 *   - Nada de unidades de viewport (vw, vh, dvh, 100vw): a moldura é escalada com transform. Use % e rem/px.
 *   - Não conte com uma altura fixa: a área útil tem 1120 x 700 no computador e 390 x 780 no celular, mas num
 *     telefone de verdade a altura do "telefone" cai para até 560. O conteúdo rola; nada deve depender da altura.
 *   - No celular nada estoura a largura: min-w-0 nos filhos de flex/grid, truncate, flex-wrap, e
 *     [overflow-wrap:anywhere] em CNJ e nomes longos (a peça <Cnj> já faz). Tabelas largas viram cartões/lista
 *     no celular. Alvos de toque >= 40px (h-10 / min-h-10). Gap mínimo de 8px (gap-2) entre controles vizinhos.
 *   - Acessível por teclado: botões de verdade (<button type="button">), foco visível
 *     (focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand), aria-label em botão
 *     só com ícone, aria-pressed/aria-current em alternâncias e abas (a peça <Abas> já faz).
 *   - Movimento: só as classes do projeto (app-escada, app-pop, app-carimbo...) ou `motion-safe:`; a regra global
 *     de prefers-reduced-motion já desliga animações.
 *
 * VISUAL
 *   Classes utilitárias do projeto (src/app/globals.css): card, card-raised, btn-primary, btn-brand, btn-ghost,
 *   btn-link, badge, eyebrow, input, label, hint, text-title-1/2/3, text-heading, text-body, text-ui, text-small,
 *   text-caption, text-data, mono, tabular; cores ink, ink-2, muted, line, canvas, sheet, sunken, brand(-50/-700),
 *   warn, danger, success, info, deadline-critical/soon/ok (+ -bg e -line), tag-<cor> (+ -line e -ink).
 *   Ícones: lucide-react (size 16 a 18, strokeWidth 1.5, aria-hidden). Texto em português do Brasil, com acentos,
 *   no tom do painel real (frases curtas, sem ponto de exclamação). Botões compactos: "btn-ghost h-10 px-3".
 *
 * PEÇAS — todas importadas de "@/components/demo/pecas" (peças, formatadores e seletores no mesmo lugar)
 *   <CabecalhoDaTela titulo subtitulo? acoes? aoVoltar? />   título da tela (sai como h2: o h1 é o da página do site),
 *                                                           subtítulo e ações à direita (no celular as ações descem).
 *                                                           aoVoltar mostra "Voltar". Seções dentro da tela: h3.
 *   <SeloDePrazo tom="critical"|"soon"|"ok" icone? className?>texto</SeloDePrazo>   selo de prazo nas cores deadline-*.
 *   <SeloDoPrazo prazo={prazo} comData? />                  selo pronto: tom e texto de situacaoDoPrazo ("vence hoje",
 *                                                           "faltam 3 dias úteis", "concluído em 02/12"); comData põe
 *                                                           a data fatal na frente ("10/12 · faltam 3 dias úteis").
 *   <Etiqueta cor?="stone"|"rose"|"amber"|"lime"|"teal"|"sky"|"indigo"|"violet"|"brand"|"warn"|"danger"|"info"|"success">
 *   <EstadoVazio icone? titulo descricao? acao? />          lista vazia.
 *   <Gaveta aberta aoFechar titulo subtitulo? rodape? largura?="md"|"lg">  painel lateral à direita; no celular
 *                                                           ocupa a tela toda. Esc e o véu fecham; prende o foco.
 *   <Dialogo aberto aoFechar titulo descricao? rodape?>      caixa central; no celular sobe de baixo.
 *   <Abas abas=[{ id, rotulo, contagem? }] atual aoMudar rotulo? />   abas em pílula com contagem.
 *   <Avatar pessoa={pessoa} tamanho?="sm"|"md" />           iniciais da pessoa da equipe na cor dela.
 *   <Cnj numero className? />                               número CNJ em mono, quebrando sem estourar.
 *   <Campo rotulo valor />                                  par rótulo/valor para fichas; use dentro de um <dl>.
 *   usePrenderFoco(ref, aberto, aoFechar)                   foco preso + Esc para menus próprios da tela (devolve onKeyDown).
 *   Formatadores (formato.ts): dataCurta("07/12"), dataCompleta("07/12/2026"), dataLonga, dataComSemana
 *   ("seg, 07/12"), dataNaConta("07/12 (seg)"), diaDaSemana, diaDaSemanaCurto, mesPorExtenso, mesCurto,
 *   chaveDoMes, dataRelativa(iso, hoje), horaCurta("14:00" → "14h"), somarDias, diferencaEmDias,
 *   numeroDoDiaDaSemana, moeda(centavos), moedaInteira(centavos), numero, porcentagem, formatarCNJ, iniciais,
 *   semAcento.
 *   Seletores (seletores.ts) — USE-OS para os números baterem entre as telas:
 *     processoDe(dados, id) · clienteDe · pessoaDe · publicacaoDe · prazoDe · eventoDe   (devolvem undefined se não há)
 *     tituloDoProcesso(processo)                 "Autor x Réu"
 *     diasUteisAte(dados, iso)                   dias úteis de hoje até a data (feriados e 20/12 a 20/01 fora)
 *     situacaoDoPrazo(dados, prazo)              { tom, texto, diasUteis }
 *     prazosAbertos(dados)                       não concluídos, por data fatal
 *     prazosAConfirmar(dados)                    status "sugerido"
 *     prazosConfirmados(dados)                   status "confirmado", por data fatal
 *     prazosDaSemana(dados, dias?)               confirmados que vencem em até 5 dias úteis
 *     prazosDoProcesso(dados, id) · publicacoesDoProcesso · eventosDoProcesso · tarefasDoProcesso ·
 *     andamentosDoProcesso · documentosDoProcesso · lancamentosDoProcesso · processosDoCliente · lancamentosDoCliente
 *     publicacoesNaoLidas(dados)
 *     ehDiaUtil(dados, iso) · feriadoEm(dados, iso) · ehSuspensao(iso)   (para desenhar calendários)
 *     itensDaAgenda(dados) · agendaDoDia(dados, iso)   prazos + eventos numa lista só, por data e hora
 *                                                (cada item: { tipo: "prazo", prazo } ou { tipo: "evento", evento })
 *     situacaoDoLancamento(dados, lancamento)    "pago" | "atrasado" | "vence_hoje" | "a_vencer"
 *                                                (rótulos em ROTULO_DA_SITUACAO_DO_LANCAMENTO)
 *     resumoFinanceiro(dados)                    a receber, atrasado, recebido no mês, despesas, saldo
 *     serieMensal(dados) · mesAtualDaSerie(dados)   6 meses fechados + o mês atual (calculado ao vivo)
 *     indicadores(dados)                         números do escritório (os mesmos que Hoje e Indicadores mostram)
 *     contadores(dados)                          selos do menu, por tela
 *
 * DADOS (ver os tipos abaixo)
 *   Valores em CENTAVOS (number inteiro). Datas "AAAA-MM-DD"; horas "HH:MM". Tudo serializável.
 *   Publicação com prazo: publicacao.prazoId aponta o Prazo (status "sugerido" até confirmar); a conta mostrada
 *   no detalhe é prazo.conta (linhas prontas) e prazo.resumoDaConta (frase), calculadas pelo motor real
 *   (src/lib/prazos.ts) e coerentes com prazo.dataFatal. Publicação de pauta: publicacao.eventoId aponta a
 *   audiência sugerida. Nenhum dado tem CPF, CNPJ, RG, e-mail ou telefone, e as telas não devem inventar.
 * ============================================================================================================
 */

export type TelaId = "hoje" | "publicacoes" | "agenda" | "board" | "processos" | "clientes" | "financeiro" | "indicadores";
export type Rota = { tela: TelaId; id?: string; aba?: string };
export type Modo = "computador" | "celular";

/** Tons do selo de prazo (cores deadline-* do design system). */
export type TomDePrazo = "critical" | "soon" | "ok";
/** Tons do toast. */
export type TomDoAviso = "ok" | "info" | "alerta";
/** Cores de etiqueta (tag-* do design system). */
export type CorDeEtiqueta = "stone" | "rose" | "amber" | "lime" | "teal" | "sky" | "indigo" | "violet";

/** Telas na ordem do menu lateral do painel. */
export const TELAS: readonly { id: TelaId; rotulo: string }[] = [
  { id: "hoje", rotulo: "Hoje" },
  { id: "publicacoes", rotulo: "Publicações" },
  { id: "agenda", rotulo: "Agenda" },
  { id: "board", rotulo: "Board" },
  { id: "processos", rotulo: "Processos" },
  { id: "clientes", rotulo: "Clientes" },
  { id: "financeiro", rotulo: "Financeiro" },
  { id: "indicadores", rotulo: "Indicadores" },
];
/** Aviso padrão das ações que a demonstração não executa: avisar(AVISO_SO_NA_CONTA, "info"). */
export const AVISO_SO_NA_CONTA = "Na demonstração isso não é salvo. Crie sua conta para usar de verdade.";
export const ROTULO_DA_TELA = Object.fromEntries(TELAS.map((t) => [t.id, t.rotulo])) as Record<TelaId, string>;

export type Escritorio = {
  nome: string;
  cidade: string;
  /** Texto curto do plano/situação, ex.: "Plano Escritório · 4 pessoas". */
  plano: string;
  /** Linha de saúde da captura, ex.: "Publicações conferidas hoje às 7h · DJEN ok". */
  captura: string;
};

export type Papel = "socio" | "advogado" | "estagiario";
export const ROTULO_DO_PAPEL: Record<Papel, string> = { socio: "Sócia", advogado: "Advogado(a)", estagiario: "Estagiário" };

/** Pessoa da equipe. */
export type Pessoa = {
  id: string;
  nome: string;
  /** Como aparece em listas, ex.: "Dra. Helena". */
  tratamento: string;
  iniciais: string;
  papel: Papel;
  /** Rótulo do papel já no gênero certo, ex.: "Sócia", "Advogado associado". */
  cargo: string;
  cor: CorDeEtiqueta;
  /** É a pessoa "logada" na demonstração (avatar do topo). */
  voce?: boolean;
};

export type Cliente = {
  id: string;
  nome: string;
  tipo: "pf" | "pj";
  /** Pessoa de contato (PJ) ou profissão (PF). Nunca documento, e-mail ou telefone. */
  detalhe: string;
  cidade: string;
  clienteDesde: string;
  responsavelId: string;
  observacao: string;
  etiquetas: string[];
};

export type AreaDoProcesso = "Cível" | "Trabalhista" | "Federal" | "Consumidor" | "Família e sucessões";
export type StatusDoProcesso = "ativo" | "suspenso" | "arquivado";
export const ROTULO_DO_STATUS_DO_PROCESSO: Record<StatusDoProcesso, string> = { ativo: "Ativo", suspenso: "Suspenso", arquivado: "Arquivado" };

export type Processo = {
  id: string;
  /** Número CNJ com máscara: NNNNNNN-DD.AAAA.J.TR.OOOO (inventado). */
  cnj: string;
  clienteId: string;
  /** Polo do cliente. */
  polo: "autor" | "reu";
  autor: string;
  reu: string;
  parteContraria: string;
  tribunal: string;
  orgao: string;
  comarca: string;
  classe: string;
  assunto: string;
  area: AreaDoProcesso;
  /** Fase atual em poucas palavras, ex.: "Réplica", "Instrução", "Recurso". */
  fase: string;
  status: StatusDoProcesso;
  responsavelId: string;
  /** Centavos. */
  valorDaCausa: number;
  distribuidoEm: string;
  /** Data do andamento mais recente. */
  ultimoAndamentoEm: string;
  etiquetas: string[];
  /** Uma frase sobre o caso (para a ficha). */
  resumo: string;
};

export type OrigemDoAndamento = "tribunal" | "publicacao" | "escritorio";
export type Andamento = {
  id: string;
  processoId: string;
  data: string;
  titulo: string;
  descricao?: string;
  origem: OrigemDoAndamento;
  publicacaoId?: string;
};

export type TipoDeDocumento = "peticao" | "decisao" | "procuracao" | "contrato" | "comprovante" | "laudo";
export const ROTULO_DO_TIPO_DE_DOCUMENTO: Record<TipoDeDocumento, string> = {
  peticao: "Petição", decisao: "Decisão", procuracao: "Procuração", contrato: "Contrato", comprovante: "Comprovante", laudo: "Laudo",
};
export type Documento = {
  id: string;
  processoId: string;
  nome: string;
  tipo: TipoDeDocumento;
  data: string;
  tamanhoKb: number;
  autorId: string;
};

export type CategoriaDaPublicacao = "prazo" | "sentenca" | "decisao" | "despacho" | "acordao" | "pauta" | "ciencia";
export const ROTULO_DA_CATEGORIA: Record<CategoriaDaPublicacao, string> = {
  prazo: "Intimação com prazo", sentenca: "Sentença", decisao: "Decisão", despacho: "Despacho", acordao: "Acórdão",
  pauta: "Pauta de audiência", ciencia: "Só ciência",
};
export type Urgencia = "alta" | "media" | "baixa";
export const ROTULO_DA_URGENCIA: Record<Urgencia, string> = { alta: "Urgente", media: "Atenção", baixa: "Sem urgência" };

export type Publicacao = {
  id: string;
  processoId: string;
  tribunal: string;
  orgao: string;
  /** Data de disponibilização no DJEN. */
  disponibilizadaEm: string;
  /** Considera-se publicada no 1º dia útil seguinte (pode ser depois de hoje). */
  publicadaEm: string;
  categoria: CategoriaDaPublicacao;
  urgencia: Urgencia;
  /** Título escrito pela IA, ex.: "Autor tem 15 dias para a réplica à contestação". */
  titulo: string;
  /** Texto do ato, como sai no diário. */
  texto: string;
  /** Trecho do texto que fixa o prazo ou a data (para realce); sempre contido em `texto`. */
  trecho?: string;
  /** Resumo da IA em linguagem simples. */
  resumo: string;
  /** O que fazer. */
  providencia: string;
  lida: boolean;
  /** Prazo sugerido/confirmado a partir desta publicação. */
  prazoId?: string;
  /** Audiência sugerida/confirmada a partir desta publicação. */
  eventoId?: string;
};

/** Linha da "conta do prazo" (rótulo à esquerda, valor à direita). */
export type LinhaDaConta = { rotulo: string; valor: string; destaque?: boolean };

export type StatusDoPrazo = "sugerido" | "confirmado" | "concluido";
export const ROTULO_DO_STATUS_DO_PRAZO: Record<StatusDoPrazo, string> = { sugerido: "A confirmar", confirmado: "Confirmado", concluido: "Concluído" };

export type Prazo = {
  id: string;
  processoId: string;
  /** Publicação de origem. Sem ela, o prazo foi lançado à mão. */
  publicacaoId?: string;
  origem: "publicacao" | "manual";
  /** Ex.: "Réplica à contestação". */
  titulo: string;
  /** Ato em uma ou duas palavras, ex.: "Réplica". */
  ato: string;
  dias: number;
  contagem: "uteis" | "corridos";
  fundamento: string;
  /** Data de disponibilização (ou da intimação lançada à mão) que serviu de base. */
  baseEm: string;
  publicadaEm: string;
  /** Dia 1 do prazo. */
  inicioEm: string;
  /** Data fatal. Nunca cai em fim de semana, feriado nem entre 20/12 e 20/01. */
  dataFatal: string;
  /** Meta interna: 2 dias úteis antes do fatal. */
  metaInterna: string;
  conta: LinhaDaConta[];
  /** Frase do motor: "Disponibilizada em ..., publicada em ... Vence em ...". */
  resumoDaConta: string;
  status: StatusDoPrazo;
  responsavelId: string;
  concluidoEm?: string;
};

export type TipoDeEvento = "audiencia" | "pericia" | "sessao" | "atendimento" | "reuniao" | "diligencia";
export const ROTULO_DO_TIPO_DE_EVENTO: Record<TipoDeEvento, string> = {
  audiencia: "Audiência", pericia: "Perícia", sessao: "Sessão de julgamento", atendimento: "Atendimento", reuniao: "Reunião", diligencia: "Diligência",
};
export type Evento = {
  id: string;
  tipo: TipoDeEvento;
  titulo: string;
  data: string;
  /** "HH:MM" */
  hora: string;
  duracaoMin: number;
  modalidade: "presencial" | "virtual";
  local: string;
  /** "sugerido": veio de uma publicação e ainda não foi confirmado. */
  status: "sugerido" | "confirmado";
  processoId?: string;
  clienteId?: string;
  publicacaoId?: string;
  responsavelId: string;
  observacao?: string;
};

export type ColunaDoBoard = "a_fazer" | "fazendo" | "revisao" | "concluido";
export const COLUNAS_DO_BOARD: readonly { id: ColunaDoBoard; rotulo: string }[] = [
  { id: "a_fazer", rotulo: "A fazer" },
  { id: "fazendo", rotulo: "Fazendo" },
  { id: "revisao", rotulo: "Em revisão" },
  { id: "concluido", rotulo: "Concluído" },
];
export type Prioridade = "alta" | "media" | "baixa";
export const ROTULO_DA_PRIORIDADE: Record<Prioridade, string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

/** Cartão do board. */
export type Tarefa = {
  id: string;
  titulo: string;
  descricao?: string;
  coluna: ColunaDoBoard;
  prioridade: Prioridade;
  responsavelId: string;
  processoId?: string;
  /** Prazo processual que este cartão ajuda a cumprir. */
  prazoId?: string;
  vencimento?: string;
  criadaEm: string;
  /** Criado pela pessoa durante a demonstração. */
  nova?: boolean;
};
export type ExtrasDaTarefa = Partial<Pick<Tarefa, "descricao" | "coluna" | "prioridade" | "responsavelId" | "processoId" | "prazoId" | "vencimento">>;

export type CategoriaDoLancamento =
  | "Honorários mensais" | "Honorários iniciais" | "Honorários de êxito" | "Consulta" | "Reembolso de custas"
  | "Custas processuais" | "Perícia" | "Correspondente" | "Estrutura do escritório";
export type Lancamento = {
  id: string;
  tipo: "receita" | "despesa";
  descricao: string;
  categoria: CategoriaDoLancamento;
  /** Centavos. */
  valor: number;
  vencimento: string;
  /** "pago" vale para os dois tipos (receita recebida / despesa paga). Atraso se deduz: pendente e vencimento < hoje. */
  status: "pendente" | "pago";
  pagoEm?: string;
  forma: "Pix" | "Boleto" | "Transferência";
  clienteId?: string;
  processoId?: string;
};

/** Mês fechado da série histórica (os meses antes do atual). O mês atual sai de serieMensal(dados). */
export type MesDaSerie = {
  /** "AAAA-MM" */
  mes: string;
  /** Centavos recebidos no mês. */
  receita: number;
  /** Centavos pagos no mês. */
  despesa: number;
  publicacoes: number;
  prazosConcluidos: number;
  processosNovos: number;
};

export type Feriado = { dia: string; nome: string; escopo: "NACIONAL" | "JF" };

export type DadosDemo = {
  /** Dia de hoje em Brasília, "AAAA-MM-DD". É o relógio da demonstração. */
  hoje: string;
  escritorio: Escritorio;
  equipe: Pessoa[];
  clientes: Cliente[];
  processos: Processo[];
  publicacoes: Publicacao[];
  prazos: Prazo[];
  eventos: Evento[];
  tarefas: Tarefa[];
  lancamentos: Lancamento[];
  andamentos: Andamento[];
  documentos: Documento[];
  /** Seis meses fechados antes do mês atual, do mais antigo ao mais recente. */
  historico: MesDaSerie[];
  /** Feriados do ano anterior ao seguinte (para calendário e contagem de dias úteis). */
  feriados: Feriado[];
};
