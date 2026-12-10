import "server-only";
/**
 * Intimação colada ou enviada em PDF (item 2.1): lê com a IA (orçamento e limites de ai-guard), acha o
 * processo pelo número CNJ, calcula o prazo com o MESMO motor do DJEN e grava na caixa como publicação de
 * origem "externa", com o prazo "a confirmar" (ou já CONFIRMADO, se o escritório escolheu "Agendar automaticamente",
 * o prazo não tem nenhuma dúvida e quem colou pode confirmar prazos: fica "a revisar" no Hoje). Falha da IA não perde a intimação: ela entra para leitura
 * humana ("Leia e decida") e a pessoa lança o prazo à mão no detalhe.
 *
 * Chamada pela rota /api/intimacao-externa, que já conferiu sessão, origem, permissão e limite de uso.
 * Grava com a service role (publicações não aceitam insert pela sessão: RLS de 20261204000001) e sempre
 * com o office_id de quem está logado. Nada do texto vai para o log.
 */
import { createAdminClient } from "@/lib/supabase/server";
import { analisarPublicacao, type AiPublicacao } from "@/lib/ai-publicacao";
import { cortarNaPalavra } from "@/lib/ai-guard";
import { categoriaPelaLeitura, ehJuizado, isParaQuem, regraDobro } from "@/lib/prazos";
import { ATOS_RECURSO, avisoPrazoTabela } from "@/lib/prazos-legais";
import { hojeBR, holidaysFor, membrosComPermissao } from "@/lib/sync";
import { colunaAutoAusente, modoEfetivo, motivoNaoAuto } from "@/lib/prazos-modo";
import { sendPush } from "@/lib/push";
import { logActivity } from "@/lib/auth";
import { sha256 } from "@/lib/security";
import { MOTOR_VERSAO } from "@/app/app/(shell)/publicacoes/_lib/dobro";
import { readAiSettings } from "@/app/app/(shell)/escritorio/lib";
import { gravarSugestoes } from "@/lib/audiencias-sugeridas-db";
import {
  PREFIXO_HASH, avisoPossivelDuplicata, calcularPrazoExterno, janelaDuplicidade, escolherNumero, normalizarParaHash, rotuloFonte,
  type ExternaInfo, type FonteExterna, type ModoData,
} from "@/lib/intimacao-externa";

export type EntradaIntimacao = {
  officeId: string;
  office: unknown;
  userId: string;
  nomeUsuario: string;
  podeConfirmar: boolean;
  metaDias: number;
  texto: string;
  entrada: "texto" | "pdf";
  fonte: FonteExterna;
  modo: ModoData;
  dataInformada: string;
  numeroInformado: string | null;
};

export type ResultadoIntimacao =
  | {
    ok: true; id: string; duplicada: boolean;
    /** "ok" leu; "desligada" IA do escritório desligada; "falhou" erro ou orçamento (fica para leitura humana). */
    ia: "ok" | "desligada" | "falhou" | "orcamento";
    prazo: { dataFim: string; incerto: boolean } | null;
    numero: string | null;
    processoCadastrado: boolean;
    audiencia: boolean;
    /** Prazo agendado automaticamente (já confirmado na Agenda, a revisar no Hoje). */
    auto: boolean;
    /** Publicação do DJEN do mesmo processo perto da mesma data: pode ser o mesmo ato. */
    parecida?: { id: string; data: string } | null;
  }
  | { ok: false; error: string };

/** Hash de duplicidade (publications.hash). */
export const hashDaIntimacao = (texto: string) => `${PREFIXO_HASH}${sha256(normalizarParaHash(texto)).slice(0, 48)}`;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const colunaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find .* column/i.test(e.message ?? ""));

