import { Download, Lock } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/server";
import { podeVerFinanceiro } from "@/components/app/financeiro/guard";
import { EXPORT_TABLES, EXPORT_SPECS, type ExportTable } from "../export-spec";
import { NEGADO, type EscCtx } from "./types";
import { EXPORT_PEDIDOS_DIA, EXPORT_VALIDADE_DIAS } from "../lib";
import { PedidoExportacao } from "../exportar-client";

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
  // Equipe: só a contagem (pessoas com acesso); o cadastro da equipe fica na parte Equipe e acessos.
  const { count: equipe } = await admin.from("office_members").select("user_id", { count: "exact", head: true }).eq("office_id", office.id);
  // Pedido do arquivo: último pedido válido e quantos já foram feitos hoje (dia de Brasília)
  const inicioDia = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date())}T00:00:00-03:00`).toISOString();
  const [{ data: ultimo }, { count: hoje }] = await Promise.all([
    admin.from("activity_log").select("meta, created_at").eq("office_id", office.id).eq("action", "export.requested").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("activity_log").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("action", "export.requested").gte("created_at", inicioDia),
  ]);
  const meta = (ultimo?.meta ?? {}) as { ate?: string; documentos?: boolean };
  const ate = meta.ate && Date.parse(meta.ate) > Date.now() ? meta.ate : null;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="card p-5">
        <h2 className="text-heading text-ink">Exportar os dados do escritório</h2>
        <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">Os dados são do escritório. Leve quando quiser.</p>
        <p className="mt-2 text-sm text-ink-2">Os dados são seus (LGPD, portabilidade). O pacote traz uma planilha por área, um arquivo JSON com tudo, um LEIA-ME e, para sócios, os documentos guardados.</p>
        <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          {itens.map(({ t, n }) => (
            <li key={t} className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-line bg-sunken/40 px-3 py-2">
              <span className="text-ink">{EXPORT_SPECS[t].label} <span className="font-mono text-[0.75rem] tabular-nums text-muted">· {n.toLocaleString("pt-BR")}</span></span>
              <a className="btn-link text-small" href={`/api/export?format=csv&table=${t}`} aria-label={`Baixar ${EXPORT_SPECS[t].label} em CSV`}>CSV</a>
            </li>
          ))}
          {equipe !== null && (
            <li className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-line bg-sunken/40 px-3 py-2">
              <span className="text-ink">Equipe <span className="font-mono text-[0.75rem] tabular-nums text-muted">· {(equipe ?? 0).toLocaleString("pt-BR")}</span></span>
              <span className="text-small text-muted">só a contagem</span>
            </li>
          )}
          {comAuditoria && (
            <li className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-line bg-sunken/40 px-3 py-2">
              <span>Trilha de auditoria</span>
              <a className="btn-link text-small" href="/api/export?format=csv&table=activity_log" aria-label="Baixar auditoria em CSV">CSV</a>
            </li>
          )}
        </ul>
        {fora.length > 0 && <p className="mt-2 text-small text-muted">Fora do seu pacote, pela sua função: {fora.map((t) => EXPORT_SPECS[t].label).join(", ")}.</p>}
        <div className="mt-5 rounded-lg border border-line p-3 text-sm">
          <p className="font-semibold text-ink">Documentos</p>
          {socio
            ? <p className="mt-1 text-small text-muted">O pacote .zip também leva os arquivos guardados no Advogando: comprovantes de despesas e anexos de chamados do suporte, na pasta documentos/. Pacotes grandes demoram mais; o que não couber fica listado em documentos/LISTA.txt.</p>
            : <p className="mt-1 text-small text-muted">Comprovantes e anexos só entram no pacote gerado por titular ou sócio.</p>}
        </div>
        <PedidoExportacao ate={ate} documentosInicial={meta.documentos ?? true} restam={Math.max(0, EXPORT_PEDIDOS_DIA - (hoje ?? 0))} socio={socio} limiteDia={EXPORT_PEDIDOS_DIA} validadeDias={EXPORT_VALIDADE_DIAS} />
        <p className="mt-4 text-small font-semibold text-ink-2">Ou baixe agora, sem pedido</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <a className="btn-ghost" href="/api/export?format=zip&documentos=1"><Download size={15} aria-hidden /> {socio ? "Gerar o pacote com documentos (.zip)" : "Gerar o pacote (.zip)"}</a>
          {socio && <a className="btn-ghost" href="/api/export?format=zip&documentos=0">Pacote sem documentos</a>}
          <a className="btn-ghost" href="/api/export?format=json">Só o JSON</a>
        </div>
        <p className="mt-2 text-small text-muted">Até 20 downloads por hora. Cada exportação fica registrada na trilha de auditoria. A trilha de auditoria não entra no pacote: baixe a planilha dela à parte.</p>
      </div>
      <div className="h-fit rounded-[14px] border border-warn/40 bg-warn-50 p-5 text-sm shadow-sheet">
        <p className="flex items-center gap-2 font-semibold text-ink"><Lock size={16} strokeWidth={1.5} aria-hidden /> Sigilo profissional</p>
        <p className="mt-2 text-ink-2">O arquivo tem dados de clientes e processos. Guarde em local seguro, não envie por canais abertos e apague cópias que não usar mais.</p>
      </div>
    </div>
  );
}
