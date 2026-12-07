/**
 * Dados da demonstração (/demonstracao): um escritório FICTÍCIO, coerente entre as telas.
 *
 * `montarDados(hojeISO)` é pura e determinística: a mesma data devolve exatamente os mesmos dados. Todas as datas
 * são relativas a `hojeISO`, então a demonstração nunca envelhece. Os prazos processuais saem do motor real
 * (src/lib/prazos.ts: dias úteis, feriados nacionais, feriados da Justiça Federal nos processos do TRF e a
 * suspensão de 20/12 a 20/01), e a "conta" mostrada em cada prazo é montada a partir dos passos do próprio motor.
 *
 * Nenhum nome, número de processo ou valor pertence a pessoa ou empresa real. Não há CPF, CNPJ, RG, e-mail nem
 * telefone. Conferido em tests/demo-dados.test.ts.
 */
import { calcularPrazo, completarFeriados, anosEntre, fromISO, isRecesso } from "@/lib/prazos";
import type { Holiday } from "@/lib/prazos";
import { FERIADOS_NACIONAIS, FERIADOS_JF } from "@/lib/feriados-nacionais";
import { dvCNJ } from "@/lib/cnj";
import { dataCompleta, dataCurta, dataNaConta, numeroDoDiaDaSemana, somarDias } from "@/components/demo/formato";
import type {
  Andamento, AreaDoProcesso, CategoriaDaPublicacao, Cliente, DadosDemo, Documento, Evento, Feriado, Lancamento,
  LinhaDaConta, MesDaSerie, Pessoa, Prazo, Processo, Publicacao, StatusDoPrazo, StatusDoProcesso, Tarefa, Urgencia,
} from "@/components/demo/tipos";

const reais = (valor: number) => Math.round(valor * 100);
const id = (prefixo: string, n: number) => `${prefixo}-${String(n).padStart(2, "0")}`;

/** Número CNJ inventado, com dígito verificador coerente: NNNNNNN-DD.AAAA.J.TR.OOOO. */
function cnj(sequencial: number, ano: string, justica: string, tribunal: string, origem: string): string {
  const n = String(sequencial).padStart(7, "0");
  const dv = dvCNJ(`${n}${ano}${justica}${tribunal}${origem}`) ?? "00";
  return `${n}-${dv}.${ano}.${justica}.${tribunal}.${origem}`;
}

