import { Download, Lock } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { EXPORT_TABLES, EXPORT_SPECS, type ExportTable } from "../export-spec";
import { NEGADO, type EscCtx } from "./types";

/** Exportar (item 127): contagens por área, pacote .zip, JSON e planilhas avulsas, com aviso de sigilo. */
export async function ExportarTab({ ctx }: { ctx: EscCtx }) {
  const { office, perms, role } = ctx;
  const socio = role === "owner" || role === "admin";
  if (!perms.has("dados.exportar")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const admin = createAdminClient();
  // mesma regra da rota /api/export: financeiro exige fin.ver E acesso liberado (can_finance)
  const verFin = await podeVerFinanceiro(ctx);
  const visiveis = EXPORT_TABLES.filter((t) => { const p = EXPORT_SPECS[t].perm; return !p || (p === "fin.ver" ? verFin : perms.has(p)); });
  const fora = EXPORT_TABLES.filter((t) => !visiveis.includes(t));
  // null = tabela ainda não existe no banco (migração pendente): não aparece na lista
  const counts = await Promise.all(visiveis.map((t) =>
    admin.from(t).select("id", { count: "exact", head: true }).eq("office_id", office.id).then((r) => (r.error ? null : r.count ?? 0))));
  const itens: { t: ExportTable; n: number }[] = [];
  visiveis.forEach((t, i) => { const n = counts[i]; if (n !== null) itens.push({ t, n }); });
  const comAuditoria = perms.has("auditoria.ver");
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card p-5">
        <h2 className="text-heading text-ink">Exportar os dados do escritório</h2>
        <p className="mt-1 text-sm text-ink-2">Os dados são seus (LGPD, portabilidade). O pacote traz uma planilha por área, um arquivo JSON com tudo, um LEIA-ME e, para sócios, os documentos guardados.</p>
        <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          {itens.map(({ t, n }) => (
            <li key={t} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
              <span>{EXPORT_SPECS[t].label} <span className="text-muted">· {n.toLocaleString("pt-BR")}</span></span>
              <a className="btn-link text-small" href={`/api/export?format=csv&table=${t}`} aria-label={`Baixar ${EXPORT_SPECS[t].label} em CSV`}>CSV</a>
            </li>
          ))}
          {comAuditoria && (
            <li className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
              <span>Trilha de auditoria</span>
              <a className="btn-link text-small" href="/api/export?format=csv&table=activity_log" aria-label="Baixar auditoria em CSV">CSV</a>
            </li>
          )}
        </ul>
        {fora.length > 0 && <p className="mt-2 text-small text-muted">Fora do seu pacote, pela sua função: {fora.map((t) => EXPORT_SPECS[t].label).join(", ")}.</p>}
        <div className="mt-5 rounded-xl border border-line p-3 text-sm">
          <p className="font-semibold">Documentos</p>
          {socio
            ? <p className="mt-1 text-small text-muted">O pacote .zip também leva os arquivos guardados no Advogando: comprovantes de despesas e anexos de chamados do suporte, na pasta documentos/. Pacotes grandes demoram mais; o que não couber fica listado em documentos/LISTA.txt.</p>
            : <p className="mt-1 text-small text-muted">Comprovantes e anexos só entram no pacote gerado por titular ou sócio.</p>}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <a className="btn-primary" href="/api/export?format=zip&documentos=1"><Download size={15} aria-hidden /> {socio ? "Gerar o pacote com documentos (.zip)" : "Gerar o pacote (.zip)"}</a>
          {socio && <a className="btn-ghost" href="/api/export?format=zip&documentos=0">Pacote sem documentos</a>}
          <a className="btn-ghost" href="/api/export?format=json">Só o JSON</a>
        </div>
        <p className="mt-2 text-small text-muted">Até 20 downloads por hora. Cada exportação fica registrada na trilha de auditoria.</p>
      </div>
      <div className="card h-fit border-warn/40 bg-warn-50 p-5 text-sm">
        <p className="flex items-center gap-2 font-semibold text-ink"><Lock size={15} aria-hidden /> Sigilo profissional</p>
        <p className="mt-2 text-ink-2">O arquivo tem dados de clientes e processos. Guarde em local seguro, não envie por canais abertos e apague cópias que não usar mais.</p>
      </div>
    </div>
  );
}
