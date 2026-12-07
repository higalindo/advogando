"use client";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check, Copy, ExternalLink, FileDown, Info, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { updateProcess, excluirProcesso } from "../../../_actions/processos";
import { maskValorInput, valorInput, formatValorBR } from "../dados";
import { Modal, useConfirmacao } from "../modal";
import { ProcessEditor, type DadosFicha } from "./editor";

/** Fecha um popover ao clicar fora ou apertar Esc. */
function useFora(aberto: boolean, fechar: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const clique = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fechar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    document.addEventListener("mousedown", clique);
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("mousedown", clique); document.removeEventListener("keydown", tecla); };
  }, [aberto, fechar]);
  return ref;
}

const POP = "absolute right-0 z-30 mt-2 w-[min(92vw,320px)] max-sm:fixed max-sm:inset-x-4 max-sm:w-auto rounded-[14px] border border-line bg-sheet p-4 text-left shadow-overlay";

/** Copia o número do processo. */
export function CopiarNumero({ numero }: { numero: string }) {
  const [ok, setOk] = useState(false);
  useEffect(() => { if (!ok) return; const t = setTimeout(() => setOk(false), 2000); return () => clearTimeout(t); }, [ok]);
  return (
    <button type="button" className="btn-ghost inline-flex items-center gap-1 px-2 py-1 text-xs max-sm:min-h-10 max-sm:px-3" aria-label={`Copiar o número ${numero}`}
      onClick={() => { void navigator.clipboard?.writeText(numero).then(() => setOk(true), () => {}); }}>
      {ok ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{ok ? "Copiado" : "Copiar"}
      <span role="status" className="sr-only">{ok ? "Número copiado" : ""}</span>
    </button>
  );
}

/** "Buscar no site do tribunal": abre a consulta pública em nova aba e já copia o número para colar lá. */
export function BuscarNoTribunal({ url, tribunal, numero }: { url: string; tribunal: string; numero: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="btn-link inline-flex items-center gap-1 text-xs max-sm:min-h-10"
      title="Abre a consulta do tribunal em outra aba; o número já vai copiado para você colar"
      onClick={() => { void navigator.clipboard?.writeText(numero).catch(() => {}); }}>
      Buscar no site do {tribunal}<ExternalLink size={12} aria-hidden />
    </a>
  );
}

/** "Informar valor" da causa em popover. Em branco tira o valor. */
export function InformarValor({ id, cents, podeEditar }: { id: string; cents: number | null; podeEditar: boolean }) {
  const router = useRouter();
  const uid = useId();
  const [aberto, setAberto] = useState(false);
  const [v, setV] = useState(valorInput(cents));
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useFora(aberto, () => setAberto(false));
  const rotulo = cents != null ? formatValorBR(cents) : null;
  if (!podeEditar) return rotulo
    ? <span>Valor da causa <span className="mono text-ink">{rotulo}</span></span>
    : <span className="text-muted">Valor da causa: não informado</span>;
  return (
    <div ref={ref} className="relative inline-block">
      <button type="button" className="inline-flex items-center gap-1 rounded-md px-1 text-ink-2 hover:bg-sunken hover:text-ink" aria-expanded={aberto}
        onClick={() => { setV(valorInput(cents)); setErro(null); setAberto((a) => !a); }}>
        {rotulo ? <>Valor da causa <span className="mono text-ink">{rotulo}</span></> : <>Valor da causa</>}
        <Pencil size={12} aria-hidden /><span className="text-small">{rotulo ? "" : "Informar valor"}</span>
      </button>
      {aberto && (
        <form className={`${POP} left-0 right-auto`} onSubmit={(e) => {
          e.preventDefault(); setErro(null);
          start(async () => {
            const r = await updateProcess(id, { valor_causa: v.trim() ? v : null });
            if (!r.ok) { setErro(r.error); return; }
            setAberto(false); router.refresh();
          });
        }}>
          <label className="text-sm font-medium text-ink" htmlFor={`${uid}-v`}>Valor da causa
            <span className="relative mt-1 block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden>R$</span>
              <input id={`${uid}-v`} autoFocus className="input pl-9 font-mono tabular-nums" inputMode="numeric" maxLength={22} placeholder="0,00"
                value={v} onChange={(e) => setV(maskValorInput(e.target.value))} />
            </span>
          </label>
          <p className="hint">Deixe em branco para tirar o valor.</p>
          {erro && <p role="alert" className="mt-1 text-small text-danger">{erro}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setAberto(false)}>Cancelar</button>
            <button className="btn-primary px-3 py-1.5 text-sm" disabled={pending}>{pending ? "Salvando…" : "Salvar valor"}</button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Botão "Detalhes" com classe, calendário de contagem e quem cadastrou. */
export function Detalhes({ children }: { children: ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const ref = useFora(aberto, () => setAberto(false));
  return (
    <div ref={ref} className="relative">
      <button type="button" className="btn-ghost inline-flex items-center gap-1.5" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
        <Info size={14} aria-hidden />Detalhes
      </button>
      {aberto && <div role="dialog" aria-label="Dados do processo" className={POP}>{children}</div>}
    </div>
  );
}

/** Menu ⋯: Editar dados (modal), Exportar PDF e Excluir processo. */
export function MenuProcesso({ id, numero, dados, origem, clients, membros, userId, podeEditar, podeExcluir, verClientes }: {
  id: string; numero: string; dados: DadosFicha; origem: Record<string, string>; clients: { id: string; name: string }[];
  membros: { id: string; nome: string }[]; userId: string; podeEditar: boolean; podeExcluir: boolean; verClientes: boolean;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [editar, setEditar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { perguntar, dialogo } = useConfirmacao();
  const ref = useFora(aberto, () => setAberto(false));
  const item = "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-ui hover:bg-sunken disabled:opacity-50";

  const exportar = () => {
    setAberto(false);
    const w = window.open(`/app/processos/${id}/pdf`, "_blank");
    if (w) w.addEventListener("load", () => { try { w.focus(); w.print(); } catch { /* a pessoa imprime pelo navegador */ } });
  };
  const excluir = async () => {
    setAberto(false);
    const ok = await perguntar({
      titulo: "Excluir este processo?", confirmar: "Excluir processo", perigo: true,
      texto: <>O processo <span className="mono">{numero}</span> sai da lista com partes, anotações e documentos. Publicações, prazos, agenda, tarefas e lançamentos ficam, sem o vínculo. Não dá para desfazer.</>,
    });
    if (!ok) return;
    setErro(null);
    start(async () => {
      const r = await excluirProcesso(id);
      if (!r.ok) { setErro(r.error); return; }
      router.push("/app/processos");
      router.refresh();
    });
  };

  return (
    <div ref={ref} className="relative">
      <button type="button" className="btn-ghost px-2.5 max-sm:min-h-10 max-sm:min-w-10" aria-label="Mais ações do processo" aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {aberto && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-56 max-sm:fixed max-sm:inset-x-4 max-sm:w-auto rounded-[14px] border border-line bg-sheet p-1.5 shadow-overlay">
          <button role="menuitem" type="button" className={item} disabled={!podeEditar} onClick={() => { setAberto(false); setEditar(true); }}><Pencil size={14} aria-hidden />Editar dados</button>
          <button role="menuitem" type="button" className={item} onClick={exportar}><FileDown size={14} aria-hidden />Exportar PDF</button>
          {podeExcluir && <button role="menuitem" type="button" className={`${item} text-danger`} disabled={pending} onClick={() => void excluir()}><Trash2 size={14} aria-hidden />Excluir processo</button>}
        </div>
      )}
      {erro && <p role="alert" className="absolute right-0 mt-1 w-64 text-right text-small text-danger">{erro}</p>}
      <Modal aberto={editar} titulo="Editar dados do processo" largo onFechar={() => setEditar(false)}>
        <ProcessEditor id={id} dados={dados} origem={origem} clients={clients} membros={membros} userId={userId} semCliente={!verClientes} onSalvo={() => setEditar(false)} />
      </Modal>
      {dialogo}
    </div>
  );
}
