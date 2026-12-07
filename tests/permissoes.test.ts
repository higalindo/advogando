import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolvePerms, can, permsFor, forgetPerms, funcoesDoEscritorio, funcaoPadrao,
  ALL_PERMS, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS,
} from "../src/lib/permissions.ts";
import { supabaseFalso } from "./_supabase-falso.ts";

// ---------- resolvePerms (puro) ----------

test("titular pode tudo, inclusive o que é só do titular", () => {
  const s = resolvePerms({ role: "owner", functionPerms: [], exceptions: [{ perm: "fin.ver", allowed: false }] });
  assert.equal(s.size, ALL_PERMS.length);
  assert.ok(s.has("dados.zerar"));
  assert.ok(s.has("fin.ver")); // exceção não retira nada do titular
});

test("sócio (admin) pode tudo menos o que é só do titular; função e exceções não retiram", () => {
  const s = resolvePerms({ role: "admin", functionPerms: ["pub.ver"], exceptions: [{ perm: "plano.gerenciar", allowed: false }] });
  for (const p of OWNER_ONLY_PERMS) assert.equal(s.has(p), false, p);
  for (const p of ADMIN_ONLY_PERMS) assert.equal(s.has(p), true, p);
  assert.equal(s.size, ALL_PERMS.length - OWNER_ONLY_PERMS.length);
});

test("membro sem função gravada: padrão Advogado(a)", () => {
  const s = resolvePerms({ role: "member", functionPerms: null });
  assert.deepEqual([...s].sort(), [...funcaoPadrao("advogado")!.perms].sort());
  assert.equal(s.has("fin.ver"), false);
});

test("membro com função personalizada: vale a lista dela, sem permissões inválidas", () => {
  const s = resolvePerms({ role: "member", functionPerms: ["fin.ver", "fin.lancar", "inventada.x"] });
  assert.deepEqual([...s].sort(), ["fin.lancar", "fin.ver"]);
});

test("exceções da pessoa: concedem e retiram; permissão desconhecida é ignorada", () => {
  const s = resolvePerms({
    role: "member", functionPerms: ["pub.ver", "prazo.lancar"],
    exceptions: [{ perm: "fin.ver", allowed: true }, { perm: "prazo.lancar", allowed: false }, { perm: "nada.disso", allowed: true }],
  });
  assert.deepEqual([...s].sort(), ["fin.ver", "pub.ver"]);
});

test("membro nunca recebe permissão de sócio nem do titular, nem por função nem por exceção", () => {
  const s = resolvePerms({
    role: "member", functionPerms: ["equipe.gerenciar", "dados.zerar", "pub.ver"],
    exceptions: [{ perm: "plano.gerenciar", allowed: true }, { perm: "funcoes.editar", allowed: true }],
  });
  for (const p of [...ADMIN_ONLY_PERMS, ...OWNER_ONLY_PERMS]) assert.equal(s.has(p), false, p);
  assert.ok(s.has("pub.ver"));
});

test("funcoesDoEscritorio: ajuste de função padrão mantém a base; função nova entra depois, sem dados.zerar", () => {
  const fs = funcoesDoEscritorio([
    { key: "estagiario", name: "Estagiário(a)", description: null, base_role: "admin", perms: ["pub.ver"] },
    { key: "controladoria", name: "Controladoria", description: "Prazos", base_role: "member", perms: ["prazo.lancar", "dados.zerar", "xx"] },
  ]);
  const est = fs.find((f) => f.key === "estagiario")!;
  assert.equal(est.base, "member");
  assert.equal(est.overridesPreset, true);
  assert.deepEqual(est.perms, ["pub.ver"]);
  const ctrl = fs.at(-1)!;
  assert.equal(ctrl.key, "controladoria");
  assert.equal(ctrl.custom, true);
  assert.deepEqual(ctrl.perms, ["prazo.lancar"]);
});

// ---------- can() com o banco simulado ----------

const OFF = "off-1";
const ctx = (sb: unknown, user: string) => ({ supabase: sb, office: { id: OFF }, user: { id: user } });

test("can: titular, membro com função personalizada, exceção que retira e quem não é do escritório", async () => {
  const { sb } = supabaseFalso({
    office_members: [
      { office_id: OFF, user_id: "dono", role: "owner", function_key: null },
      { office_id: OFF, user_id: "ana", role: "member", function_key: "controladoria" },
    ],
    office_roles: [{ office_id: OFF, key: "controladoria", perms: ["prazo.lancar", "prazo.confirmar", "fin.ver"] }],
    member_permissions: [{ office_id: OFF, user_id: "ana", perm: "fin.ver", allowed: false }],
  });
  assert.equal(await can(ctx(sb, "dono"), "dados.zerar"), true);
  assert.equal(await can(ctx(sb, "ana"), "prazo.confirmar"), true);
  assert.equal(await can(ctx(sb, "ana"), "fin.ver"), false); // retirada pela exceção
  assert.equal(await can(ctx(sb, "ana"), "pub.triar"), false); // fora da função
  assert.equal(await can(ctx(sb, "estranho"), "pub.ver"), false); // não é membro: permissão negada
});

test("can: sem a migração de funções (colunas/tabelas ausentes), cai no padrão do papel", async () => {
  const { sb } = supabaseFalso(
    { office_members: [{ office_id: OFF, user_id: "bia", role: "member" }] },
    { falhar: { office_roles: { message: "relation does not exist" }, member_permissions: { message: "relation does not exist" } } },
  );
  const s = await permsFor(ctx(sb, "bia"));
  assert.deepEqual([...s].sort(), [...funcaoPadrao("advogado")!.perms].sort());
});

test("can: banco com erro não lança e nega", async () => {
  const sb = { from: () => { throw new Error("fora do ar"); } };
  assert.equal(await can(ctx(sb, "x"), "pub.ver"), false);
});

test("permsFor guarda por requisição; forgetPerms descarta depois de mudar a função", async () => {
  const { sb, db } = supabaseFalso({
    office_members: [{ office_id: OFF, user_id: "caio", role: "member", function_key: "financeiro" }],
    office_roles: [], member_permissions: [],
  });
  assert.equal(await can(ctx(sb, "caio"), "fin.ver"), true);
  db.office_members[0].function_key = "estagiario";
  assert.equal(await can(ctx(sb, "caio"), "fin.ver"), true); // ainda em cache
  forgetPerms(ctx(sb, "caio"));
  assert.equal(await can(ctx(sb, "caio"), "fin.ver"), false);
});
