import { numeroOab } from "@/lib/oab-formato";
import { lerRegra, type RegraCaixa } from "@/lib/regras-caixa";
import { CATEGORIA_ORDEM, CATEGORIAS } from "@/app/app/(shell)/publicacoes/_lib/categorias";
import { RegrasCaixa, type Opcao } from "../regras-caixa-client";
import { NEGADO, type EscCtx } from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Escritório › Regras da caixa (feature 2.2): regras que dão responsável, etiqueta e urgência às publicações
 * que chegam. Só quem tem "caixa.regras" vê (a aba some sem ela; as ações conferem de novo).
 */
export async function RegrasCaixaTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, perms } = ctx;
  if (!perms.has("caixa.regras")) return <p role="status" className="card p-5 text-body text-ink-2">{NEGADO}</p>;
  const verClientes = perms.has("cliente.ver");

  const [regrasRes, membrosRes, oabsRes, clientesRes, processosRes, tribRes] = await Promise.all([
    supabase.from("inbox_rules").select("id, name, position, active, conditions, actions")
      .eq("office_id", office.id).order("position", { ascending: true }).order("created_at", { ascending: true }),
    supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id).order("created_at").limit(200),
    supabase.from("oabs").select("id, uf, number, holder_name").eq("office_id", office.id).order("created_at"),
    verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(1000)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    supabase.from("processes").select("id, numero_mask, numero").eq("office_id", office.id).order("created_at", { ascending: false }).limit(1000),
    supabase.from("publications").select("tribunal").eq("office_id", office.id).not("tribunal", "is", null)
      .order("data_disponibilizacao", { ascending: false }).limit(2000),
  ]);

  // Sem a migração 20261215000200_1 a tabela não existe: avisa em vez de quebrar a página.
  const indisponivel = !!regrasRes.error;
  if (regrasRes.error) console.error("regras-caixa.tab", regrasRes.error.code, regrasRes.error.message?.slice(0, 120));
  const regras = ((regrasRes.data ?? []) as unknown[]).map(lerRegra).filter((r): r is RegraCaixa => !!r);

  const pessoas: Opcao[] = ((membrosRes.data ?? []) as unknown as { user_id: string; profiles: { full_name: string | null; email: string | null } | null }[])
    .map((m) => ({ id: String(m.user_id).toLowerCase(), label: m.profiles?.full_name?.trim() || m.profiles?.email || "Pessoa da equipe" }));
  const oabs: Opcao[] = ((oabsRes.data ?? []) as { id: string; uf: string; number: string; holder_name: string | null }[])
    .map((o) => ({ id: String(o.id).toLowerCase(), label: `${o.uf} ${numeroOab(o.number)}${o.holder_name ? ` · ${o.holder_name}` : ""}` }));
  const clientes: Opcao[] = ((clientesRes.data ?? []) as { id: string; name: string }[]).map((c) => ({ id: String(c.id).toLowerCase(), label: c.name }));
  const processos: Opcao[] = ((processosRes.data ?? []) as { id: string; numero_mask: string | null; numero: string }[])
    .map((p) => ({ id: String(p.id).toLowerCase(), label: p.numero_mask || p.numero }));

  // Clientes e processos citados nas regras que ficaram fora das listas (mais de 1000): busca pelo id
  const faltam = (tipo: "clientes" | "processos", lista: Opcao[]) => {
    const tem = new Set(lista.map((o) => o.id));
    return [...new Set(regras.flatMap((r) => r.condicoes[tipo]))].filter((id) => UUID_RE.test(id) && !tem.has(id)).slice(0, 200);
  };
  const [cliExtra, procExtra] = await Promise.all([
    verClientes && faltam("clientes", clientes).length
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).in("id", faltam("clientes", clientes))
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    faltam("processos", processos).length
      ? supabase.from("processes").select("id, numero_mask, numero").eq("office_id", office.id).in("id", faltam("processos", processos))
      : Promise.resolve({ data: [] as { id: string; numero_mask: string | null; numero: string }[] }),
  ]);
  for (const c of (cliExtra.data ?? []) as { id: string; name: string }[]) clientes.push({ id: String(c.id).toLowerCase(), label: c.name });
  for (const p of (procExtra.data ?? []) as { id: string; numero_mask: string | null; numero: string }[]) processos.push({ id: String(p.id).toLowerCase(), label: p.numero_mask || p.numero });

  const tribunais = [...new Set(((tribRes.data ?? []) as { tribunal: string | null }[]).map((t) => (t.tribunal ?? "").trim().toUpperCase()).filter(Boolean))].sort();
  const categorias: Opcao[] = CATEGORIA_ORDEM.map((k) => ({ id: k, label: CATEGORIAS[k].label }));

  return (
    <RegrasCaixa
      regras={regras}
      pessoas={pessoas}
      oabs={oabs}
      clientes={clientes}
      processos={processos}
      tribunais={tribunais}
      categorias={categorias}
      verClientes={verClientes}
      podeTestar={perms.has("pub.ver")}
      indisponivel={indisponivel}
    />
  );
}
