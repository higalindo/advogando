import { test } from "node:test";
import assert from "node:assert/strict";
import { sugerirEtapa, sugestaoFinal, ETAPA_PROCESSO_KEYS, TIPO_KEYS } from "../src/app/app/(shell)/board/board-config.ts";

test("seis etapas, na ordem do fluxo", () => {
  assert.deepEqual(ETAPA_PROCESSO_KEYS, ["conhecimento", "instrucao", "sentenca", "recursal", "cumprimento", "encerrado"]);
});

test("tipos de tarefa incluem cliente e documento e mantêm os antigos", () => {
  for (const k of ["peca", "diligencia", "cliente", "documento", "administrativo", "outro", "audiencia", "reuniao", "ligacao"]) assert.ok(TIPO_KEYS.includes(k), k);
});

test("sugerirEtapa: instrução e sentença, com a publicação como fonte", () => {
  const instr = sugerirEtapa("conhecimento", null, [{ ai_summary: "Designada audiência de instrução e julgamento.", data: "2026-11-20" }]);
  assert.equal(instr?.etapa, "instrucao");
  assert.deepEqual(instr?.fonte, { data: "2026-11-20", resumo: "Designada audiência de instrução e julgamento." });

  const sent = sugerirEtapa("instrucao", null, [{ ai_title: "Sentença: julgo procedente o pedido", data: "2026-11-21" }]);
  assert.equal(sent?.etapa, "sentenca");
});

test("sugerirEtapa: só avança no fluxo; cumprimento de sentença não vira 'sentença'", () => {
  assert.equal(sugerirEtapa("recursal", null, [{ ai_summary: "Laudo pericial juntado." }]), null);
  assert.equal(sugerirEtapa("conhecimento", null, [{ ai_summary: "Intime-se para o cumprimento de sentença." }]), null);
  assert.equal(sugerirEtapa("sentenca", null, [{ tipo_documento: "Acórdão" }])?.etapa, "recursal");
  assert.equal(sugerirEtapa("cumprimento", null, [{ ai_summary: "Arquivem-se os autos." }])?.etapa, "encerrado");
});

test("sugestaoFinal: a data gravada pela IA vira a fonte", () => {
  const s = sugestaoFinal("conhecimento", null, { etapa: "sentenca", motivo: "Saiu a sentença. (publicação de 03/12/2026)", trecho: "julgo procedente" }, null);
  assert.equal(s?.etapa, "sentenca");
  assert.equal(s?.motivo, "Saiu a sentença.");
  assert.deepEqual(s?.fonte, { data: "2026-12-03", resumo: "julgo procedente" });
});
