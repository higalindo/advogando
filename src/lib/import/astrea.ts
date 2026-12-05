/**
 * Backup do Astrea (.zip): encontra as planilhas de processos e de contatos/clientes, reconhece as colunas
 * pelos títulos e devolve CSVs com títulos que a nossa importação já entende (mesma prévia e desfazer).
 * Sem APIs de servidor: roda no navegador e no servidor (recebe a função de descompactar).
 */
import { decodeBytes, parseCSV } from "./csv";
import { listZip, readZipEntry, xlsxRows, type Inflate, ZipError } from "./zip";
import type { ImportKind } from "./schema";

export const MAX_ASTREA_BYTES = 30 * 1024 * 1024;
const MAX_ARQUIVO = 25_000_000;      // por arquivo descompactado
const MAX_TOTAL = 120_000_000;       // soma do que é lido
const MAX_LINHAS = 50_000;           // por planilha
const MAX_PLANILHAS = 20;            // planilhas abertas por backup
export const LINHAS_POR_PARTE = 2_500; // a importação aceita até 3.000 linhas por envio
const BYTES_POR_PARTE = 2_500_000;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

type Def = { canon: string; sin: string[] };

/** Colunas de processos: canon = título que a importação reconhece. */
const PROC: Record<string, Def> = {
  numero: { canon: "Numero", sin: ["numero", "numerodoprocesso", "numeroprocesso", "processo", "numerocnj", "cnj", "nprocesso", "numerojudicial", "numerounico", "processonumero", "numerodoprocessojudicial"] },
  cliente: { canon: "Cliente", sin: ["cliente", "clientes", "nomedocliente", "clienteprincipal", "contato", "contatos", "cliente1"] },
  tribunal: { canon: "Tribunal", sin: ["tribunal", "sigladotribunal"] },
  classe: { canon: "Classe", sin: ["acao", "tipodeacao", "classe", "classeprocessual", "titulo", "objeto", "assunto"] },
  vara: { canon: "Vara", sin: ["vara", "juizo", "foro", "orgaojulgador", "comarca", "juizado", "orgao"] },
  polo: { canon: "Polo", sin: ["posicao", "posicaodocliente", "polo", "qualificacaodocliente", "tipodeparticipacao", "participacao"] },
  situacao: { canon: "Situacao", sin: ["status", "situacao", "statusdoprocesso", "situacaodoprocesso"] },
  obs: { canon: "Observacoes", sin: ["observacoes", "observacao", "anotacoes", "descricao", "detalhes", "obs"] },
  area: { canon: "Area", sin: ["area", "areadodireito", "areajuridica", "areadeatuacao"] },
  valor: { canon: "Valor da causa", sin: ["valordacausa", "valorcausa", "valor"] },
  // Viram texto nas observações (não há campo próprio)
  pasta: { canon: "", sin: ["pasta", "numerodapasta", "codigo", "referencia"] },
  etiquetas: { canon: "", sin: ["etiquetas", "tags", "marcadores"] },
  contrario: { canon: "", sin: ["contrario", "contrarios", "partecontraria", "partescontrarias", "adverso", "adversos"] },
  responsavel: { canon: "", sin: ["responsavel", "responsaveis", "advogadoresponsavel"] },
  distribuicao: { canon: "", sin: ["datadedistribuicao", "distribuicao", "dataajuizamento", "datadeajuizamento"] },
};

/** Colunas de contatos/clientes. */
const CLI: Record<string, Def> = {
  nome: { canon: "Nome", sin: ["nome", "nomecompleto", "cliente", "contato", "nomerazaosocial", "nomeourazaosocial", "name"] },
  doc: { canon: "CPF/CNPJ", sin: ["cpfcnpj", "cpf", "cnpj", "documento", "cpfoucnpj", "cnpjcpf"] },
  email: { canon: "Email", sin: ["email", "emails", "email1", "emailprincipal", "correioeletronico"] },
  telefone: { canon: "Telefone", sin: ["celular", "telefone", "telefones", "fone", "whatsapp", "telefone1", "celular1", "telefoneprincipal"] },
  obs: { canon: "Observacoes", sin: ["observacoes", "observacao", "anotacoes", "obs", "detalhes"] },
  tipo: { canon: "Tipo pessoa", sin: ["tipodepessoa", "tipopessoa", "pessoa", "tipo"] },
  rg: { canon: "RG", sin: ["rg", "identidade", "rgie", "documentodeidentidade"] },
  estadocivil: { canon: "Estado civil", sin: ["estadocivil"] },
  profissao: { canon: "Profissao", sin: ["profissao", "ocupacao"] },
  nacionalidade: { canon: "Nacionalidade", sin: ["nacionalidade"] },
  cep: { canon: "CEP", sin: ["cep", "codigopostal"] },
  logradouro: { canon: "Logradouro", sin: ["logradouro", "endereco", "rua", "enderecocompleto"] },
  numero: { canon: "Endereco numero", sin: ["numero", "nro", "num"] },
  complemento: { canon: "Complemento", sin: ["complemento"] },
  bairro: { canon: "Bairro", sin: ["bairro"] },
  cidade: { canon: "Cidade", sin: ["cidade", "municipio"] },
  uf: { canon: "UF", sin: ["uf", "estado", "estadouf"] },
  razao: { canon: "Razao social", sin: ["razaosocial"] },
  fantasia: { canon: "Nome fantasia", sin: ["nomefantasia", "fantasia"] },
  // Não vira coluna: serve para deixar de fora partes contrárias, testemunhas etc.
  classificacao: { canon: "", sin: ["tipodecontato", "tipocontato", "classificacao", "categoria", "categoriadocontato", "papel", "relacao", "tipodecadastro", "perfil", "grupo"] },
};