export function montarDados(hojeISO: string): DadosDemo {
  const hoje = hojeISO.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoje)) throw new Error(`montarDados: data inválida (${hojeISO})`);

  // ------------------------------------------------------------------------------------------------------
  // Calendário
  // ------------------------------------------------------------------------------------------------------
  const ano = Number(hoje.slice(0, 4));
  const anos = anosEntre(ano - 1, ano + 1);
  const naJanela = (h: Holiday) => anos.includes(Number(h.day.slice(0, 4)));
  const nacionais: Holiday[] = completarFeriados(FERIADOS_NACIONAIS, anos).filter(naJanela);
  const federais: Holiday[] = completarFeriados([...FERIADOS_NACIONAIS, ...FERIADOS_JF], anos, { federal: true }).filter(naJanela);
  const diasNacionais = new Set(nacionais.map((h) => h.day));

  const fimDeSemana = (iso: string) => { const d = numeroDoDiaDaSemana(iso); return d === 0 || d === 6; };
  /** Dia com expediente forense (o DJEN circula): não é fim de semana nem feriado nacional. */
  const temExpediente = (iso: string) => !fimDeSemana(iso) && !diasNacionais.has(iso);
  /** Dia que conta em prazo: com expediente e fora da suspensão de 20/12 a 20/01. */
  const contaPrazo = (iso: string) => temExpediente(iso) && !isRecesso(fromISO(iso));
  const andar = (de: string, n: number, serve: (iso: string) => boolean) => {
    const passo = n < 0 ? -1 : 1;
    let x = de;
    for (let falta = Math.abs(n); falta > 0; ) { x = somarDias(x, passo); if (serve(x)) falta--; }
    return x;
  };
  const primeiroAPartir = (de: string, serve: (iso: string) => boolean) => { let x = de; while (!serve(x)) x = somarDias(x, 1); return x; };
  const ultimoAte = (de: string, serve: (iso: string) => boolean) => { let x = de; while (!serve(x)) x = somarDias(x, -1); return x; };

  /**
   * Dia em que o DJEN circula: com expediente e fora do recesso forense de 20/12 a 06/01 (Res. CNJ 244/2016), quando
   * não se publicam atos nem se intimam advogados. Vale para as datas de DISPONIBILIZAÇÃO das publicações.
   */
  const noRecessoForense = (iso: string) => { const md = iso.slice(5); return md >= "12-20" || md <= "01-06"; };
  const circulaDJEN = (iso: string) => temExpediente(iso) && !noRecessoForense(iso);

  const expedienteBase = ultimoAte(hoje, circulaDJEN);
  const expedienteFrenteBase = primeiroAPartir(hoje, temExpediente);
  const utilBase = primeiroAPartir(hoje, contaPrazo);
  /** k edições do DJEN ANTES da última (0 = hoje, ou a sexta se hoje é sábado; no recesso, a última antes de 20/12). */
  const expAtras = (k: number) => andar(expedienteBase, -k, circulaDJEN);
  /** k dias de expediente DEPOIS do primeiro dia de expediente a partir de hoje (0 = hoje, se houver expediente). */
  const expFrente = (k: number) => andar(expedienteFrenteBase, k, temExpediente);
  /** n-ésimo dia que conta em prazo a partir de hoje (0 = hoje, se contar; negativo = já passou). */
  const util = (n: number) => andar(utilBase, n, contaPrazo);
  const corrido = (n: number) => somarDias(hoje, n);

  // ------------------------------------------------------------------------------------------------------
  // Motor de prazos
  // ------------------------------------------------------------------------------------------------------
  const contar = (baseEm: string, dias: number, federal: boolean) =>
    calcularPrazo({ dataDisponibilizacao: baseEm, dias, contagem: "uteis", holidays: federal ? federais : nacionais });

  /**
   * Edição do DJEN (nunca depois de hoje) cuja contagem de `dias` úteis vence exatamente em `alvo`. Fora do recesso
   * só existe uma. Quando a suspensão de 20/12 a 20/01 faz várias edições darem a mesma data fatal, fica a mais
   * recente que já tem alguns dias (uma publicação "já lida", com cartão no Board, não pode ser de hoje); se não
   * houver, a mais antiga.
   */
  function baseParaVencerEm(alvo: string, dias: number): string {
    const vespera = somarDias(alvo, -1);
    const limite = corrido(-4);
    let d = vespera < expedienteBase ? vespera : expedienteBase;
    const candidatas: string[] = [];
    for (let i = 0; i < 240; i++, d = somarDias(d, -1)) {
      if (!circulaDJEN(d)) continue;
      const fim = contar(d, dias, false).dataFim;
      if (fim === alvo) candidatas.push(d);
      else if (fim < alvo) break;
    }
    if (candidatas.length === 1) return candidatas[0];
    if (candidatas.length > 1) return candidatas.find((c) => c <= limite) ?? candidatas[candidatas.length - 1];
    throw new Error(`montarDados: não achei disponibilização para vencer em ${alvo} (${dias} dias úteis)`);
  }

  type Calculo = Pick<Prazo, "baseEm" | "publicadaEm" | "inicioEm" | "dataFatal" | "metaInterna" | "conta" | "resumoDaConta">;
  function calcular(baseEm: string, dias: number, opcoes: { federal?: boolean; suspensao?: string; manual?: boolean } = {}): Calculo {
    const r = contar(baseEm, dias, !!opcoes.federal);
    const depoisDaPublicacao = r.steps.slice(r.steps.findIndex((s) => s.label === "Considera-se publicada") + 1);
    let fins = 0;
    const feriados: string[] = [];
    let suspensaoDe = "";
    let contadosAntesDaSuspensao = 0;
    let ultimoAntesDaSuspensao = "";
    for (const s of depoisDaPublicacao) {
      const noRecesso = isRecesso(fromISO(s.date));
      if (s.kind === "contado") {
        if (!suspensaoDe) { contadosAntesDaSuspensao++; ultimoAntesDaSuspensao = s.date; }
      } else if (s.kind === "pulado") {
        if (noRecesso) { if (!suspensaoDe) suspensaoDe = s.date; }
        else if (s.detail === "sábado" || s.detail === "domingo") fins++;
        else if (s.detail?.startsWith("feriado: ")) feriados.push(`${s.detail.slice(9)} (${dataCurta(s.date)})`);
      }
    }
    const conta: LinhaDaConta[] = [
      { rotulo: opcoes.manual ? "Disponibilização no DJEN (informada à mão)" : "Disponibilização no DJEN", valor: dataNaConta(baseEm) },
      { rotulo: "Publicação (1º dia útil seguinte)", valor: dataNaConta(r.dataPublicacao) },
      { rotulo: "Dia 1 do prazo", valor: dataNaConta(r.dataInicio) },
    ];
    if (suspensaoDe && contadosAntesDaSuspensao > 1 && contadosAntesDaSuspensao < dias) {
      conta.push({ rotulo: `Dias 1 a ${contadosAntesDaSuspensao}`, valor: `${dataCurta(r.dataInicio)} a ${dataCurta(ultimoAntesDaSuspensao)}` });
    }
    if (fins) conta.push({ rotulo: "Fora da conta: fins de semana", valor: fins === 1 ? "1 dia" : `${fins} dias` });
    if (feriados.length) conta.push({ rotulo: feriados.length === 1 ? "Fora da conta: feriado" : "Fora da conta: feriados", valor: feriados.join(", ") });
    if (suspensaoDe) {
      // A suspensão vai sempre de 20/12 a 20/01: o ano sai do primeiro dia pulado dentro dela.
      const anoDaSuspensao = suspensaoDe.slice(5, 7) === "12" ? Number(suspensaoDe.slice(0, 4)) : Number(suspensaoDe.slice(0, 4)) - 1;
      conta.push({
        rotulo: `Fora da conta: suspensão (${opcoes.suspensao ?? "CPC, art. 220"})`,
        valor: `${dataCurta(`${anoDaSuspensao}-12-20`)} a ${dataCurta(`${anoDaSuspensao + 1}-01-20`)}`,
      });
    }
    conta.push({ rotulo: `Dia ${dias} · data fatal`, valor: dataNaConta(r.dataFim), destaque: true });
    conta.push({ rotulo: "Meta interna (2 dias úteis antes)", valor: dataNaConta(r.metaInterna) });
    return {
      baseEm, publicadaEm: r.dataPublicacao, inicioEm: r.dataInicio, dataFatal: r.dataFim, metaInterna: r.metaInterna,
      conta, resumoDaConta: r.resumo,
    };
  }

  // ------------------------------------------------------------------------------------------------------
  // Escritório e equipe
  // ------------------------------------------------------------------------------------------------------
  const equipe: Pessoa[] = [
    { id: "pes-01", nome: "Helena Duarte", tratamento: "Dra. Helena", iniciais: "HD", papel: "socio", cargo: "Sócia", cor: "teal", voce: true },
    { id: "pes-02", nome: "Rafael Moura", tratamento: "Dr. Rafael", iniciais: "RM", papel: "advogado", cargo: "Advogado associado", cor: "indigo" },
    { id: "pes-03", nome: "Camila Nogueira", tratamento: "Dra. Camila", iniciais: "CN", papel: "advogado", cargo: "Advogada", cor: "rose" },
    { id: "pes-04", nome: "Lucas Pimentel", tratamento: "Lucas", iniciais: "LP", papel: "estagiario", cargo: "Estagiário", cor: "amber" },
  ];
  const [HELENA, RAFAEL, CAMILA, LUCAS] = equipe.map((p) => p.id);

  // ------------------------------------------------------------------------------------------------------
  // Clientes
  // ------------------------------------------------------------------------------------------------------
  const clientes: Cliente[] = [
    { id: "cli-01", nome: "Construtora Horizonte Ltda.", tipo: "pj", detalhe: "Contato: Beatriz Sampaio, diretora jurídica", cidade: "São Paulo, SP", clienteDesde: corrido(-1130), responsavelId: HELENA, observacao: "Contrato de partido mensal. Prefere relatório no primeiro dia útil do mês.", etiquetas: ["Partido mensal", "Construção civil"] },
    { id: "cli-02", nome: "Marina Castro Oliveira", tipo: "pf", detalhe: "Professora", cidade: "São Paulo, SP", clienteDesde: corrido(-410), responsavelId: CAMILA, observacao: "Acompanha o processo de perto. Atendimentos sempre no fim da tarde.", etiquetas: ["Saúde", "Sucessões"] },
    { id: "cli-03", nome: "Paulo Henrique Lima", tipo: "pf", detalhe: "Representante comercial", cidade: "Rio de Janeiro, RJ", clienteDesde: corrido(-655), responsavelId: RAFAEL, observacao: "Honorários de êxito combinados em contrato.", etiquetas: ["Bancário", "Consumidor"] },
    { id: "cli-04", nome: "Transportes Aurora Ltda.", tipo: "pj", detalhe: "Contato: Sérgio Valadares, gerente administrativo", cidade: "Guarulhos, SP", clienteDesde: corrido(-890), responsavelId: RAFAEL, observacao: "Contrato de partido mensal para o contencioso trabalhista e cível.", etiquetas: ["Partido mensal", "Transporte"] },
    { id: "cli-05", nome: "Renata Alves Souza", tipo: "pf", detalhe: "Analista de logística", cidade: "Osasco, SP", clienteDesde: corrido(-260), responsavelId: CAMILA, observacao: "Honorários iniciais parcelados em quatro vezes.", etiquetas: ["Trabalhista"] },
    { id: "cli-06", nome: "Clínica Exemplo Saúde Ltda.", tipo: "pj", detalhe: "Contato: Dr. Otávio Rangel, sócio administrador", cidade: "Campinas, SP", clienteDesde: corrido(-540), responsavelId: HELENA, observacao: "Demandas tributárias na Justiça Federal.", etiquetas: ["Tributário", "Saúde"] },
    { id: "cli-07", nome: "Jorge Antunes Ferreira", tipo: "pf", detalhe: "Aposentado", cidade: "Belo Horizonte, MG", clienteDesde: corrido(-190), responsavelId: CAMILA, observacao: "Prefere contato por mensagem. Parcelas no dia do vencimento da aposentadoria.", etiquetas: ["Seguro", "Juizado"] },
    { id: "cli-08", nome: "Panificadora Modelo Ltda.", tipo: "pj", detalhe: "Contato: Dona Lúcia Amaral, proprietária", cidade: "São Paulo, SP", clienteDesde: corrido(-120), responsavelId: RAFAEL, observacao: "Cliente novo, indicado pela Construtora Horizonte.", etiquetas: ["Locação comercial"] },
  ];

  // ------------------------------------------------------------------------------------------------------
  // Processos
  // ------------------------------------------------------------------------------------------------------
  type BaseDoProcesso = {
    seq: number; clienteId: string; polo: "autor" | "reu"; autor: string; reu: string; j: string; tr: string; origem: string;
    tribunal: string; orgao: string; comarca: string; classe: string; assunto: string; area: AreaDoProcesso; fase: string;
    status?: StatusDoProcesso; responsavelId: string; valor: number; distribuidoHa: number; etiquetas: string[]; resumo: string;
  };
  const basesDosProcessos: BaseDoProcesso[] = [
    { seq: 1000123, clienteId: "cli-01", polo: "autor", autor: "Construtora Horizonte Ltda.", reu: "Banco Exemplo S.A.", j: "8", tr: "26", origem: "0100", tribunal: "TJSP", orgao: "3ª Vara Cível do Foro Central", comarca: "São Paulo, SP", classe: "Procedimento Comum Cível", assunto: "Cobrança de valores retidos em contrato de financiamento", area: "Cível", fase: "Réplica", responsavelId: HELENA, valor: 480_000, distribuidoHa: 210, etiquetas: ["Cobrança", "Prioridade do cliente"], resumo: "A construtora cobra do banco valores retidos indevidamente na liberação de um financiamento de obra." },
    { seq: 1004587, clienteId: "cli-02", polo: "autor", autor: "Marina Castro Oliveira", reu: "Operadora Saúde Exemplo S.A.", j: "8", tr: "26", origem: "0002", tribunal: "TJSP", orgao: "2ª Vara Cível do Foro Regional de Santo Amaro", comarca: "São Paulo, SP", classe: "Procedimento Comum Cível", assunto: "Obrigação de fazer: cobertura de tratamento por plano de saúde", area: "Consumidor", fase: "Réplica", responsavelId: CAMILA, valor: 65_000, distribuidoHa: 95, etiquetas: ["Plano de saúde", "Tutela deferida"], resumo: "Pedido de cobertura de tratamento negado pela operadora, com tutela de urgência já deferida." },
    { seq: 804512, clienteId: "cli-03", polo: "autor", autor: "Paulo Henrique Lima", reu: "Banco Exemplo S.A.", j: "8", tr: "19", origem: "0001", tribunal: "TJRJ", orgao: "12ª Vara Cível da Capital", comarca: "Rio de Janeiro, RJ", classe: "Procedimento Comum Cível", assunto: "Revisão de contrato de empréstimo e repetição de indébito", area: "Cível", fase: "Sentença", responsavelId: RAFAEL, valor: 92_400, distribuidoHa: 430, etiquetas: ["Bancário", "Êxito"], resumo: "Revisão de juros de empréstimo pessoal, com pedido de devolução do que foi pago a mais." },
    { seq: 12345, clienteId: "cli-04", polo: "reu", autor: "João Batista Ramos", reu: "Transportes Aurora Ltda.", j: "5", tr: "02", origem: "0011", tribunal: "TRT2", orgao: "11ª Vara do Trabalho de São Paulo", comarca: "São Paulo, SP", classe: "Ação Trabalhista (Rito Ordinário)", assunto: "Horas extras e adicional noturno de motorista", area: "Trabalhista", fase: "Recurso ordinário", responsavelId: RAFAEL, valor: 138_000, distribuidoHa: 365, etiquetas: ["Reclamada", "Recurso"], resumo: "Ex-motorista pede horas extras e adicional noturno. Sentença parcialmente procedente." },
    { seq: 20417, clienteId: "cli-05", polo: "autor", autor: "Renata Alves Souza", reu: "Loja Modelo Comércio Ltda.", j: "5", tr: "02", origem: "0034", tribunal: "TRT2", orgao: "34ª Vara do Trabalho de São Paulo", comarca: "São Paulo, SP", classe: "Ação Trabalhista (Rito Ordinário)", assunto: "Verbas rescisórias e reconhecimento de vínculo", area: "Trabalhista", fase: "Instrução", responsavelId: CAMILA, valor: 74_500, distribuidoHa: 150, etiquetas: ["Reclamante", "Audiência"], resumo: "Reconhecimento de vínculo no período sem registro e pagamento das verbas rescisórias." },
    { seq: 5001987, clienteId: "cli-06", polo: "autor", autor: "Clínica Exemplo Saúde Ltda.", reu: "União Federal (Fazenda Nacional)", j: "4", tr: "03", origem: "6100", tribunal: "TRF3", orgao: "5ª Vara Cível Federal de São Paulo", comarca: "São Paulo, SP", classe: "Mandado de Segurança Cível", assunto: "Exclusão de tributo da base de cálculo de contribuições", area: "Federal", fase: "Liminar", responsavelId: HELENA, valor: 310_000, distribuidoHa: 40, etiquetas: ["Tributário", "Liminar"], resumo: "Mandado de segurança para afastar a cobrança de contribuições sobre base de cálculo ampliada." },
    { seq: 5127734, clienteId: "cli-07", polo: "autor", autor: "Jorge Antunes Ferreira", reu: "Seguradora Modelo S.A.", j: "8", tr: "13", origem: "0024", tribunal: "TJMG", orgao: "3ª Unidade Jurisdicional do Juizado Especial Cível", comarca: "Belo Horizonte, MG", classe: "Procedimento do Juizado Especial Cível", assunto: "Indenização securitária negada", area: "Consumidor", fase: "Recurso inominado", responsavelId: CAMILA, valor: 28_600, distribuidoHa: 170, etiquetas: ["Juizado", "Seguro"], resumo: "Seguradora negou a indenização de seguro residencial após sinistro." },
    { seq: 1098220, clienteId: "cli-01", polo: "reu", autor: "Condomínio Residencial Exemplo", reu: "Construtora Horizonte Ltda.", j: "8", tr: "26", origem: "0100", tribunal: "TJSP", orgao: "21ª Vara Cível do Foro Central", comarca: "São Paulo, SP", classe: "Procedimento Comum Cível", assunto: "Vícios construtivos em áreas comuns", area: "Cível", fase: "Perícia", responsavelId: HELENA, valor: 750_000, distribuidoHa: 520, etiquetas: ["Perícia", "Ré"], resumo: "O condomínio pede reparos e indenização por vícios construtivos. Perícia de engenharia em andamento." },
    { seq: 1011902, clienteId: "cli-08", polo: "autor", autor: "Panificadora Modelo Ltda.", reu: "Imobiliária Exemplo Ltda.", j: "8", tr: "26", origem: "0001", tribunal: "TJSP", orgao: "4ª Vara Cível do Foro Regional de Santana", comarca: "São Paulo, SP", classe: "Renovatória de Locação", assunto: "Renovação compulsória de contrato de locação comercial", area: "Cível", fase: "Saneamento", responsavelId: RAFAEL, valor: 216_000, distribuidoHa: 110, etiquetas: ["Locação"], resumo: "Renovação do contrato de locação do ponto comercial por mais cinco anos." },
    { seq: 1033655, clienteId: "cli-02", polo: "autor", autor: "Marina Castro Oliveira (inventariante)", reu: "Espólio de Antônio Castro Oliveira", j: "8", tr: "26", origem: "0100", tribunal: "TJSP", orgao: "4ª Vara da Família e Sucessões do Foro Central", comarca: "São Paulo, SP", classe: "Inventário", assunto: "Inventário e partilha", area: "Família e sucessões", fase: "Últimas declarações", responsavelId: CAMILA, valor: 920_000, distribuidoHa: 300, etiquetas: ["Inventário"], resumo: "Inventário judicial com três herdeiros. Falta apresentar as últimas declarações e o plano de partilha." },
    { seq: 22871, clienteId: "cli-04", polo: "autor", autor: "Transportes Aurora Ltda.", reu: "Seguradora Modelo S.A.", j: "8", tr: "16", origem: "0001", tribunal: "TJPR", orgao: "2ª Vara Cível de Curitiba", comarca: "Curitiba, PR", classe: "Procedimento Comum Cível", assunto: "Cobrança de indenização de seguro de carga", area: "Cível", fase: "Contrarrazões", responsavelId: RAFAEL, valor: 264_000, distribuidoHa: 610, etiquetas: ["Recurso", "Seguro"], resumo: "Sentença favorável à transportadora. A seguradora apelou; depois das contrarrazões, o processo sobe ao tribunal." },
    { seq: 811340, clienteId: "cli-03", polo: "autor", autor: "Paulo Henrique Lima", reu: "Telefonia Exemplo S.A.", j: "8", tr: "19", origem: "0209", tribunal: "TJRJ", orgao: "4º Juizado Especial Cível da Capital", comarca: "Rio de Janeiro, RJ", classe: "Procedimento do Juizado Especial Cível", assunto: "Cobrança indevida e dano moral", area: "Consumidor", fase: "Encerrado", status: "arquivado", responsavelId: RAFAEL, valor: 18_000, distribuidoHa: 280, etiquetas: ["Acordo cumprido"], resumo: "Acordo homologado e cumprido. Processo arquivado definitivamente." },
  ];
  const processosSemAndamento = basesDosProcessos.map((b, i) => {
    // Distribuição é ato do tribunal: cai em dia de expediente.
    const distribuidoEm = ultimoAte(corrido(-b.distribuidoHa), temExpediente);
    return {
      id: id("proc", i + 1), cnj: cnj(b.seq, distribuidoEm.slice(0, 4), b.j, b.tr, b.origem), clienteId: b.clienteId, polo: b.polo,
      autor: b.autor, reu: b.reu, parteContraria: b.polo === "autor" ? b.reu : b.autor, tribunal: b.tribunal, orgao: b.orgao,
      comarca: b.comarca, classe: b.classe, assunto: b.assunto, area: b.area, fase: b.fase, status: b.status ?? "ativo",
      responsavelId: b.responsavelId, valorDaCausa: reais(b.valor), distribuidoEm, etiquetas: b.etiquetas, resumo: b.resumo,
    };
  });
  const P = (n: number) => processosSemAndamento[n - 1];

  // ------------------------------------------------------------------------------------------------------
  // Publicações e prazos
  // ------------------------------------------------------------------------------------------------------
  type PrazoDaPublicacao = {
    titulo: string; ato: string; dias: number; fundamento: string; status: StatusDoPrazo; responsavelId: string;
    /** Vence no n-ésimo dia útil a partir de hoje: a disponibilização é deduzida de trás para frente. */
    venceEm?: number; concluidoEm?: string; suspensao?: string;
  };
  type BaseDaPublicacao = {
    processo: number; categoria: CategoriaDaPublicacao; urgencia: Urgencia; titulo: string; texto: string; trecho?: string;
    resumo: string; providencia: string; lida: boolean;
    /** Disponibilizada há quantos dias de expediente (quando não há prazo com `venceEm`). */
    ha?: number;
    prazo?: PrazoDaPublicacao;
  };
  const CLT_775A = "CLT, art. 775-A";
  /** Dia em que a diferença de custas do processo 1 foi paga e comprovada nos autos (baixa do prazo, despesa e comprovante). */
  const custasEm = util(-5);
  const basesDasPublicacoes: BaseDaPublicacao[] = [
    {
      processo: 1, categoria: "prazo", urgencia: "media", lida: false, ha: 0,
      titulo: "Autora tem 15 dias para a réplica à contestação",
      texto: "Vistos. Manifeste-se a parte autora, em 15 (quinze) dias, sobre a contestação e os documentos juntados pela ré (CPC, arts. 350 e 351). Intime-se.",
      trecho: "15 (quinze) dias",
      resumo: "O banco contestou a ação de cobrança e juntou documentos. O juiz abriu prazo de 15 dias úteis para a construtora se manifestar (réplica).",
      providencia: "Preparar a réplica, rebatendo a contestação e os documentos da ré.",
      prazo: { titulo: "Réplica à contestação", ato: "Réplica", dias: 15, fundamento: "CPC, arts. 350 e 351", status: "sugerido", responsavelId: HELENA },
    },
    {
      processo: 3, categoria: "sentenca", urgencia: "alta", lida: false, ha: 0,
      titulo: "Pedido julgado parcialmente procedente; 5 dias para embargos de declaração",
      texto: "Ante o exposto, JULGO PARCIALMENTE PROCEDENTE o pedido para limitar os juros remuneratórios à taxa média de mercado e condenar o réu a restituir, de forma simples, os valores pagos a maior, a apurar em liquidação. Custas e honorários de 10% sobre o valor da condenação, na proporção de 70% para o réu e 30% para o autor. Publique-se. Intimem-se.",
      trecho: "JULGO PARCIALMENTE PROCEDENTE",
      resumo: "O juiz limitou os juros do contrato e mandou o banco devolver o que foi pago a mais, mas de forma simples (não em dobro). A sentença não tratou do pedido de dano moral.",
      providencia: "Avaliar embargos de declaração pela omissão quanto ao dano moral. O prazo da apelação (15 dias) corre em paralelo.",
      prazo: { titulo: "Embargos de declaração da sentença", ato: "Embargos de declaração", dias: 5, fundamento: "CPC, art. 1.023", status: "sugerido", responsavelId: RAFAEL },
    },
    {
      processo: 5, categoria: "pauta", urgencia: "media", lida: false, ha: 0,
      titulo: `Audiência de instrução designada para ${dataCurta(util(14))}, às 14h`,
      texto: `Designo audiência de INSTRUÇÃO, na modalidade presencial, para o dia ${dataCompleta(util(14))}, às 14h00, na sala de audiências desta Vara. As partes deverão comparecer para depoimento pessoal, sob pena de confissão, e trazer suas testemunhas independentemente de intimação (CLT, art. 825). Intimem-se.`,
      trecho: "audiência de INSTRUÇÃO",
      resumo: "A Vara marcou a audiência de instrução. A cliente precisa comparecer para depor e as testemunhas vão sem intimação.",
      providencia: "Confirmar a audiência na agenda, avisar a cliente e combinar as testemunhas.",
    },
    {
      processo: 6, categoria: "decisao", urgencia: "alta", lida: false, ha: 1,
      titulo: "Liminar indeferida; 15 dias para agravo de instrumento",
      texto: "Vistos. Em análise sumária, não verifico a presença do perigo de dano que justifique a medida antes das informações da autoridade impetrada. INDEFIRO, por ora, o pedido liminar. Notifique-se a autoridade para prestar informações em 10 (dez) dias. Após, ao Ministério Público Federal. Intimem-se.",
      trecho: "INDEFIRO, por ora, o pedido liminar",
      resumo: "O juiz negou a liminar por não ver urgência antes de ouvir a Receita. O mandado de segurança segue, mas a cobrança continua valendo.",
      providencia: "Decidir com o cliente se cabe agravo de instrumento (15 dias úteis) ou se é melhor aguardar as informações.",
      prazo: { titulo: "Agravo de instrumento contra o indeferimento da liminar", ato: "Agravo de instrumento", dias: 15, fundamento: "CPC, arts. 1.003, §5º, e 1.015, I", status: "sugerido", responsavelId: HELENA },
    },
    {
      processo: 9, categoria: "despacho", urgencia: "media", lida: false, ha: 1,
      titulo: "Partes devem especificar provas em 5 dias",
      texto: "Especifiquem as partes, em 5 (cinco) dias, as provas que pretendem produzir, justificando a pertinência, sob pena de preclusão. No mesmo prazo, digam se têm interesse na designação de audiência de conciliação. Intimem-se.",
      trecho: "5 (cinco) dias",
      resumo: "O juiz quer saber quais provas cada lado ainda pretende produzir e se há interesse em conciliar.",
      providencia: "Indicar a prova pericial de avaliação do aluguel e informar o interesse em audiência de conciliação.",
      prazo: { titulo: "Especificação de provas", ato: "Especificar provas", dias: 5, fundamento: "Prazo fixado pelo juiz (CPC, art. 218, §1º)", status: "sugerido", responsavelId: RAFAEL },
    },
    {
      processo: 12, categoria: "ciencia", urgencia: "baixa", lida: false, ha: 1,
      titulo: "Processo arquivado definitivamente após o cumprimento do acordo",
      texto: "Certifico que o acordo homologado foi integralmente cumprido, conforme comprovante juntado aos autos. Nada mais havendo, arquivem-se os autos, com baixa na distribuição.",
      resumo: "O cartório certificou o cumprimento do acordo e arquivou o processo. Não há nada a fazer.",
      providencia: "Só ciência. Avisar o cliente do encerramento.",
    },
    {
      processo: 10, categoria: "despacho", urgencia: "media", lida: false, ha: 2,
      titulo: "Inventariante tem 15 dias para as últimas declarações",
      texto: "Apresente a inventariante, em 15 (quinze) dias, as últimas declarações e o plano de partilha, acompanhados das certidões negativas de débitos fiscais atualizadas (CPC, arts. 636 e 654). Após, à Fazenda Pública. Intime-se.",
      trecho: "15 (quinze) dias",
      resumo: "O juiz pediu as últimas declarações, o plano de partilha e as certidões negativas atualizadas.",
      providencia: "Reunir as certidões com a cliente e minutar as últimas declarações com o plano de partilha.",
      prazo: { titulo: "Últimas declarações e plano de partilha", ato: "Últimas declarações", dias: 15, fundamento: "CPC, art. 636", status: "sugerido", responsavelId: CAMILA },
    },
    {
      processo: 2, categoria: "prazo", urgencia: "alta", lida: true,
      titulo: "Autora tem 15 dias para a réplica à contestação",
      texto: "Contestação juntada. Manifeste-se a autora em réplica, no prazo de 15 (quinze) dias, oportunidade em que deverá dizer sobre os documentos apresentados (CPC, arts. 350 e 437). Intime-se.",
      trecho: "15 (quinze) dias",
      resumo: "A operadora contestou e juntou o contrato. A autora tem 15 dias úteis para a réplica.",
      providencia: "Protocolar a réplica, com destaque para a cláusula de cobertura.",
      prazo: { titulo: "Réplica à contestação", ato: "Réplica", dias: 15, fundamento: "CPC, arts. 350 e 351", status: "confirmado", responsavelId: CAMILA, venceEm: 0 },
    },
    {
      processo: 4, categoria: "sentenca", urgencia: "alta", lida: true,
      titulo: "Sentença parcialmente procedente; 8 dias para recurso ordinário",
      texto: "Isso posto, julgo PROCEDENTES EM PARTE os pedidos para condenar a reclamada ao pagamento de horas extras excedentes da 8ª diária, com adicional de 50% e reflexos, conforme fundamentação. Improcedente o pedido de adicional noturno. Custas pela reclamada, calculadas sobre o valor arbitrado à condenação. Intimem-se as partes.",
      trecho: "PROCEDENTES EM PARTE",
      resumo: "A Vara condenou a transportadora em horas extras e negou o adicional noturno. Cabe recurso ordinário em 8 dias úteis, com depósito recursal e custas.",
      providencia: "Interpor recurso ordinário e providenciar com o cliente as guias de custas e do depósito recursal.",
      prazo: { titulo: "Recurso ordinário", ato: "Recurso ordinário", dias: 8, fundamento: "CLT, art. 895, I", status: "confirmado", responsavelId: RAFAEL, venceEm: 1, suspensao: CLT_775A },
    },
    {
      processo: 8, categoria: "prazo", urgencia: "media", lida: true,
      titulo: "Laudo pericial juntado; 15 dias para manifestação",
      texto: "Juntado o laudo pericial. Manifestem-se as partes no prazo comum de 15 (quinze) dias, podendo os assistentes técnicos apresentar seus pareceres no mesmo prazo (CPC, art. 477, §1º). Intimem-se.",
      trecho: "prazo comum de 15 (quinze) dias",
      resumo: "O perito entregou o laudo de engenharia. As partes e os assistentes técnicos têm 15 dias úteis para se manifestar.",
      providencia: "Analisar o laudo com o assistente técnico e apresentar a manifestação com o parecer.",
      prazo: { titulo: "Manifestação sobre o laudo pericial", ato: "Manifestação sobre laudo", dias: 15, fundamento: "CPC, art. 477, §1º", status: "confirmado", responsavelId: HELENA, venceEm: 3 },
    },
    {
      processo: 11, categoria: "prazo", urgencia: "media", lida: true,
      titulo: "Apelada tem 15 dias para as contrarrazões",
      texto: "Apelação interposta pela ré. Intime-se a parte apelada para apresentar contrarrazões no prazo de 15 (quinze) dias (CPC, art. 1.010, §1º). Após, remetam-se os autos ao Tribunal de Justiça, independentemente de juízo de admissibilidade (§3º).",
      trecho: "15 (quinze) dias",
      resumo: "A seguradora apelou da sentença favorável à transportadora. O prazo para as contrarrazões é de 15 dias úteis; depois, o processo sobe ao tribunal.",
      providencia: "Preparar as contrarrazões de apelação, defendendo a manutenção da sentença.",
      prazo: { titulo: "Contrarrazões de apelação", ato: "Contrarrazões", dias: 15, fundamento: "CPC, art. 1.010, §1º", status: "confirmado", responsavelId: RAFAEL, venceEm: 6 },
    },
    {
      processo: 7, categoria: "sentenca", urgencia: "media", lida: true,
      titulo: "Pedido julgado improcedente no Juizado; 10 dias para recurso inominado",
      texto: "Dispensado o relatório (Lei 9.099/95, art. 38). Entendo que o evento não se enquadra nos riscos cobertos pela apólice. JULGO IMPROCEDENTE o pedido. Sem custas e honorários nesta fase (art. 55). Publique-se. Intimem-se.",
      trecho: "JULGO IMPROCEDENTE",
      resumo: "O Juizado entendeu que o sinistro não estava coberto pela apólice e negou a indenização. Cabe recurso inominado em 10 dias úteis, com preparo.",
      providencia: "Interpor recurso inominado e combinar o preparo com o cliente.",
      prazo: { titulo: "Recurso inominado", ato: "Recurso inominado", dias: 10, fundamento: "Lei 9.099/95, arts. 42 e 12-A", status: "confirmado", responsavelId: CAMILA, venceEm: 9 },
    },
    {
      processo: 1, categoria: "despacho", urgencia: "baixa", lida: true,
      titulo: "Autora deve recolher a diferença de custas em 5 dias",
      texto: "Certidão da serventia aponta diferença de custas. Recolha a autora a diferença, em 5 (cinco) dias. Intime-se.",
      trecho: "5 (cinco) dias",
      resumo: "A serventia apontou uma diferença nas custas. O juiz deu 5 dias úteis para recolher o que falta.",
      providencia: "Emitir a guia complementar, pagar e juntar o comprovante.",
      prazo: { titulo: "Recolhimento da diferença de custas", ato: "Recolher custas", dias: 5, fundamento: "Prazo fixado pelo juiz (CPC, art. 218, §1º)", status: "concluido", responsavelId: LUCAS, venceEm: -3, concluidoEm: custasEm },
    },
    {
      processo: 5, categoria: "prazo", urgencia: "baixa", lida: true,
      titulo: "Reclamante tem 5 dias para falar sobre os documentos da reclamada",
      texto: "Vista à reclamante dos documentos juntados com a defesa, pelo prazo de 5 (cinco) dias. Após, voltem conclusos para designação de audiência de instrução. Intime-se.",
      trecho: "5 (cinco) dias",
      resumo: "A empresa juntou cartões de ponto e recibos com a defesa. A reclamante pode se manifestar em 5 dias úteis.",
      providencia: "Impugnar os cartões de ponto e apontar as diferenças.",
      prazo: { titulo: "Manifestação sobre os documentos da defesa", ato: "Manifestação", dias: 5, fundamento: "CLT, art. 775 (prazo fixado pelo juiz)", status: "concluido", responsavelId: CAMILA, venceEm: -6, concluidoEm: util(-7), suspensao: CLT_775A },
    },
  ];

  const publicacoes: Publicacao[] = [];
  const prazos: Prazo[] = [];
  const novoPrazo = (processo: (typeof processosSemAndamento)[number], pz: PrazoDaPublicacao, baseEm: string, publicacaoId?: string): Prazo => {
    const prazo: Prazo = {
      id: id("prazo", prazos.length + 1), processoId: processo.id, ...(publicacaoId ? { publicacaoId } : {}), origem: publicacaoId ? "publicacao" : "manual",
      titulo: pz.titulo, ato: pz.ato, dias: pz.dias, contagem: "uteis", fundamento: pz.fundamento,
      ...calcular(baseEm, pz.dias, { federal: processo.tribunal.startsWith("TRF"), suspensao: pz.suspensao, manual: !publicacaoId }),
      status: pz.status, responsavelId: pz.responsavelId, ...(pz.concluidoEm ? { concluidoEm: pz.concluidoEm } : {}),
    };
    prazos.push(prazo);
    return prazo;
  };
  basesDasPublicacoes.forEach((b, i) => {
    const processo = P(b.processo);
    const pubId = id("pub", i + 1);
    const disponibilizadaEm = b.prazo?.venceEm !== undefined ? baseParaVencerEm(util(b.prazo.venceEm), b.prazo.dias) : expAtras(b.ha ?? 0);
    const prazo = b.prazo ? novoPrazo(processo, b.prazo, disponibilizadaEm, pubId) : null;
    publicacoes.push({
      id: pubId, processoId: processo.id, tribunal: processo.tribunal, orgao: processo.orgao, disponibilizadaEm,
      publicadaEm: prazo?.publicadaEm ?? andar(disponibilizadaEm, 1, temExpediente),
      categoria: b.categoria, urgencia: b.urgencia, titulo: b.titulo, texto: b.texto, ...(b.trecho ? { trecho: b.trecho } : {}),
      resumo: b.resumo, providencia: b.providencia, lida: b.lida, ...(prazo ? { prazoId: prazo.id } : {}),
    });
  });
  // Prazos lançados à mão (sem publicação capturada): a pessoa informa a data da disponibilização no DJEN.
  const manuais: { processo: number; prazo: PrazoDaPublicacao }[] = [
    { processo: 2, prazo: { titulo: "Comprovar nos autos o cumprimento da tutela", ato: "Petição de comprovação", dias: 5, fundamento: "Prazo fixado na decisão que deferiu a tutela", status: "confirmado", responsavelId: LUCAS, venceEm: 4 } },
    { processo: 8, prazo: { titulo: "Depósito dos honorários do perito (complemento)", ato: "Depósito judicial", dias: 15, fundamento: "CPC, art. 95, §1º", status: "confirmado", responsavelId: HELENA, venceEm: 12 } },
  ];
  for (const m of manuais) novoPrazo(P(m.processo), m.prazo, baseParaVencerEm(util(m.prazo.venceEm ?? 0), m.prazo.dias));

  const prazoDaPub = (n: number) => prazos.find((p) => p.publicacaoId === id("pub", n))!;
  const [prazoTutela, prazoPerito] = prazos.slice(-2);

  // ------------------------------------------------------------------------------------------------------
  // Agenda: audiências e compromissos
  // ------------------------------------------------------------------------------------------------------
  const eventos: Evento[] = [
    { id: "ev-01", tipo: "audiencia", titulo: "Audiência de instrução", data: util(14), hora: "14:00", duracaoMin: 90, modalidade: "presencial", local: "34ª Vara do Trabalho de São Paulo, sala de audiências", status: "sugerido", processoId: P(5).id, clienteId: P(5).clienteId, publicacaoId: "pub-03", responsavelId: CAMILA, observacao: "Depoimento pessoal da cliente e duas testemunhas." },
    { id: "ev-02", tipo: "atendimento", titulo: "Atendimento: Jorge Antunes Ferreira", data: util(2), hora: "10:30", duracaoMin: 30, modalidade: "virtual", local: "Videochamada", status: "confirmado", processoId: P(7).id, clienteId: P(7).clienteId, responsavelId: CAMILA, observacao: "Explicar a sentença e decidir sobre o recurso inominado e o preparo." },
    { id: "ev-03", tipo: "pericia", titulo: "Vistoria complementar do perito", data: util(5), hora: "09:00", duracaoMin: 120, modalidade: "presencial", local: "Condomínio Residencial Exemplo, áreas comuns", status: "confirmado", processoId: P(8).id, clienteId: P(8).clienteId, responsavelId: HELENA, observacao: "Acompanhar com o assistente técnico da construtora." },
    { id: "ev-04", tipo: "atendimento", titulo: "Atendimento: Marina Castro Oliveira", data: expFrente(0), hora: "16:30", duracaoMin: 45, modalidade: "presencial", local: "Escritório, sala de reunião", status: "confirmado", processoId: P(10).id, clienteId: "cli-02", responsavelId: CAMILA, observacao: "Recolher as certidões para as últimas declarações do inventário." },
    { id: "ev-05", tipo: "reuniao", titulo: "Reunião semanal de prazos", data: expFrente(1), hora: "09:00", duracaoMin: 40, modalidade: "presencial", local: "Escritório", status: "confirmado", responsavelId: HELENA, observacao: "Revisão dos prazos da semana com toda a equipe." },
    { id: "ev-06", tipo: "audiencia", titulo: "Audiência de conciliação (CEJUSC)", data: util(4), hora: "13:20", duracaoMin: 30, modalidade: "virtual", local: "Sala virtual do CEJUSC da Justiça do Trabalho", status: "confirmado", processoId: P(4).id, clienteId: P(4).clienteId, responsavelId: RAFAEL, observacao: "Levar proposta aprovada pelo cliente." },
    { id: "ev-07", tipo: "reuniao", titulo: "Reunião: contrarrazões da Transportes Aurora", data: expFrente(2), hora: "15:00", duracaoMin: 45, modalidade: "virtual", local: "Videochamada", status: "confirmado", processoId: P(11).id, clienteId: P(11).clienteId, responsavelId: RAFAEL, observacao: "Fechar com o cliente os pontos das contrarrazões de apelação." },
    { id: "ev-08", tipo: "atendimento", titulo: "Atendimento: Panificadora Modelo Ltda.", data: expFrente(3), hora: "11:00", duracaoMin: 45, modalidade: "virtual", local: "Videochamada", status: "confirmado", processoId: P(9).id, clienteId: "cli-08", responsavelId: RAFAEL, observacao: "Alinhar a proposta de aluguel, caso o juiz designe audiência de conciliação." },
  ];
  publicacoes[2].eventoId = "ev-01";

  // ------------------------------------------------------------------------------------------------------
  // Board
  // ------------------------------------------------------------------------------------------------------
  /** Criação de cartão ligado a prazo: há `n` dias, mas nunca antes da disponibilização que abriu o prazo. */
  const criadaHa = (n: number, prazo: Prazo) => (corrido(-n) < prazo.baseEm ? prazo.baseEm : corrido(-n));
  const tarefas: Tarefa[] = [
    { id: "tar-01", titulo: "Revisar e protocolar a réplica", descricao: "Minuta pronta. Falta a revisão final e o protocolo.", coluna: "revisao", prioridade: "alta", responsavelId: CAMILA, processoId: P(2).id, prazoId: prazoDaPub(8).id, vencimento: prazoDaPub(8).dataFatal, criadaEm: criadaHa(9, prazoDaPub(8)) },
    { id: "tar-02", titulo: "Minutar as razões do recurso ordinário", descricao: "Atacar a condenação em horas extras. Guias de custas e depósito recursal com o cliente.", coluna: "fazendo", prioridade: "alta", responsavelId: RAFAEL, processoId: P(4).id, prazoId: prazoDaPub(9).id, vencimento: prazoDaPub(9).dataFatal, criadaEm: criadaHa(6, prazoDaPub(9)) },
    { id: "tar-03", titulo: "Analisar o laudo com o assistente técnico", coluna: "fazendo", prioridade: "media", responsavelId: HELENA, processoId: P(8).id, prazoId: prazoDaPub(10).id, vencimento: prazoDaPub(10).metaInterna, criadaEm: criadaHa(8, prazoDaPub(10)) },
    { id: "tar-04", titulo: "Redigir as contrarrazões de apelação", coluna: "a_fazer", prioridade: "media", responsavelId: RAFAEL, processoId: P(11).id, prazoId: prazoDaPub(11).id, vencimento: prazoDaPub(11).metaInterna, criadaEm: criadaHa(5, prazoDaPub(11)) },
    { id: "tar-05", titulo: "Recurso inominado: revisar a apólice e calcular o preparo", coluna: "a_fazer", prioridade: "media", responsavelId: CAMILA, processoId: P(7).id, prazoId: prazoDaPub(12).id, vencimento: prazoDaPub(12).metaInterna, criadaEm: criadaHa(3, prazoDaPub(12)) },
    { id: "tar-06", titulo: "Juntar o comprovante das custas complementares", coluna: "concluido", prioridade: "media", responsavelId: LUCAS, processoId: P(1).id, prazoId: prazoDaPub(13).id, vencimento: prazoDaPub(13).dataFatal, criadaEm: criadaHa(16, prazoDaPub(13)) },
    { id: "tar-07", titulo: "Impugnar os cartões de ponto", coluna: "concluido", prioridade: "media", responsavelId: CAMILA, processoId: P(5).id, prazoId: prazoDaPub(14).id, vencimento: prazoDaPub(14).dataFatal, criadaEm: criadaHa(20, prazoDaPub(14)) },
    { id: "tar-08", titulo: "Comprovar o cumprimento da tutela", descricao: "Pedir à cliente a autorização do tratamento emitida pela operadora.", coluna: "a_fazer", prioridade: "alta", responsavelId: LUCAS, processoId: P(2).id, prazoId: prazoTutela.id, vencimento: prazoTutela.metaInterna, criadaEm: criadaHa(2, prazoTutela) },
    { id: "tar-09", titulo: "Aprovar a proposta de acordo com o cliente", descricao: "Levar a proposta para a audiência de conciliação.", coluna: "a_fazer", prioridade: "media", responsavelId: RAFAEL, processoId: P(4).id, vencimento: somarDias(eventos[5].data, -2), criadaEm: corrido(-4) },
    { id: "tar-10", titulo: "Enviar o relatório mensal à Construtora Horizonte", coluna: "a_fazer", prioridade: "baixa", responsavelId: LUCAS, processoId: P(1).id, vencimento: corrido(5), criadaEm: corrido(-1) },
    { id: "tar-11", titulo: "Atualizar a planilha de verbas rescisórias", coluna: "fazendo", prioridade: "baixa", responsavelId: LUCAS, processoId: P(5).id, vencimento: corrido(8), criadaEm: corrido(-7) },
    { id: "tar-12", titulo: "Reunir as certidões negativas do inventário", descricao: "Federal, estadual e municipal, em nome do espólio.", coluna: "a_fazer", prioridade: "media", responsavelId: CAMILA, processoId: P(10).id, vencimento: corrido(10), criadaEm: corrido(-2) },
  ];

  // ------------------------------------------------------------------------------------------------------
  // Financeiro
  // ------------------------------------------------------------------------------------------------------
  type BaseDoLancamento = Omit<Lancamento, "id" | "valor" | "vencimento" | "status" | "pagoEm" | "processoId"> & {
    valor: number; vence: number; pagoHa?: number; processo?: number;
    /** Data absoluta do pagamento (e do vencimento), quando precisa casar com outro fato dos dados. */
    pagoNoDia?: string;
  };
  const basesDosLancamentos: BaseDoLancamento[] = [
    { tipo: "receita", descricao: "Honorários mensais (contrato de partido)", categoria: "Honorários mensais", valor: 6500, vence: -12, pagoHa: 12, forma: "Boleto", clienteId: "cli-01" },
    { tipo: "receita", descricao: "Honorários mensais (contrato de partido)", categoria: "Honorários mensais", valor: 4200, vence: -10, pagoHa: 9, forma: "Boleto", clienteId: "cli-04" },
    { tipo: "receita", descricao: "Honorários iniciais: ação contra a operadora", categoria: "Honorários iniciais", valor: 3000, vence: -6, pagoHa: 6, forma: "Pix", clienteId: "cli-02", processo: 2 },
    { tipo: "receita", descricao: "Honorários iniciais: parcela 2 de 4", categoria: "Honorários iniciais", valor: 1250, vence: -4, forma: "Pix", clienteId: "cli-05", processo: 5 },
    { tipo: "receita", descricao: "Honorários de êxito: acordo cumprido", categoria: "Honorários de êxito", valor: 5400, vence: -2, pagoHa: 1, forma: "Transferência", clienteId: "cli-03", processo: 12 },
    { tipo: "receita", descricao: "Honorários iniciais: parcela 3 de 6", categoria: "Honorários iniciais", valor: 800, vence: 0, forma: "Pix", clienteId: "cli-07", processo: 7 },
    { tipo: "receita", descricao: "Honorários mensais: acompanhamento tributário", categoria: "Honorários mensais", valor: 3800, vence: -3, forma: "Boleto", clienteId: "cli-06" },
    { tipo: "receita", descricao: "Honorários iniciais: renovatória de locação", categoria: "Honorários iniciais", valor: 2500, vence: 7, forma: "Boleto", clienteId: "cli-08", processo: 9 },
    { tipo: "receita", descricao: "Honorários iniciais: parcela 3 de 4", categoria: "Honorários iniciais", valor: 1250, vence: 26, forma: "Pix", clienteId: "cli-05", processo: 5 },
    { tipo: "receita", descricao: "Reembolso das custas complementares", categoria: "Reembolso de custas", valor: 742.18, vence: 5, forma: "Transferência", clienteId: "cli-01", processo: 1 },
    { tipo: "receita", descricao: "Consulta: orientação sobre o inventário", categoria: "Consulta", valor: 600, vence: -15, pagoHa: 15, forma: "Pix", clienteId: "cli-02", processo: 10 },
    { tipo: "despesa", descricao: "Custas complementares (diferença apontada pela serventia)", categoria: "Custas processuais", valor: 742.18, vence: 0, pagoNoDia: custasEm, forma: "Boleto", clienteId: "cli-01", processo: 1 },
    { tipo: "despesa", descricao: "Honorários do assistente técnico de engenharia", categoria: "Perícia", valor: 2800, vence: 4, forma: "Transferência", clienteId: "cli-01", processo: 8 },
    { tipo: "despesa", descricao: "Aluguel e condomínio da sala", categoria: "Estrutura do escritório", valor: 3900, vence: -7, pagoHa: 7, forma: "Boleto" },
    { tipo: "despesa", descricao: "Renovação do certificado digital", categoria: "Estrutura do escritório", valor: 289, vence: -11, pagoHa: 11, forma: "Pix" },
    { tipo: "despesa", descricao: "Correspondente em Curitiba: cópias e protocolo", categoria: "Correspondente", valor: 350, vence: 1, forma: "Pix", clienteId: "cli-04", processo: 11 },
  ];
  const lancamentos: Lancamento[] = basesDosLancamentos.map(({ valor, vence, pagoHa, pagoNoDia, processo, ...resto }, i) => {
    const pagoEm = pagoNoDia ?? (pagoHa === undefined ? undefined : corrido(-pagoHa));
    return {
      id: id("lan", i + 1), ...resto, valor: reais(valor), vencimento: pagoNoDia ?? corrido(vence),
      status: pagoEm ? "pago" as const : "pendente" as const, ...(pagoEm ? { pagoEm } : {}),
      ...(processo ? { processoId: P(processo).id } : {}),
    };
  });

  // ------------------------------------------------------------------------------------------------------
  // Andamentos e documentos
  // ------------------------------------------------------------------------------------------------------
  const andamentos: Andamento[] = [];
  const andamento = (processoId: string, data: string, titulo: string, origem: Andamento["origem"], extras: Partial<Andamento> = {}) =>
    andamentos.push({ id: "", processoId, data, titulo, origem, ...extras });
  // Datas do processo 11 amarradas à intimação para contrarrazões: sentença, depois a apelação e só então a intimação.
  const apelacaoEm = somarDias(prazoDaPub(11).baseEm, -6);
  const sentencaDo11Em = somarDias(apelacaoEm, -34);
  /** Quando: dias corridos a partir de hoje (negativo = passado) ou uma data ISO. Ato do tribunal cai sempre em dia de expediente. */
  const extrasDeAndamento: Record<number, [number | string, string, Andamento["origem"], string?][]> = {
    1: [[-70, "Citação do réu cumprida", "tribunal"], [-24, "Contestação juntada pelo réu", "tribunal"]],
    2: [[-80, "Tutela de urgência deferida", "tribunal", "Operadora intimada a autorizar o tratamento em 48 horas."], [-60, "Cliente informada do deferimento da tutela", "escritorio"]],
    3: [[-200, "Contestação juntada", "tribunal"], [-90, "Alegações finais apresentadas", "escritorio"], [-30, "Autos conclusos para sentença", "tribunal"]],
    4: [[-240, "Audiência de instrução realizada", "tribunal"], [-45, "Autos conclusos para sentença", "tribunal"]],
    5: [[-100, "Audiência inicial realizada, sem acordo", "tribunal"], [-25, "Defesa e documentos juntados pela reclamada", "tribunal"]],
    6: [[P(6).distribuidoEm, "Pedido liminar protocolado com a inicial", "escritorio"], [-12, "Autos conclusos para decisão", "tribunal"]],
    7: [[-110, "Audiência de conciliação sem acordo", "tribunal"], [-40, "Audiência de instrução e julgamento realizada", "tribunal"]],
    8: [[-330, "Decisão de saneamento: perícia de engenharia deferida", "tribunal"], [-140, "Vistoria do perito realizada", "tribunal"], [-50, "Quesitos complementares apresentados", "escritorio"]],
    9: [[-75, "Contestação juntada pela locadora", "tribunal"], [-35, "Réplica protocolada", "escritorio"]],
    10: [[-270, "Nomeação da inventariante e termo de compromisso", "tribunal"], [-180, "Primeiras declarações apresentadas", "escritorio"], [-60, "Avaliação dos imóveis homologada", "tribunal"]],
    11: [[sentencaDo11Em, "Sentença de procedência", "tribunal"], [apelacaoEm, "Apelação interposta pela seguradora", "tribunal"]],
    12: [[-210, "Audiência de conciliação com acordo", "tribunal"], [-205, "Acordo homologado por sentença", "tribunal"], [-30, "Comprovante da última parcela do acordo juntado", "escritorio"]],
  };
  processosSemAndamento.forEach((p, i) => {
    andamento(p.id, p.distribuidoEm, "Processo distribuído", "tribunal");
    for (const [quando, titulo, origem, descricao] of extrasDeAndamento[i + 1] ?? []) {
      const dia = typeof quando === "string" ? quando : corrido(quando);
      const data = origem === "tribunal" ? ultimoAte(dia, temExpediente) : dia;
      if (data >= p.distribuidoEm) andamento(p.id, data, titulo, origem, descricao ? { descricao } : {});
    }
  });
  for (const pub of publicacoes) {
    andamento(pub.processoId, pub.disponibilizadaEm, `Publicação no DJEN: ${pub.titulo}`, "publicacao", { publicacaoId: pub.id });
  }
  for (const pz of prazos) {
    if (pz.status === "concluido" && pz.concluidoEm) andamento(pz.processoId, pz.concluidoEm, `Prazo cumprido: ${pz.titulo}`, "escritorio");
  }
  // Mais recente primeiro; ids estáveis depois da ordenação.
  andamentos.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : a.processoId.localeCompare(b.processoId) || a.titulo.localeCompare(b.titulo)));
  andamentos.forEach((a, i) => { a.id = id("and", i + 1); });

  const processos: Processo[] = processosSemAndamento.map((p) => ({
    ...p, ultimoAndamentoEm: andamentos.find((a) => a.processoId === p.id)?.data ?? p.distribuidoEm,
  }));

  const documentos: Documento[] = [];
  const documento = (processoId: string, nome: string, tipo: Documento["tipo"], data: string, tamanhoKb: number, autorId: string) =>
    documentos.push({ id: id("doc", documentos.length + 1), processoId, nome, tipo, data, tamanhoKb, autorId });
  const extrasDeDocumento: Record<number, [string, Documento["tipo"], number | string, number, string][]> = {
    1: [["Contrato de financiamento da obra.pdf", "contrato", -208, 2140, LUCAS], ["Comprovante das custas complementares.pdf", "comprovante", custasEm, 96, LUCAS]],
    2: [["Decisão que deferiu a tutela.pdf", "decisao", -80, 148, CAMILA], ["Minuta da réplica.docx", "peticao", -2, 84, CAMILA]],
    3: [["Planilha de recálculo do contrato.pdf", "laudo", -400, 512, RAFAEL]],
    4: [["Cartões de ponto do período.pdf", "comprovante", -330, 4380, RAFAEL], ["Sentença.pdf", "decisao", -12, 310, RAFAEL]],
    5: [["Impugnação aos cartões de ponto.pdf", "peticao", -14, 190, CAMILA]],
    6: [["Guias e demonstrativos de apuração.pdf", "comprovante", -40, 1720, HELENA]],
    7: [["Apólice do seguro residencial.pdf", "contrato", -168, 640, CAMILA]],
    8: [["Laudo pericial de engenharia.pdf", "laudo", -22, 8650, HELENA], ["Quesitos complementares.pdf", "peticao", -50, 120, HELENA]],
    9: [["Contrato de locação comercial.pdf", "contrato", -108, 880, RAFAEL]],
    10: [["Primeiras declarações.pdf", "peticao", -180, 260, CAMILA], ["Laudo de avaliação dos imóveis.pdf", "laudo", -62, 1930, CAMILA]],
    11: [["Sentença de procedência.pdf", "decisao", ultimoAte(sentencaDo11Em, temExpediente), 280, RAFAEL], ["Apelação da seguradora.pdf", "peticao", ultimoAte(apelacaoEm, temExpediente), 420, RAFAEL]],
    12: [["Termo de acordo homologado.pdf", "decisao", -205, 132, RAFAEL]],
  };
  processos.forEach((p, i) => {
    const base = basesDosProcessos[i];
    documento(p.id, "Procuração.pdf", "procuracao", somarDias(p.distribuidoEm, base.polo === "autor" ? -3 : 12), 74, p.responsavelId);
    documento(p.id, base.polo === "autor" ? "Petição inicial.pdf" : "Contestação.pdf", "peticao", somarDias(p.distribuidoEm, base.polo === "autor" ? 0 : 28), 340 + i * 37, p.responsavelId);
    for (const [nome, tipo, quando, kb, autor] of extrasDeDocumento[i + 1] ?? []) {
      const data = typeof quando === "string" ? quando : corrido(quando);
      if (data >= p.distribuidoEm) documento(p.id, nome, tipo, data, kb, autor);
    }
  });

  // ------------------------------------------------------------------------------------------------------
  // Série histórica: seis meses fechados antes do mês atual. Receita, despesa, publicações e prazos cumpridos já
  // incluem o que está listado nas telas; o resto é movimento antigo (o que já saiu da caixa e da agenda), e a tela
  // de Indicadores avisa isso na legenda. "Processos novos" sai direto da lista de processos (data de distribuição).
  // ------------------------------------------------------------------------------------------------------
  const FECHADOS: Omit<MesDaSerie, "mes" | "processosNovos">[] = [
    { receita: reais(21_400), despesa: reais(8_650), publicacoes: 38, prazosConcluidos: 17 },
    { receita: reais(24_800), despesa: reais(9_120), publicacoes: 44, prazosConcluidos: 21 },
    { receita: reais(23_150), despesa: reais(8_840), publicacoes: 41, prazosConcluidos: 19 },
    { receita: reais(27_900), despesa: reais(10_400), publicacoes: 52, prazosConcluidos: 24 },
    { receita: reais(26_300), despesa: reais(9_360), publicacoes: 47, prazosConcluidos: 22 },
    { receita: reais(29_750), despesa: reais(10_120), publicacoes: 49, prazosConcluidos: 23 },
  ];
  const mesAtual = hoje.slice(0, 7);
  const mesAnterior = (mes: string, n: number) => {
    const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 - n;
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
  };
  const historico: MesDaSerie[] = FECHADOS.map((total, i) => {
    const mes = mesAnterior(mesAtual, FECHADOS.length - i);
    const doMes = (iso?: string) => !!iso && iso.slice(0, 7) === mes;
    const pagos = lancamentos.filter((l) => l.status === "pago" && doMes(l.pagoEm));
    return {
      mes,
      receita: Math.max(total.receita, pagos.filter((l) => l.tipo === "receita").reduce((s, l) => s + l.valor, 0)),
      despesa: Math.max(total.despesa, pagos.filter((l) => l.tipo === "despesa").reduce((s, l) => s + l.valor, 0)),
      publicacoes: Math.max(total.publicacoes, publicacoes.filter((p) => doMes(p.disponibilizadaEm)).length),
      prazosConcluidos: Math.max(total.prazosConcluidos, prazos.filter((p) => doMes(p.concluidoEm)).length),
      processosNovos: processos.filter((p) => doMes(p.distribuidoEm)).length,
    };
  });

  const feriados: Feriado[] = [
    ...nacionais.map((h) => ({ dia: h.day, nome: h.name, escopo: "NACIONAL" as const })),
    ...federais.filter((h) => h.scope === "JF").map((h) => ({ dia: h.day, nome: h.name, escopo: "JF" as const })),
  ].sort((a, b) => a.dia.localeCompare(b.dia) || a.escopo.localeCompare(b.escopo));

  return {
    hoje,
    escritorio: {
      nome: "Escritório Modelo Advocacia",
      cidade: "São Paulo, SP",
      plano: "Plano Escritório · 4 pessoas",
      captura: "Publicações conferidas hoje às 7h · DJEN ok",
    },
    equipe, clientes, processos, publicacoes, prazos, eventos, tarefas, lancamentos, andamentos, documentos, historico, feriados,
  };
}