export async function lancarIntimacaoExterna(i: EntradaIntimacao): Promise<ResultadoIntimacao> {
  const sb = createAdminClient();
  const hash = hashDaIntimacao(i.texto);

  // Já colada antes (mesmo texto): devolve a que existe
  const { data: existe } = await sb.from("publications").select("id").eq("office_id", i.officeId).eq("hash", hash).maybeSingle();
  if (existe) return { ok: true, id: String(existe.id), duplicada: true, ia: "ok", prazo: null, numero: null, processoCadastrado: false, audiencia: false, auto: false };

  // ---------- Leitura pela IA (só sugere) ----------
  let ai: AiPublicacao | null = null;
  let ia: "ok" | "desligada" | "falhou" | "orcamento" = "ok";
  const preNumero = escolherNumero(i.texto, i.numeroInformado, null);
  if (!readAiSettings(i.office).resumo_publicacao) ia = "desligada";
  else {
    try {
      ai = await analisarPublicacao({
        texto: i.texto, tribunal: preNumero.tribunal, tipo: "Intimação", classe: null,
        officeId: i.officeId, userId: i.userId, externa: true, dataDisponibilizacao: i.dataInformada,
      });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      ia = /Orçamento/i.test(msg) ? "orcamento" : "falhou";
      // Só a categoria do erro (nunca o texto da intimação)
      console.warn("[intimacao-externa] leitura por IA falhou", ia, msg.slice(0, 80));
    }
  }

  const numero = escolherNumero(i.texto, i.numeroInformado, ai?.numero_processo ?? null);
  const tribunal = numero.tribunal;
  let processId: string | null = null;
  if (numero.numero) {
    const { data: proc } = await sb.from("processes").select("id").eq("office_id", i.officeId).eq("numero", numero.numero).maybeSingle();
    processId = proc ? String(proc.id) : null;
  }

  // ---------- Mesmo ato já veio pelo DJEN? (mesmo processo, data próxima) ----------
  let parecida: { id: string; data: string } | null = null;
  if (numero.numero) {
    const j = janelaDuplicidade(i.dataInformada);
    const { data: pp } = await sb.from("publications").select("id, data_disponibilizacao")
      .eq("office_id", i.officeId).eq("numero_processo", numero.numero).eq("ativo", true)
      .gte("data_disponibilizacao", j.de).lte("data_disponibilizacao", j.ate)
      .not("hash", "like", `${PREFIXO_HASH}%`)
      .order("data_disponibilizacao", { ascending: false }).limit(1);
    const p0 = (pp ?? [])[0] as { id: string; data_disponibilizacao: string } | undefined;
    if (p0) parecida = { id: String(p0.id), data: String(p0.data_disponibilizacao).slice(0, 10) };
  }

  const holidays = await holidaysFor(tribunal).catch(() => []);
  const vaiTerPrazo = !!(ai && ai.exige_providencia && ai.prazo_dias && ai.prazo_confianca !== "baixa");
  // Dobro decidido pelo motor a partir de "para quem corre" (intimação de portal = autos eletrônicos)
  const motivo = ai && ai.em_dobro && isParaQuem(ai.dobro_motivo) && ai.dobro_motivo !== "comum" ? ai.dobro_motivo : null;
  const regra = motivo ? regraDobro(motivo, {
    autosEletronicos: true, juizado: ehJuizado(ai?.classe ?? null, ai?.orgao ?? null), rito: ai?.rito,
    recurso: ai?.prazo_ato ? ATOS_RECURSO.has(ai.prazo_ato) : undefined,
  }) : null;
  const emDobro = regra ? regra.emDobro : !!ai?.em_dobro;
  // A conta sempre sai (mesmo sem prazo): dá a data de "publicação" (ciência efetiva) gravada na publicação
  const calc = calcularPrazoExterno({
    modo: i.modo, dataInformada: i.dataInformada, dias: ai?.prazo_dias ?? 1,
    contagem: ai?.contagem ?? "uteis", emDobro, holidays, reuPreso: !!ai?.reu_preso, metaDiasUteis: i.metaDias,
  });

  const agora = new Date().toISOString();
  const externa: ExternaInfo = {
    fonte: i.fonte, modo: i.modo, data_informada: i.dataInformada, entrada: i.entrada, enviado_por: i.userId, enviado_em: agora,
  };
  const categoria = ai
    ? categoriaPelaLeitura({ temPrazo: vaiTerPrazo, exigeProvidencia: !!ai.exige_providencia, tipoComunicacao: "Intimação", sugerida: ai.categoria })
    : "leia_decida";
  const titulo = ai ? cortarNaPalavra(ai.titulo || ai.ato || "Intimação colada", 120) : `Intimação colada · ${rotuloFonte(i.fonte)}`;
  const linha: Record<string, unknown> = {
    office_id: i.officeId, oab_id: null, process_id: processId, djen_id: null, hash,
    tribunal, orgao: ai?.orgao ?? null, tipo_comunicacao: "Intimação", tipo_documento: rotuloFonte(i.fonte), classe: ai?.classe ?? null,
    numero_processo: numero.numero, numero_processo_mask: numero.mascara,
    data_disponibilizacao: calc.disponibilizacaoMotor, data_publicacao: calc.dataPublicacao,
    texto: i.texto, link: null, meio: "D", ativo: true, destinatarios: [], advogados: [],
    status: "nova", categoria,
    ai_status: ai ? "done" : "skipped",
    ai_title: titulo, ai_summary: ai?.resumo ?? null, ai_ato: ai?.ato ?? null, ai_providencia: ai?.providencia ?? null,
    ai_urgencia: ai?.urgencia ?? null,
    ai_json: ai ? { ...ai, origem: "ia", externa } : { origem: "manual", externa, partes: [], datas_citadas: [] },
    origem: "externa",
  };
  let ins = await sb.from("publications").insert(linha).select("id").single();
  if (ins.error && colunaAusente(ins.error)) {
    // Migração 20261215000100_1 pendente: grava sem a coluna (o prefixo do hash identifica a origem)
    const { origem: _o, ...semOrigem } = linha;
    void _o;
    ins = await sb.from("publications").insert(semOrigem).select("id").single();
  }
  if (ins.error || !ins.data) {
    if (ins.error?.code === "23505") {
      // Corrida: a mesma intimação foi gravada agora por outro clique
      const { data: ja } = await sb.from("publications").select("id").eq("office_id", i.officeId).eq("hash", hash).maybeSingle();
      if (ja) return { ok: true, id: String(ja.id), duplicada: true, ia, prazo: null, numero: numero.mascara, processoCadastrado: !!processId, audiencia: false, auto: false };
    }
    console.error("[intimacao-externa] gravar publicação", ins.error?.code, ins.error?.message?.slice(0, 160));
    return { ok: false, error: "Não foi possível guardar a intimação. Tente de novo em instantes." };
  }
  const pubId = String(ins.data.id);

  // ---------- Prazo sugerido (a confirmar) ----------
  let prazo: { dataFim: string; incerto: boolean } | null = null;
  let prazoAuto = false;
  if (vaiTerPrazo && ai?.prazo_dias) {
    const tituloPrazo = cortarNaPalavra(ai.providencia ?? ai.ato ?? "Prazo", 160);
    const avisos = [
      ...(parecida ? [avisoPossivelDuplicata("djen", parecida.data)] : []),
      ...(regra?.aviso ? [regra.aviso] : []), ...calc.avisos,
    ];
    const tabela = avisoPrazoTabela(ai.prazo_tabela, ai.prazo_dias, ai.contagem, ai.fundamento);
    if (tabela) avisos.push(tabela);
    // Modo automático (src/lib/prazos-modo.ts): só agenda sozinho o prazo sem nenhuma dúvida e quando quem colou
    // pode confirmar prazos; o resto fica "sugerido", como sempre.
    let auto = false;
    if (i.podeConfirmar && modoEfetivo(obj(i.office).settings) === "automatico") {
      let duplicata = !!parecida, processoEncerrado = false;
      if (processId) {
        const [{ data: proc }, { data: outros }] = await Promise.all([
          sb.from("processes").select("status, etapa").eq("id", processId).eq("office_id", i.officeId).maybeSingle(),
          sb.from("deadlines").select("id").eq("office_id", i.officeId).eq("process_id", processId)
            .eq("data_fim", calc.dataFim).in("status", ["sugerido", "confirmado"]).limit(1),
        ]);
        const pr = proc as { status?: string | null; etapa?: string | null } | null;
        processoEncerrado = pr?.status === "arquivado" || pr?.etapa === "encerrado";
        duplicata ||= !!outros?.length;
      }
      auto = motivoNaoAuto({
        exigeProvidencia: !!ai.exige_providencia, prazoDias: ai.prazo_dias, confianca: ai.prazo_confianca,
        dataFim: calc.dataFim, hoje: hojeBR(), ativa: true, duplicata, avisoDobro: regra?.aviso ?? null,
        avisos: calc.avisos, processoEncerrado,
      }) === null;
    }
    const linhaPrazo: Record<string, unknown> = {
      office_id: i.officeId, publication_id: pubId, process_id: processId,
      title: tituloPrazo, prazo_dias: ai.prazo_dias, contagem: ai.contagem ?? "uteis",
      em_dobro: emDobro, data_inicio: calc.dataInicio, data_fim: calc.dataFim, meta_interna: calc.metaInterna,
      explanation: {
        steps: calc.steps, resumo: calc.resumo, avisos, trecho: ai.trecho_prazo,
        versao: MOTOR_VERSAO, calculado_em: agora, publicacao: calc.dataPublicacao, tribunal, meta_dias: i.metaDias,
        lancado_por: i.userId, externa: { modo: i.modo, data_informada: i.dataInformada },
        ...(ai.rito ? { rito: ai.rito } : {}), ...(ai.reu_preso ? { reu_preso: true } : {}),
        ...(ai.prazo_tabela ? { prazo_tabela: ai.prazo_tabela } : {}),
        ...(motivo ? { dobro_motivo: motivo, dobro_fundamento: regra?.fundamento ?? null, dobro_afastado: !emDobro } : {}),
      },
      fundamento: ai.fundamento, status: "sugerido",
      ...(motivo ? { dobro_motivo: motivo } : {}),
    };
    // Automático: já confirmado (entra nos lembretes) por quem colou, "a revisar" até Manter/Descartar no Hoje.
    const dados = auto ? { ...linhaPrazo, status: "confirmado", auto_agendado: true, confirmed_by: i.userId, confirmed_at: agora } : linhaPrazo;
    let insPrazo = await sb.from("deadlines").insert(dados).select("id").single();
    if (auto && insPrazo.error && colunaAutoAusente(insPrazo.error)) {
      // Migração 20261217000100_1 pendente: volta ao "sugerido" de sempre
      auto = false;
      insPrazo = await sb.from("deadlines").insert(linhaPrazo).select("id").single();
    }
    const dl = insPrazo.data;
    if (dl) {
      await sb.from("events").insert({
        office_id: i.officeId, title: `Prazo: ${tituloPrazo}`, kind: "prazo",
        starts_at: `${calc.dataFim}T12:00:00-03:00`, all_day: true, provisional: !auto,
        deadline_id: dl.id, process_id: processId, created_by: i.userId,
      });
      prazo = { dataFim: calc.dataFim, incerto: false };
      if (auto) {
        prazoAuto = true;
        await logActivity(i.officeId, i.userId, "deadline.auto_agendado", "deadline", String(dl.id), {
          publication_id: pubId, data_fim: calc.dataFim, origem: "externa",
        }).catch(() => undefined);
      }
    } else {
      // Não gravou o prazo: fica para leitura humana
      await sb.from("publications").update({ categoria: "leia_decida" }).eq("id", pubId).eq("office_id", i.officeId);
    }
  }

  // ---------- Audiência sugerida ----------
  const audiencia = (await gravarSugestoes(i.officeId, [{
    id: pubId, office_id: i.officeId, process_id: processId, categoria, texto: i.texto,
    ai_json: linha.ai_json, data_disponibilizacao: calc.disponibilizacaoMotor, destinatarios: [], ativo: true, status: "nova",
  }])) > 0;

  // ---------- Avisos ----------
  if (prazo && !i.podeConfirmar) {
    try {
      const quem = (await membrosComPermissao(sb, i.officeId, ["prazo.confirmar"])).filter((u) => u !== i.userId);
      if (quem.length) {
        const title = `Prazo a confirmar · ${numero.mascara ?? "intimação colada"}`;
        const body = `${i.nomeUsuario} colou uma intimação (${rotuloFonte(i.fonte)}) com prazo até ${prazo.dataFim.split("-").reverse().join("/")}. Confira e confirme.`;
        const link = `/app/publicacoes/${pubId}`;
        await sb.from("notifications").insert(quem.map((user_id) => ({ user_id, office_id: i.officeId, title, body, link })));
        await sendPush(quem, { title, body, url: link }).catch(() => undefined);
      }
    } catch (e) {
      console.error("[intimacao-externa] aviso", (e as Error).message);
    }
  }
  await logActivity(i.officeId, i.userId, "publication.external", "publication", pubId, {
    fonte: i.fonte, modo: i.modo, entrada: i.entrada, ia, prazo: !!prazo, auto: prazoAuto, processo: !!processId, audiencia, parecida: !!parecida,
  }).catch(() => undefined);

  return {
    ok: true, id: pubId, duplicada: false, ia,
    prazo: prazo ?? (ai?.prazo_dias && ai.prazo_confianca === "baixa" ? { dataFim: "", incerto: true } : null),
    numero: numero.mascara, processoCadastrado: !!processId, audiencia, auto: prazoAuto, parecida,
  };
}