/** Valores de "tipo de contato" que não são cliente. Vazio ou "cliente" entram. */
const ehCliente = (v: string) => { const n = norm(v); return !n || n.includes("client"); };
/** A coluna "Tipo" às vezes é o tipo de contato (Cliente, Parte contrária…) e não PF/PJ. */
const pareceClassificacao = (valores: string[]) => {
  const cheios = valores.map(norm).filter(Boolean).slice(0, 200);
  if (!cheios.length) return false;
  const pfpj = cheios.filter((n) => /^(pf|pj|fisica|juridica|pessoafisica|pessoajuridica|f|j)$/.test(n)).length;
  const classe = cheios.filter((n) => /client|contrari|advers|testemunh|perit|parceir|fornecedor|correspondente|colaborador|outro|reu|autor|interessad/.test(n)).length;
  return classe > pfpj;
};

/** Índice da coluna de cada campo (exato primeiro; depois "começa com" para sinônimos longos). */
function mapear(headers: string[], defs: Record<string, Def>) {
  const h = headers.map(norm);
  const usado = new Set<number>();
  const out: Record<string, number> = {};
  for (const passo of [0, 1]) {
    for (const [k, d] of Object.entries(defs)) {
      if (k in out) continue;
      const i = h.findIndex((x, j) => !usado.has(j) && x && (passo === 0 ? d.sin.includes(x) : d.sin.some((s) => s.length >= 5 && x.startsWith(s))));
      if (i >= 0) { out[k] = i; usado.add(i); }
    }
  }
  return out;
}

const pareceCNJ = (s: string) => s.replace(/\D/g, "").length >= 15;

/** Tipo de planilha pelo nome do arquivo (pastas incluídas). */
function tipoPeloNome(nome: string): ImportKind | "outro" | null {
  const n = norm(nome.split("/").pop() ?? nome);
  if (/process|casos?|acoes|judicia/.test(n)) return "processos";
  if (/contato|client|pessoas|envolvid/.test(n)) return "clientes";
  if (/atendiment|tarefa|agenda|compromiss|financ|honorar|lancament|andament|publicac|intimac|prazo|document|timesheet|despesa|usuario/.test(n)) return "outro";
  return null;
}

export type ParteImport = { nome: string; text: string; linhas: number };
export type PlanilhaAstrea = {
  arquivo: string;
  kind: ImportKind | null;
  linhas: number;
  colunas: string[];        // colunas reconhecidas, em palavras
  partes: ParteImport[];    // CSV pronto para /api/import (até LINHAS_POR_PARTE linhas cada)
  motivo?: string;          // por que não entra
  aviso?: string;           // o que a pessoa precisa saber antes de importar
};
export type BackupAstrea = { planilhas: PlanilhaAstrea[]; ignorados: string[] };

const ROTULO: Record<string, string> = {
  numero: "número", cliente: "cliente", tribunal: "tribunal", classe: "ação/classe", vara: "vara/foro", polo: "posição do cliente",
  situacao: "situação", obs: "observações", area: "área", valor: "valor da causa", pasta: "pasta", etiquetas: "etiquetas",
  contrario: "parte contrária", responsavel: "responsável", distribuicao: "distribuição",
  nome: "nome", doc: "CPF/CNPJ", email: "e-mail", telefone: "telefone", tipo: "tipo de pessoa", rg: "RG", estadocivil: "estado civil",
  profissao: "profissão", nacionalidade: "nacionalidade", cep: "CEP", logradouro: "endereço", complemento: "complemento",
  bairro: "bairro", cidade: "cidade", uf: "UF", razao: "razão social", fantasia: "nome fantasia", classificacao: "tipo de contato",
};

