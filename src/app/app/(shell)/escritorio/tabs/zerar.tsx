import Link from "@/components/link";
import { createAdminClient } from "@/lib/supabase/server";
import { ResetForm } from "../zerar-client";
import { AREAS, AREA_TABLE, AREA_TABLES_EXTRA, type Area } from "../lib";
import type { EscCtx } from "./types";

export async function ZerarTab({ ctx }: { ctx: EscCtx }) {
  const { office, role, perms } = ctx;
  if (role !== "owner") return <p className="text-sm text-muted">Só o titular do escritório pode apagar dados por área.</p>;
  const admin = createAdminClient();
  const contar = (t: string) => admin.from(t).select("id", { count: "exact", head: true }).eq("office_id", office.id).then((r) => (r.error ? 0 : r.count ?? 0));
  const vals = await Promise.all(AREAS.map(async (a) => {
    const ns = await Promise.all([AREA_TABLE[a], ...(AREA_TABLES_EXTRA[a] ?? [])].map(contar));
    return ns.reduce((s, n) => s + n, 0);
  }));
  const counts = Object.fromEntries(AREAS.map((a, i) => [a, vals[i]])) as Record<Area, number>;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card p-5">
        <h2 className="text-heading text-ink">Começar do zero</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6 !text-danger">Pense duas vezes: não tem volta.</p>
        <p className="mt-2 text-sm text-ink-2">Apaga o que você escolher. Útil depois de testes ou de uma importação errada.</p>
        <div className="mt-4"><ResetForm counts={counts} officeName={office.name} /></div>
      </div>
      <div className="space-y-4 text-sm">
        <div className="card p-5">
          <h3 className="font-display text-[1.0625rem] font-semibold leading-6 text-ink">Continua como está</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
            <li>Equipe e convites</li>
            <li>Funções e acessos de cada pessoa</li>
            <li>OABs monitoradas e plano (a captura segue de onde parou)</li>
            <li>Preferências e colunas do Board</li>
            <li>Modelos de checklist e etiquetas</li>
            <li>Trilha de auditoria (registra esta ação)</li>
          </ul>
        </div>
        <p className="rounded-[14px] border border-danger/30 bg-danger-50 p-4 text-danger shadow-sheet">Irreversível. {perms.has("dados.exportar") ? <>Antes, <Link className="underline" href="/app/escritorio?aba=exportar">baixe uma cópia</Link>.</> : "Antes, peça uma cópia dos dados."}</p>
      </div>
    </div>
  );
}
