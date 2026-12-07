// Cria dados FICTÍCIOS para testar o app localmente: usuários *@advogando.test, 2 escritórios,
// clientes, processos e publicações inventadas (nenhum dado real).
// Uso: node scripts/seed-teste.mjs        (lê .env.local; grava as senhas em supabase/seed-teste.local.json)
// Rodar de novo é seguro: reaproveita o que já existe.
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";

const env = Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const OUT = "supabase/seed-teste.local.json";
const saved = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { users: {} };

const pass = () => randomBytes(12).toString("base64url") + "a9!";
const must = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data; };

const USERS = [
  ["admin", "admin@advogando.test", "Admin Plataforma"],
  ["socioA", "socio.a@advogando.test", "Ana Sócia (Escritório A)"],
  ["membroA", "membro.a@advogando.test", "Marcos Membro (Escritório A)"],
  ["socioB", "socio.b@advogando.test", "Beatriz Sócia (Escritório B)"],
  ["novo", "novo@advogando.test", "Nina Nova (sem escritório)"],
];

async function ensureUser(key, email, name) {
  const list = must(await sb.auth.admin.listUsers({ perPage: 200 }), "listUsers");
  let u = list.users.find((x) => x.email === email);
  const password = saved.users[key]?.password ?? pass();
  if (!u) u = must(await sb.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } }), "createUser").user;
  else await sb.auth.admin.updateUserById(u.id, { password });
  await sb.from("profiles").update({ full_name: name, role_type: key === "novo" ? null : "advogado" }).eq("id", u.id);
  saved.users[key] = { email, password, id: u.id };
  return u.id;
}

function cnj(seq, ano, j, tr, orgao) {
  const n = String(seq).padStart(7, "0"), o = String(orgao).padStart(4, "0"), t = String(tr).padStart(2, "0");
  const dv = 98 - Number(BigInt(`${n}${ano}${j}${t}${o}00`) % 97n);
  const d = String(dv).padStart(2, "0");
  return { numero: `${n}${d}${ano}${j}${t}${o}`, mask: `${n}-${d}.${ano}.${j}.${t}.${o}` };
}

function diasUteisAtras(n) {
  const d = new Date(Date.now() - 3 * 3600_000); // Brasília
  let c = 0;
  while (c < n) { d.setUTCDate(d.getUTCDate() - 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) c++; }
  return d.toISOString().slice(0, 10);
}

async function ensureOffice({ name, city, plan, status, ownerId, members, oab }) {
  let { data: off } = await sb.from("offices").select("id").eq("name", name).maybeSingle();
  if (!off) {
    off = must(await sb.from("offices").insert({
      name, city, plan, status, works_alone: false, created_by: ownerId,
      trial_ends_at: status === "trialing" ? new Date(Date.now() + 5 * 86400_000).toISOString() : null,
      onboarding: { steps: { oab: true } },
    }).select("id").single(), "office");
  }
  // Cadastro concluído (src/lib/cadastro-etapas.ts): o registro "office.created" do servidor faz o escritório de teste
  // contar como cadastro antigo concluído, sem passar pelas etapas plano/cartão/escritório.
  const { data: criado } = await sb.from("activity_log").select("id").eq("office_id", off.id).eq("action", "office.created").limit(1);
  if (!criado?.length) await sb.from("activity_log").insert({ office_id: off.id, user_id: ownerId, action: "office.created", entity: "office", entity_id: off.id, meta: { seed: true } });
  for (const [uid, role] of members) await sb.from("office_members").upsert({ office_id: off.id, user_id: uid, role }, { onConflict: "office_id,user_id" });
  let { data: o } = await sb.from("oabs").select("id").eq("office_id", off.id).eq("number", oab.number).maybeSingle();
  if (!o) o = must(await sb.from("oabs").insert({ office_id: off.id, uf: oab.uf, number: oab.number, holder_name: oab.holder, verified: false, verified_source: "teste", first_backfill_done: true, last_synced_at: new Date().toISOString() }).select("id").single(), "oab");
  return { officeId: off.id, oabId: o.id };
}

const TEXTOS = [
  ["Intimação", "Despacho", "Intime-se a parte autora, por seu advogado, para, no prazo de 15 (quinze) dias, manifestar-se sobre a contestação e documentos juntados, nos termos do art. 351 do CPC. Cumpra-se."],
  ["Intimação", "Sentença", "Ante o exposto, JULGO PROCEDENTE o pedido para condenar a ré ao pagamento de R$ 12.500,00 a título de danos materiais. Custas pela ré. Honorários de 10% sobre o valor da condenação. Publique-se. Intimem-se."],
  ["Intimação", "Ato ordinatório", "Fica a parte intimada a recolher as custas de diligência do oficial de justiça no prazo de 5 (cinco) dias, sob pena de extinção."],
  ["Intimação", "Decisão", "Defiro a tutela de urgência. Designo audiência de conciliação para o dia 15/01/2027, às 14h00, a ser realizada por videoconferência. Cite-se e intime-se."],
  ["Pauta", "Pauta de julgamento", "Pauta de julgamento da sessão virtual da 3ª Câmara de Direito Privado. Processo incluído para julgamento."],
  ["Intimação", "Despacho", "Ciência às partes do retorno dos autos do Tribunal. Nada sendo requerido, arquivem-se."],
];