/** Acha a linha de títulos (algumas exportações têm título ou linhas em branco antes). */
function acharTitulos(rows: string[][]): { idx: number; kind: ImportKind | null; map: Record<string, number> } {
  let melhor = { idx: 0, kind: null as ImportKind | null, map: {} as Record<string, number>, score: 0 };
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const mp = mapear(rows[i], PROC), mc = mapear(rows[i], CLI);
    const dados = rows.slice(i + 1, i + 30);
    const sp = "numero" in mp && dados.some((r) => pareceCNJ(r[mp.numero] ?? "")) ? Object.keys(mp).length + 3 : 0;
    const sc = "nome" in mc ? Object.keys(mc).length : 0;
    if (sp > melhor.score && sp >= sc) melhor = { idx: i, kind: "processos", map: mp, score: sp };
    else if (sc > melhor.score && sc >= 2) melhor = { idx: i, kind: "clientes", map: mc, score: sc };
  }
  return melhor;
}

const csvCell = (s: string) => (/[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Converte as linhas de uma planilha no CSV que a importação entende, em partes. */
function converter(rows: string[][], titulos: number, kind: ImportKind, map: Record<string, number>, arquivo: string): ParteImport[] {
  const defs = kind === "processos" ? PROC : CLI;
  const chaves = Object.keys(defs).filter((k) => defs[k].canon && k in map);
  const header = chaves.map((k) => defs[k].canon);
  if (kind === "processos" && !chaves.includes("obs")) header.push(PROC.obs.canon);
  const cel = (r: string[], k: string) => (k in map ? String(r[map[k]] ?? "").replace(/\s+/g, " ").trim() : "");
  const linhas = rows.slice(titulos + 1).map((r) => {
    const out = chaves.map((k) => cel(r, k));
    if (kind === "processos") {
      const extras = [
        cel(r, "pasta") && `Pasta no Astrea: ${cel(r, "pasta")}`,
        cel(r, "contrario") && `Parte contrária: ${cel(r, "contrario")}`,
        cel(r, "responsavel") && `Responsável no Astrea: ${cel(r, "responsavel")}`,
        cel(r, "distribuicao") && `Distribuição: ${cel(r, "distribuicao")}`,
        cel(r, "etiquetas") && `Etiquetas: ${cel(r, "etiquetas")}`,
      ].filter(Boolean).join(" · ");
      const iObs = header.indexOf(PROC.obs.canon);
      if (iObs >= out.length) out.push("");
      if (extras) out[iObs] = [out[iObs], extras].filter(Boolean).join(" · ");
    }
    return out;
  }).filter((r) => r.some((c) => c));
  const partes: ParteImport[] = [];
  const cab = header.map(csvCell).join(";");
  let atual: string[] = [];
  let tam = cab.length;
  const fechar = () => {
    if (!atual.length) return;
    partes.push({ nome: arquivo, text: [cab, ...atual].join("\r\n"), linhas: atual.length });
    atual = []; tam = cab.length;
  };
  for (const r of linhas) {
    const t = r.map(csvCell).join(";");
    if (atual.length >= LINHAS_POR_PARTE || tam + t.length + 2 > BYTES_POR_PARTE) fechar();
    atual.push(t); tam += t.length + 2;
  }
  fechar();
  if (partes.length > 1) partes.forEach((p, i) => { p.nome = `${arquivo} (parte ${i + 1} de ${partes.length})`; });
  return partes;
}

/**
 * Lê o .zip do Astrea. Lança ZipError("not-zip" | "encrypted" | "too-big" | ...) em arquivo inválido.
 * Arquivos que não são planilha (PDF, documentos, imagens) vão para `ignorados`.
 */
export async function lerBackupAstrea(bytes: Uint8Array, inflate: Inflate): Promise<BackupAstrea> {
  if (bytes.length > MAX_ASTREA_BYTES) throw new ZipError("too-big");
  const entries = listZip(bytes).filter((e) => !e.name.endsWith("/") && !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)/i.test(e.name));
  const planilhas: PlanilhaAstrea[] = [];
  const ignorados: string[] = [];
  const offsets = new Set<number>();
  let lido = 0;       // bytes de fato descompactados (o tamanho declarado no .zip não é confiável)
  let lidas = 0;      // planilhas abertas
  const fora = (arquivo: string, motivo: string) => planilhas.push({ arquivo, kind: null, linhas: 0, colunas: [], partes: [], motivo });
  for (const e of entries) {
    const ext = e.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
    if (!["csv", "txt", "xlsx"].includes(ext)) { ignorados.push(e.name); continue; }
    const pelonome = tipoPeloNome(e.name);
    if (pelonome === "outro") { fora(e.name, "Não importamos este tipo de dado (veja a lista ao lado)."); continue; }
    // Duas entradas apontando para os mesmos bytes: .zip montado para inflar o trabalho. Lê só a primeira.
    if (offsets.has(e.offset)) { fora(e.name, "Arquivo repetido dentro do .zip."); continue; }
    offsets.add(e.offset);
    const resta = MAX_TOTAL - lido;
    if (resta <= 0 || lidas >= MAX_PLANILHAS) { fora(e.name, "O backup é grande demais para ler de uma vez. Envie esta planilha sozinha."); continue; }
    lidas++;
    let rows: string[][];
    try {
      const raw = await readZipEntry(bytes, e, inflate, Math.min(MAX_ARQUIVO, resta));
      lido += raw.length;
      if (ext === "xlsx") {
        const usado = { bytes: 0 };
        try {
          rows = await xlsxRows(raw, inflate, { maxRows: MAX_LINHAS + 12, maxUnzipped: Math.min(MAX_ARQUIVO * 2, MAX_TOTAL - lido), usado });
        } finally {
          lido += usado.bytes;
        }
      } else {
        rows = parseCSV(decodeBytes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer), { maxRows: MAX_LINHAS + 12 });
      }
    } catch (err) {
      const m = err instanceof ZipError && err.message === "too-big" ? "Planilha grande demais." : "Não conseguimos ler esta planilha.";
      planilhas.push({ arquivo: e.name, kind: null, linhas: 0, colunas: [], partes: [], motivo: m });
      continue;
    }
    const t = acharTitulos(rows);
    const kind = t.kind ?? (pelonome === "processos" || pelonome === "clientes" ? pelonome : null);
    const map = t.kind ? t.map : kind ? mapear(rows[t.idx] ?? [], kind === "processos" ? PROC : CLI) : {};
    if (!kind || (kind === "processos" && !("numero" in map)) || (kind === "clientes" && !("nome" in map))) {
      planilhas.push({
        arquivo: e.name, kind: null, linhas: Math.max(0, rows.length - 1), colunas: [], partes: [],
        motivo: kind === "processos" ? "Não achamos a coluna do número do processo." : kind === "clientes" ? "Não achamos a coluna do nome." : "Não reconhecemos o conteúdo desta planilha.",
      });
      continue;
    }
    let aviso: string | undefined;
    let titulos = t.idx;
    if (kind === "clientes") {
      // Contatos do Astrea misturam clientes, partes contrárias, testemunhas… Só clientes entram, quando dá para saber.
      const dados = rows.slice(t.idx + 1);
      let iClass: number | undefined;
      for (const k of ["classificacao", "tipo"] as const) {
        if (k in map && pareceClassificacao(dados.map((r) => String(r[map[k]] ?? "")))) {
          iClass = map[k];
          if (k === "tipo") { delete map.tipo; map.classificacao = iClass; }
          break;
        }
      }
      if (iClass == null) {
        delete map.classificacao;
        aviso = "Todos os contatos desta planilha entram como clientes. Se ela tiver partes contrárias ou testemunhas, tire essas linhas da planilha e envie-a pela importação de planilha.";
      } else {
        const ficam = dados.filter((r) => ehCliente(String(r[iClass!] ?? "")));
        const fora = dados.filter((r) => r.some((c) => String(c ?? "").trim())).length - ficam.filter((r) => r.some((c) => String(c ?? "").trim())).length;
        if (fora > 0) aviso = `${fora} contato(s) que não são clientes (partes contrárias, testemunhas e outros) ficaram de fora, pela coluna de tipo de contato.`;
        rows = [rows[t.idx], ...ficam];
        titulos = 0;
      }
    }
    const partes = converter(rows, titulos, kind, map, e.name);
    planilhas.push({
      arquivo: e.name, kind, linhas: partes.reduce((s, p) => s + p.linhas, 0),
      colunas: Object.keys(map).map((k) => ROTULO[k] ?? k), partes,
      ...(partes.length ? {} : { motivo: "A planilha está vazia." }),
      ...(aviso ? { aviso } : {}),
    });
  }
  // Contatos antes de processos: assim os processos já acham os clientes importados.
  planilhas.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "clientes" ? -1 : b.kind === "clientes" ? 1 : a.kind ? -1 : 1));
  return { planilhas, ignorados };
}

export const ERRO_ZIP: Record<string, string> = {
  "not-zip": "Este arquivo não parece um .zip. Envie o backup como veio do Astrea, sem descompactar.",
  "bad-zip": "O .zip está corrompido. Baixe o backup de novo.",
  zip64: "O .zip é grande demais para ler aqui (mais de 4 GB ou 65 mil arquivos).",
  encrypted: "O .zip tem senha. Gere o backup sem senha.",
  "too-big": "O backup passa do limite de 30 MB. Exporte processos e contatos separadamente.",
  "unsupported-compression": "O .zip usa uma compactação que não lemos. Descompacte e envie as planilhas.",
  "no-decompression": "Seu navegador não abre .zip. Atualize o navegador ou descompacte e envie as planilhas.",
};
