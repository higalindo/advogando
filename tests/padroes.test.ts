import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { META_DIAS_PADRAO, META_DIAS_PADRAO_ANTIGO } from "../src/lib/meta-interna.ts";
import { HORA_RESUMO_PADRAO, RODADAS_BRT, horaDoResumo } from "../src/lib/lembretes.ts";
import { HORA_CONTROLE_PADRAO } from "../src/lib/controle-avisos.ts";

/*
 * Padrões de fábrica: meta interna de 1 dia útil para escritório novo, resumo da manhã às 9h e
 * controle de prazos (dia do vencimento) a partir das 14h. Quem já gravou um valor mantém o seu.
 */

const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("meta interna: escritório novo nasce com 1 dia útil; quem já existe não é alterado", () => {
  assert.equal(META_DIAS_PADRAO, 1);
  const sql = ler("../supabase/migrations/20261220000100_1_padroes_meta_interna.sql")
    .split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim().toLowerCase();
  assert.equal(sql, `alter table public.offices alter column meta_dias set default ${META_DIAS_PADRAO};`);
  assert.doesNotMatch(sql, /\bupdate\b/, "a migração não mexe nas linhas existentes");
  // o cadastro grava o padrão e tem reserva para ambiente sem a coluna
  const cadastro = ler("../src/app/app/onboarding/actions.ts");
  assert.match(cadastro, /insert\(\{ \.\.\.rascunho, meta_dias: META_DIAS_PADRAO \}\)/);
  assert.match(cadastro, /colunaAusente\(error\)\) \(\{ data: office, error \} = await sb\.from\("offices"\)\.insert\(rascunho\)/);
});

test("meta interna e horários: ajuda e base do chat citam os padrões atuais", () => {
  const ajuda = ler("../src/lib/help-articles.ts");
  const chat = ler("../src/lib/chat-base/perguntas.ts");
  assert.ok(ajuda.includes("Por padrão, a meta fica 1 dia útil antes do vencimento."));
  assert.ok(chat.includes("Por padrão fica 1 dia útil antes"));
  assert.ok(chat.includes("a partir de um horário (padrão 14h)"));
  for (const texto of [ajuda, chat]) {
    assert.doesNotMatch(texto, /Por padrão,? (a meta )?fica 2 dias úteis/);
    assert.doesNotMatch(texto, /padrão 15h/);
  }
});

test("resumo às 9h e controle às 14h têm rodada no cron de lembretes (vercel.json, UTC = Brasília + 3)", () => {
  assert.equal(HORA_RESUMO_PADRAO, 9);
  assert.equal(HORA_CONTROLE_PADRAO, 14);
  const crons = JSON.parse(ler("../vercel.json")).crons as { path: string; schedule: string }[];
  const horasUtc = new Set<number>();
  for (const c of crons.filter((x) => x.path === "/api/cron/lembretes")) {
    const [min, hora] = c.schedule.split(" ");
    assert.equal(min, "0");
    for (const parte of hora.split(",")) {
      const [a, b] = parte.split("-").map(Number);
      for (let h = a; h <= (b ?? a); h++) horasUtc.add(h);
    }
  }
  for (const brt of [HORA_RESUMO_PADRAO, HORA_CONTROLE_PADRAO]) {
    assert.ok(horasUtc.has(brt + 3), `vercel.json roda os lembretes às ${brt}h de Brasília`);
    assert.ok((RODADAS_BRT as readonly number[]).includes(brt), `RODADAS_BRT tem ${brt}h`);
  }
  // a busca diária do DJEN (08:24 e repescagem 08:44 de Brasília) termina antes do resumo
  const djen = crons.find((x) => x.path === "/api/cron/djen" && x.schedule.startsWith("24,44 "));
  assert.ok(djen);
  assert.ok(Number(djen.schedule.split(" ")[1]) - 3 < HORA_RESUMO_PADRAO);
});

test("meta interna: rascunho criado antes do padrão novo conclui o cadastro com 1 dia útil", () => {
  assert.equal(META_DIAS_PADRAO_ANTIGO, 2);
  const rota = ler("../src/app/api/onboarding/route.ts");
  // só troca o default antigo de fábrica, e só no escritório que está concluindo o cadastro
  assert.match(rota, /update\(\{ meta_dias: META_DIAS_PADRAO \}\)\.eq\("id", office\.id\)\.eq\("meta_dias", META_DIAS_PADRAO_ANTIGO\)/);
  assert.ok(rota.indexOf("meta_dias: META_DIAS_PADRAO }") < rota.indexOf("await marcarConcluido(office.id"), "antes de selar o cadastro");
});

test("resumo às 9h: quem já tinha escolhido 9h mantém a escolha (migração de uma vez só)", () => {
  const sql = ler("../supabase/migrations/20261220000200_1_resumo_9h_hora_propria.sql")
    .split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").toLowerCase();
  assert.match(sql, /where digest_hour = 9\s+and not \(coalesce\(prefs, '\{\}'::jsonb\) \? 'resumo_hora_propria'\)/);
  assert.ok(sql.includes("|| '{\"resumo_hora_propria\": true}'::jsonb"));
  // trava: só roda enquanto o default da coluna ainda é o antigo (7); depois troca para o padrão atual
  assert.ok(sql.includes("= '7' then"));
  assert.ok(sql.includes("alter column digest_hour set default " + HORA_RESUMO_PADRAO + ";"));
  // com a marca, 9h escolhida à mão não segue o escritório
  assert.equal(horaDoResumo({ digestHour: 9, prefs: { resumo_hora_propria: true }, officeHour: 8 }), 9);
});

test("escritório sem hora gravada: a tela somente leitura mostra o padrão atual, não um número solto", () => {
  const tela = ler("../src/app/app/(shell)/escritorio/tabs/preferencias.tsx");
  assert.ok(tela.includes("{resumoHora ?? HORA_RESUMO_PADRAO}h"));
  assert.doesNotMatch(tela, /resumoHora \?\? \d/);
});