async function seedOfficeData(officeId, oabId, ownerId, prefix, tribunal, trNum, uf) {
  const clientes = [["Maria da Silva Teste", "529.982.247-25", "(11) 98765-4321"], ["Comércio Exemplo Ltda", "11.222.333/0001-81", "(11) 3333-4444"], [`Cliente ${prefix} Sem Processo`, null, null]];
  const cids = [];
  for (const [nm, doc, ph] of clientes) {
    let { data: c } = await sb.from("clients").select("id").eq("office_id", officeId).eq("name", nm).maybeSingle();
    if (!c) c = must(await sb.from("clients").insert({ office_id: officeId, name: nm, document: doc ? doc.replace(/\D/g, "") : null, phone: ph ? ph.replace(/\D/g, "") : null, email: null, created_by: ownerId }).select("id").single(), "client");
    cids.push(c.id);
  }
  const procs = [];
  for (let i = 0; i < 3; i++) {
    const { numero, mask } = cnj(1000000 + i * 7 + (prefix === "A" ? 0 : 500), 2026, 8, trNum, 100 + i);
    let { data: p } = await sb.from("processes").select("id").eq("office_id", officeId).eq("numero", numero).maybeSingle();
    if (!p) p = must(await sb.from("processes").insert({ office_id: officeId, numero, numero_mask: mask, tribunal, classe: ["Procedimento Comum Cível", "Execução de Título Extrajudicial", "Cumprimento de Sentença"][i], orgao: `${i + 1}ª Vara Cível`, client_id: cids[i % 2], status: "ativo" }).select("id").single(), "process");
    procs.push({ id: p.id, numero, mask });
  }
  for (let i = 0; i < TEXTOS.length; i++) {
    const [tipo, doc, texto] = TEXTOS[i];
    const pr = procs[i % procs.length];
    const hash = createHash("sha256").update(`${prefix}-${i}`).digest("hex").slice(0, 30);
    const { data: ex } = await sb.from("publications").select("id").eq("office_id", officeId).eq("hash", hash).maybeSingle();
    if (ex) continue;
    must(await sb.from("publications").insert({
      office_id: officeId, oab_id: oabId, process_id: i === 5 ? null : pr.id, hash, tribunal, orgao: `${(i % 3) + 1}ª Vara Cível`,
      tipo_comunicacao: tipo, tipo_documento: doc, classe: "Procedimento Comum Cível",
      numero_processo: i === 5 ? cnj(2000000 + i, 2026, 8, trNum, 200).numero : pr.numero,
      numero_processo_mask: i === 5 ? cnj(2000000 + i, 2026, 8, trNum, 200).mask : pr.mask,
      data_disponibilizacao: diasUteisAtras(i % 3 + 1), texto: `${texto}\n\n(TEXTO FICTÍCIO PARA TESTE)`,
      destinatarios: [{ nome: "MARIA DA SILVA TESTE", polo: "A" }, { nome: "EMPRESA RÉ EXEMPLO S.A.", polo: "P" }],
      advogados: [{ nome: `ADVOGADO TESTE ${prefix}`, numero_oab: "999901", uf_oab: uf }],
      status: "nova", ai_status: "pending", meio: "D", meio_completo: "Diário de Justiça Eletrônico Nacional", ativo: true,
    }), "publication");
  }
  // uma publicação cancelada no DJEN
  const hc = createHash("sha256").update(`${prefix}-cancelada`).digest("hex").slice(0, 30);
  const { data: exc } = await sb.from("publications").select("id").eq("office_id", officeId).eq("hash", hc).maybeSingle();
  if (!exc) must(await sb.from("publications").insert({
    office_id: officeId, oab_id: oabId, process_id: procs[0].id, hash: hc, tribunal, orgao: "1ª Vara Cível",
    tipo_comunicacao: "Intimação", tipo_documento: "Despacho", numero_processo: procs[0].numero, numero_processo_mask: procs[0].mask,
    data_disponibilizacao: diasUteisAtras(2), texto: "Intime-se para manifestação em 10 dias. (TEXTO FICTÍCIO)",
    status: "nova", ai_status: "skipped", ativo: false, djen_status: "C", motivo_cancelamento: "Publicação em duplicidade (teste)",
    data_cancelamento: new Date().toISOString(), meio: "D",
  }), "publication cancelada");
  return procs;
}

const ids = {};
for (const [k, e, n] of USERS) ids[k] = await ensureUser(k, e, n);
await sb.from("profiles").update({ is_platform_admin: true }).eq("id", ids.admin);

const A = await ensureOffice({ name: "Escritório Teste A", city: "São Paulo", plan: "sala", status: "trialing", ownerId: ids.socioA, members: [[ids.socioA, "owner"], [ids.membroA, "member"]], oab: { uf: "SP", number: "999901", holder: "ANA SOCIA TESTE" } });
const B = await ensureOffice({ name: "Escritório Teste B", city: "Curitiba", plan: "mesa", status: "active", ownerId: ids.socioB, members: [[ids.socioB, "owner"]], oab: { uf: "PR", number: "999902", holder: "BEATRIZ SOCIA TESTE" } });
await seedOfficeData(A.officeId, A.oabId, ids.socioA, "A", "TJSP", 26, "SP");
await seedOfficeData(B.officeId, B.oabId, ids.socioB, "B", "TJPR", 16, "PR");

saved.offices = { A: A.officeId, B: B.officeId };
saved.note = "Usuários FICTÍCIOS só para teste local. Não use em produção. Arquivo ignorado pelo Git.";
writeFileSync(OUT, JSON.stringify(saved, null, 2));
console.log("ok:", Object.keys(saved.users).join(", "), "| escritórios A e B | senhas em", OUT);
