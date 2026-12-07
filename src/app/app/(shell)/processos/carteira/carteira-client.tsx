"use client";
import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import Link from "@/components/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Download, RotateCw } from "lucide-react";
import { montarCarteira, continuarCarteira, descartarCarteira, importarCarteira, ignorarItensCarteira } from "../../../_actions/carteira";
import { useConfirmacao } from "../modal";

/**
 * Peças client de "Trazer a carteira pela OAB": botão de montar, progresso com atualização automática,
 * descartar e a lista com marcação (padrão: todos os novos marcados) e importação em partes.
 */

export type ItemTela = {
  id: string; numero: string; numeroMask: string; tribunal: string | null; classe: string | null; assunto: string | null; orgao: string | null;
  partes: string; ultimaPub: string | null; qtdPubs: number; semDatajud: boolean;
  situacao: "pendente" | "cadastrado" | "importado" | "ignorado"; processId: string | null;
};

const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");

export function MontarLista({ oabId, rotulo }: { oabId: string; rotulo: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  return (
    <div className="mt-2">
      <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={pending} aria-label={`Montar lista da OAB ${rotulo}`}
        onClick={() => {
          setErro(null);
          start(async () => {
            const r = await montarCarteira(oabId);
            if (!r.ok) { setErro(r.error); return; }
            router.push(`/app/processos/carteira?lista=${r.jobId}`);
            router.refresh();
          });
        }}>
        <Download size={14} aria-hidden />{pending ? "Começando…" : "Montar lista"}
      </button>
      {erro && <p role="alert" className="mt-1.5 text-small text-danger">{erro}</p>}
    </div>
  );
}

/** Progresso da lista em montagem: atualiza a página a cada 5 s; lista parada oferece "Continuar agora". */
export function ProgressoLista({ jobId, progresso, fase, comunicacoes, parada }: {
  jobId: string; progresso: number; fase: string; comunicacoes: number; parada: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 5000);
    return () => clearInterval(t);
  }, [router]);
  const etapa = fase === "datajud" ? "Completando classe, assunto e órgão pelo DataJud" : "Lendo as publicações do DJEN";
  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-small">
        <span className="text-ink">{etapa}…</span>
        <span className="font-mono tabular-nums text-muted">{progresso}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progresso} aria-label="Progresso da lista">
        <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${progresso}%` }} />
      </div>
      <p className="text-small text-muted" aria-live="polite">
        {comunicacoes} {comunicacoes === 1 ? "publicação lida" : "publicações lidas"}. Você pode sair desta página: avisamos no sino quando a lista ficar pronta.
      </p>
      {parada && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-small text-ink-2">A lista está esperando a próxima rodada (o DJEN limita as consultas por minuto).</p>
          <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={pending}
            onClick={() => { setErro(null); start(async () => { const r = await continuarCarteira(jobId); if (!r.ok) setErro(r.error); else router.refresh(); }); }}>
            <RotateCw size={14} aria-hidden />{pending ? "Continuando…" : "Continuar agora"}
          </button>
        </div>
      )}
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
    </div>
  );
}

export function DescartarLista({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const { perguntar, dialogo } = useConfirmacao();
  return (
    <>
      <button type="button" className="btn-ghost" disabled={pending} onClick={async () => {
        if (!(await perguntar({ titulo: "Descartar esta lista?", texto: "Os processos já importados continuam cadastrados.", confirmar: "Descartar", perigo: true }))) return;
        setErro(null);
        start(async () => { const r = await descartarCarteira(jobId); if (!r.ok) setErro(r.error); else router.refresh(); });
      }}>{pending ? "Descartando…" : "Descartar lista"}</button>
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
      {dialogo}
    </>
  );
}

const LOTE = 100;

/** Lista para revisar: novos marcados por padrão; já cadastrados aparecem, mas não entram de novo. */
export function ListaCarteira({ jobId, itens, total, limite }: { jobId: string; itens: ItemTela[]; total: number; limite: number }) {
  const router = useRouter();
  const importaveis = useMemo(() => itens.filter((i) => i.situacao === "pendente"), [itens]);
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(importaveis.map((i) => i.id)));
  const [busca, setBusca] = useState("");
  const [tribunal, setTribunal] = useState("");
  const [verTodos, setVerTodos] = useState(false);
  const [progresso, setProgresso] = useState<{ feitos: number; total: number } | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // A lista mudou (atualização da página): mantém a marcação só do que ainda dá para importar
  const chave = importaveis.map((i) => i.id).join(",");
  const [vista, setVista] = useState(chave);
  if (vista !== chave) {
    setVista(chave);
    const ids = new Set(importaveis.map((i) => i.id));
    setMarcados((m) => new Set([...m].filter((id) => ids.has(id))));
  }

  const tribunais = useMemo(() => [...new Set(itens.map((i) => i.tribunal).filter((t): t is string => !!t))].sort(), [itens]);
  const q = busca.trim().toLowerCase();
  const qDig = busca.replace(/\D/g, "");
  const filtrados = itens.filter((i) =>
    (!tribunal || i.tribunal === tribunal) &&
    (!q || (qDig.length >= 4 && i.numero.includes(qDig)) || [i.partes, i.classe, i.assunto, i.orgao].some((x) => x?.toLowerCase().includes(q))));
  const POR_TELA = 200;
  const visiveis = verTodos ? filtrados : filtrados.slice(0, POR_TELA);
  const importaveisFiltrados = filtrados.filter((i) => i.situacao === "pendente");
  const nMarcadosFiltro = importaveisFiltrados.filter((i) => marcados.has(i.id)).length;
  const cadastrados = itens.filter((i) => i.situacao === "cadastrado" || i.situacao === "importado").length;
  const ignorados = itens.filter((i) => i.situacao === "ignorado");

  const alternar = (id: string) => setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const todosFiltro = (marcar: boolean) => setMarcados((m) => {
    const n = new Set(m);
    for (const i of importaveisFiltrados) { if (marcar) n.add(i.id); else n.delete(i.id); }
    return n;
  });

  const importar = () => {
    const ids = importaveis.filter((i) => marcados.has(i.id)).map((i) => i.id);
    if (!ids.length) return;
    setErro(null); setResultado(null);
    start(async () => {
      let criados = 0, jaExistiam = 0;
      setProgresso({ feitos: 0, total: ids.length });
      for (let k = 0; k < ids.length; k += LOTE) {
        const r = await importarCarteira({ jobId, itemIds: ids.slice(k, k + LOTE) });
        if (!r.ok) { setErro(`${r.error}${criados ? ` (${criados} já importados antes da falha)` : ""}`); break; }
        criados += r.criados; jaExistiam += r.jaExistiam;
        setProgresso({ feitos: Math.min(ids.length, k + LOTE), total: ids.length });
      }
      setProgresso(null);
      if (criados || jaExistiam) {
        setResultado(`${criados} ${criados === 1 ? "processo importado" : "processos importados"}${jaExistiam ? `; ${jaExistiam} já estava${jaExistiam === 1 ? "" : "m"} cadastrado${jaExistiam === 1 ? "" : "s"}` : ""}.`);
      }
      router.refresh();
    });
  };

  const deixarDeFora = (ids: string[], ignorar: boolean) => {
    if (!ids.length) return;
    setErro(null);
    start(async () => {
      const r = await ignorarItensCarteira({ jobId, itemIds: ids, ignorar });
      if (!r.ok) setErro(r.error);
      else { setMarcados((m) => { const n = new Set(m); ids.forEach((id) => n.delete(id)); return n; }); router.refresh(); }
    });
  };

  if (!itens.length) {
    return <p className="mt-4 rounded-[14px] border border-dashed border-line px-5 py-6 font-voice text-[0.9375rem]">Não achamos processos nas publicações desta OAB no período. Os processos sem publicação recente podem ser cadastrados por número ou por planilha.</p>;
  }

  return (
    <div className="mt-4 space-y-3">
      <p className="text-small text-ink-2">
        {total} {total === 1 ? "processo encontrado" : "processos encontrados"}
        {cadastrados ? <> · {cadastrados} já {cadastrados === 1 ? "está" : "estão"} no sistema</> : null}
        {importaveis.length ? <> · <span className="font-semibold text-ink">{importaveis.length} para importar</span></> : null}
        {total > limite ? <> · mostrando os {limite} com publicação mais recente</> : null}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1 text-small text-ink-2">
          <span className="label">Buscar na lista</span>
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Número, parte, classe ou vara" />
        </label>
        {tribunais.length > 1 && (
          <label className="text-small text-ink-2">
            <span className="label">Tribunal</span>
            <select className="input" value={tribunal} onChange={(e) => setTribunal(e.target.value)}>
              <option value="">Todos</option>
              {tribunais.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        )}
      </div>

      {importaveisFiltrados.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-small">
          <button type="button" className="btn-link" onClick={() => todosFiltro(true)}>Marcar {busca || tribunal ? "os filtrados" : "todos"}</button>
          <span aria-hidden className="text-muted">·</span>
          <button type="button" className="btn-link" onClick={() => todosFiltro(false)}>Desmarcar {busca || tribunal ? "os filtrados" : "todos"}</button>
          <span className="text-muted">({nMarcadosFiltro} de {importaveisFiltrados.length} marcados)</span>
        </div>
      )}

      <ul className="divide-y divide-line rounded-[14px] border border-line" aria-label="Processos encontrados">
        {visiveis.map((i) => {
          const podeMarcar = i.situacao === "pendente";
          const idCampo = `cart-${i.id}`;
          return (
            <li key={i.id} className={`flex gap-3 px-3 py-3 ${podeMarcar ? "" : "bg-sunken/50"}`}>
              <div className="pt-0.5">
                <input id={idCampo} type="checkbox" className="size-4 cursor-pointer accent-[var(--color-brand)] disabled:cursor-not-allowed"
                  checked={podeMarcar && marcados.has(i.id)} disabled={!podeMarcar || pending} onChange={() => alternar(i.id)}
                  aria-describedby={`${idCampo}-d`} />
              </div>
              <div className="min-w-0 flex-1">
                <label htmlFor={idCampo} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-mono text-ui text-ink break-all">{i.numeroMask}</span>
                  {i.tribunal && <span className="badge rounded-md border-line bg-sunken text-ink-2">{i.tribunal}</span>}
                  {i.situacao === "cadastrado" && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Já cadastrado</span>}
                  {i.situacao === "importado" && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Importado</span>}
                  {i.situacao === "ignorado" && <span className="badge rounded-md border-line bg-sunken text-muted">Deixado de fora</span>}
                </label>
                <div id={`${idCampo}-d`} className="mt-0.5 space-y-0.5 text-small text-ink-2">
                  {i.partes && <p className="break-words">{i.partes}</p>}
                  <p className="text-muted">
                    {[corrigirCaixaAlta(i.classe), corrigirCaixaAlta(i.assunto), corrigirCaixaAlta(i.orgao)].filter(Boolean).join(" · ") || "Sem classe informada"}
                  </p>
                  <p className="text-caption text-muted">
                    Última publicação em {dmy(i.ultimaPub)} · {i.qtdPubs} {i.qtdPubs === 1 ? "publicação" : "publicações"} no período
                    {i.semDatajud ? " · sem dados no DataJud" : ""}
                  </p>
                </div>
                {(i.situacao === "cadastrado" || i.situacao === "importado") && i.processId && (
                  <Link href={`/app/processos/${i.processId}`} className="btn-link mt-1 inline-block text-small">Abrir processo</Link>
                )}
                {i.situacao === "pendente" && (
                  <button type="button" className="btn-link mt-1 text-small" disabled={pending} onClick={() => deixarDeFora([i.id], true)}>Deixar de fora</button>
                )}
                {i.situacao === "ignorado" && (
                  <button type="button" className="btn-link mt-1 text-small" disabled={pending} onClick={() => deixarDeFora([i.id], false)}>Voltar para a lista</button>
                )}
              </div>
            </li>
          );
        })}
        {!visiveis.length && <li className="px-3 py-4 text-small text-muted">Nada com esses filtros.</li>}
      </ul>
      {!verTodos && filtrados.length > POR_TELA && (
        <button type="button" className="btn-ghost" onClick={() => setVerTodos(true)}>Mostrar todos ({filtrados.length})</button>
      )}
      {ignorados.length > 0 && <p className="text-caption text-muted">{ignorados.length} deixado{ignorados.length === 1 ? "" : "s"} de fora (não entra{ignorados.length === 1 ? "" : "m"} na importação).</p>}

      <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-3 border-t border-line bg-sheet px-5 py-3">
        <button type="button" className="btn-primary" disabled={pending || !importaveis.some((i) => marcados.has(i.id))} onClick={importar}>
          {pending && progresso ? "Importando…" : `Importar ${importaveis.filter((i) => marcados.has(i.id)).length} processo${importaveis.filter((i) => marcados.has(i.id)).length === 1 ? "" : "s"}`}
        </button>
        {progresso && (
          <span role="status" className="text-small text-ink-2 tabular-nums">{progresso.feitos} de {progresso.total}</span>
        )}
        {resultado && !pending && (
          <span role="status" className="text-small text-ink">{resultado} <Link href="/app/processos" className="btn-link">Ver processos</Link></span>
        )}
        {erro && <p role="alert" className="w-full text-small text-danger">{erro}</p>}
        <p className="w-full text-caption text-muted">Os processos entram com tribunal, classe, vara e partes das publicações. As publicações já capturadas com o mesmo número são ligadas a eles.</p>
      </div>
    </div>
  );
}
