import { NextResponse } from "next/server";
import { requireOffice, logActivity } from "@/lib/auth";
import { rateLimit } from "@/lib/security";
import { can } from "@/lib/permissions";
import { formatDoc, maskCEP, maskCPF, maskPhone } from "@/lib/doc";
import { xlsxBuffer, XLSX_MIME, type Celula } from "@/lib/xlsx-write";
import { lerFiltro, listarClientes, FILTROS, type ClienteLista } from "../dados";
import { estadoCivilLabel, tipoDe } from "../qualificacao";

export const runtime = "nodejs";
export const maxDuration = 60;

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita fórmula ao abrir no Excel
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const CANAL: Record<string, string> = { whatsapp: "WhatsApp", ligacao: "Ligação", email: "E-mail", nenhum: "Não contatar" };

type Col = [string, (c: ClienteLista) => Celula, boolean?];

/**
 * Planilha da lista de clientes com a busca (q) e o filtro (f) da tela.
 * ?formato=xlsx: Excel; senão CSV (ponto e vírgula, UTF-8). Valores só para quem vê o financeiro.
 */
export async function GET(req: Request) {
  const ctx = await requireOffice();
  const voltar = (motivo: "negado" | "limite" | "falha" | "grande") =>
    NextResponse.redirect(new URL(`/app/clientes?exportar=${motivo}`, req.url), 303);
  if (!(await can(ctx, "cliente.ver")) || !(await can(ctx, "dados.exportar"))) return voltar("negado");
  if (!(await rateLimit(`export-clientes:${ctx.user.id}`, 20, 3600))) return voltar("limite");
  const url = new URL(req.url);
  const formato = url.searchParams.get("formato") === "xlsx" ? "xlsx" : "csv";
  const filtro = lerFiltro({ f: url.searchParams.get("f") ?? undefined });
  const q = (url.searchParams.get("q") ?? "").slice(0, 60);

  // Exportação lê a carteira inteira em blocos de 1.000 (até 50.000). Passou disso: recusa em vez de
  // entregar uma planilha incompleta sem aviso (o arquivo costuma servir de backup).
  const { rows, verFin, erro, truncado } = await listarClientes(ctx, { q, filtro, extras: true, limite: 50_000 });
  if (erro) return voltar("falha");
  if (truncado) return voltar("grande");

  const cols: Col[] = [
    ["Nome", (c) => c.name],
    ["Tipo", (c) => (tipoDe(c) === "pj" ? "Pessoa jurídica" : "Pessoa física")],
    ["CPF/CNPJ", (c) => (c.document ? formatDoc(c.document) : "")],
    ["Telefone", (c) => (c.phone ? maskPhone(c.phone) : "")],
    ["E-mail", (c) => c.email],
    ["Canal preferido", (c) => (c.preferred_channel ? CANAL[c.preferred_channel] ?? "" : "")],
    ["RG", (c) => c.rg],
    ["Estado civil", (c) => estadoCivilLabel(c.estado_civil)],
    ["Profissão", (c) => c.profissao],
    ["Nacionalidade", (c) => c.nacionalidade],
    ["Razão social", (c) => c.razao_social],
    ["Nome fantasia", (c) => c.nome_fantasia],
    ["Representante", (c) => c.representante_nome],
    ["CPF do representante", (c) => (c.representante_cpf ? maskCPF(c.representante_cpf) : "")],
    ["Cargo do representante", (c) => c.representante_cargo],
    ["CEP", (c) => (c.cep ? maskCEP(c.cep) : "")],
    ["Endereço", (c) => c.logradouro],
    ["Número", (c) => c.endereco_numero],
    ["Complemento", (c) => c.complemento],
    ["Bairro", (c) => c.bairro],
    ["Cidade", (c) => c.cidade],
    ["UF", (c) => c.uf],
    ["Processos", (c) => c.procs.map((p) => p.numero_mask).filter(Boolean).join(", ")],
    ["Prazo em 7 dias", (c) => br(c.prazo)],
    ...(verFin ? [
      ["Vencido (R$)", (c: ClienteLista) => c.vencido / 100, true] as Col,
      ["A vencer (R$)", (c: ClienteLista) => c.aVencer / 100, true] as Col,
    ] : []),
    ["Observações", (c) => c.notes],
    ["Cadastrado em", (c) => br(c.created_at ?? null)],
  ];

  await logActivity(ctx.office.id, ctx.user.id, "export.downloaded", "office", ctx.office.id, {
    format: formato, table: "clients", filtro, busca: q ? true : undefined, linhas: rows.length,
  });
  const nomeFiltro = (FILTROS.find(([k]) => k === filtro)?.[0] ?? "todos").replace(/[^a-z0-9]/g, "");
  const stamp = new Date().toISOString().slice(0, 10);

  if (formato === "xlsx") {
    const linhas: Celula[][] = [cols.map(([h]) => h), ...rows.map((c) => cols.map(([, fn, num]) => {
      const v = fn(c);
      if (num) return typeof v === "number" ? v : null;
      return v === null || v === undefined ? null : String(v);
    }))];
    return new NextResponse(new Uint8Array(xlsxBuffer(linhas, "Clientes")), {
      headers: {
        "content-type": XLSX_MIME,
        "content-disposition": `attachment; filename="clientes-${nomeFiltro}-${stamp}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  }
  const valorBR = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const csv = "﻿" + [
    cols.map(([h]) => csvCell(h)).join(";"),
    ...rows.map((c) => cols.map(([, fn, num]) => { const v = fn(c); return csvCell(num && typeof v === "number" ? valorBR(v) : v); }).join(";")),
  ].join("\r\n");
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="clientes-${nomeFiltro}-${stamp}.csv"`,
      "cache-control": "no-store",
    },
  });
}
