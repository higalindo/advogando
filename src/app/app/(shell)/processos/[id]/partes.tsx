"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Pencil, Plus, UserPlus, X } from "lucide-react";
import { addParteAction, removeParteAction, definirClientesDasPartes, salvarPartes } from "../../../_actions/processos";
import { POLOS, POLO_CURTO, PAPEIS, nomeExibicao, papelLabel, papelDoPolo, type Polo } from "../dados";
import { useConfirmacao } from "../modal";
import { OrigemTag } from "../ia-sugestoes";
import { MaskedInput } from "@/components/app/masked-input";
import { docTipo, formatDoc } from "@/lib/doc";

export type ParteFicha = {
  id: string; nome: string; polo: Polo; documento: string | null; client_id: string | null; origem: string;
  /** Papel no processo (autor, réu, exequente...). Sem a coluna: null, e o papel sai do polo. */
  papel?: string | null;
  /** Cliente já cadastrado com o mesmo nome (sugestão) */
  igual: { id: string; name: string } | null;
  /** Advogados da parte, quando a fonte informa (opcional). */
  advogados?: string[] | null;
};

/** Colunas da grade em lg: polo ativo, polo passivo e, juntos, terceiros e outros. Só as que têm partes. */
const COLUNAS: { chave: string; titulo: string; polos: Polo[] }[] = [
  { chave: "ativo", titulo: "Polo ativo", polos: ["ativo"] },
  { chave: "passivo", titulo: "Polo passivo", polos: ["passivo"] },
  { chave: "outros", titulo: "Outros e terceiros", polos: ["terceiro", "outro"] },
];
const ROTULO_DOC: Record<string, string> = { cpf: "CPF", cnpj: "CNPJ" };

/** Partes do processo por polo, com origem, "É meu cliente" (item 51) e inclusão/remoção (item 46). */
export function PartesDoProcesso({ processId, partes, temCliente, clienteId, podeEditar = true, podeLigarCliente = true }: {
  processId: string; partes: ParteFicha[]; temCliente: boolean; clienteId: string | null; podeEditar?: boolean;
  /** "processo.cliente": sem ela, não liga cliente ao processo pela parte. */
  podeLigarCliente?: boolean;
}) {
  const router = useRouter();
  const { perguntar, dialogo } = useConfirmacao();
  const [editando, setEditando] = useState(false);
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  // A mensagem de sucesso sai junto com a lista já atualizada: fica pendente até o refresh terminar.
  const sucessoDepoisDeAtualizar = (texto: string, antes?: () => void) =>
    start(() => { antes?.(); setOk(texto); router.refresh(); });
  const [nome, setNome] = useState("");
  const [polo, setPolo] = useState<Polo>("ativo");
  const [formKey, setFormKey] = useState(0);
  const [docErro, setDocErro] = useState<string | null>(null);
  const [nomeErro, setNomeErro] = useState<string | null>(null);

  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string; field?: string }>, sucesso: string) => {
    setErro(null); setOk(null);
    start(async () => {
      const r = await fn();
      if (r.ok) sucessoDepoisDeAtualizar(sucesso); else setErro(r.error);
    });
  };

  const sugeridas = podeEditar && podeLigarCliente && !temCliente ? partes.filter((p) => p.polo === "ativo" || p.polo === "passivo") : [];
  const colunas = COLUNAS.map((c) => ({ ...c, partes: partes.filter((p) => c.polos.includes(p.polo)) })).filter((c) => c.partes.length > 0);

  return (
    <section aria-labelledby="partes-titulo" className="space-y-3">
      <div>
        <h2 id="partes-titulo" className="text-overline text-ink-2">Partes{partes.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {partes.length}</span> : null}</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">Quem está de cada lado, e qual delas é o seu cliente.</p>
        {podeEditar && !editando && (
          <button type="button" className="btn-ghost mt-2 inline-flex items-center gap-1.5 text-sm" onClick={() => setEditando(true)}><Pencil size={14} aria-hidden />Editar partes</button>
        )}
      </div>
      {editando && <EditorPartes processId={processId} partes={partes} clienteId={clienteId} podeLigarCliente={podeLigarCliente} onFechar={() => setEditando(false)} />}

      {sugeridas.length > 0 && <EscolherClientes processId={processId} sugeridas={sugeridas.slice(0, 12)} onPronto={(texto) => sucessoDepoisDeAtualizar(texto)} />}

      {partes.length ? (
        <div className={`grid gap-4 ${colunas.length >= 3 ? "lg:grid-cols-3" : colunas.length === 2 ? "lg:grid-cols-2" : ""}`}>
          {colunas.map((col) => {
            const tituloId = `partes-polo-${col.chave}`;
            return (
              <div key={col.chave} className="min-w-0" role="group" aria-labelledby={tituloId}>
                <h3 id={tituloId} className="eyebrow">{col.titulo}<span className="font-mono tracking-normal text-muted"> · {col.partes.length}</span></h3>
                <ul className="mt-2 space-y-2">
                  {col.partes.map((p) => {
                    const nome = nomeExibicao(p.nome);
                    const ehCliente = !!p.client_id && p.client_id === clienteId;
                    const advs = (p.advogados ?? []).filter(Boolean);
                    return (
                      <li key={p.id} className={`card px-4 py-3 ${ehCliente ? "border-brand-100" : ""}`}>
                        <div className="flex items-start gap-2">
                          <p className="min-w-0 text-ui font-medium text-ink [overflow-wrap:anywhere]">{nome}</p>
                          {podeEditar && (
                            <button type="button" className="-my-1 shrink-0 rounded-md p-1.5 text-muted hover:bg-sunken hover:text-danger disabled:opacity-50" disabled={pending} aria-label={`Remover ${nome}`} title="Remover das partes"
                              onClick={async () => { if (await perguntar({ titulo: `Remover ${nome} das partes?`, confirmar: "Remover", perigo: true })) run(() => removeParteAction(p.id), "Parte removida."); }}>
                              <X size={14} aria-hidden />
                            </button>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="text-small text-ink-2">{papelLabel(p.papel) ?? papelLabel(papelDoPolo(p.polo))}</span>
                          {ehCliente && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Seu cliente</span>}
                          <OrigemTag o={p.origem} />
                        </div>
                        {(p.documento || advs.length > 0) && (
                          <dl className="mt-2 space-y-0.5 text-small">
                            {p.documento && (
                              <div className="flex gap-1.5"><dt className="text-muted">{ROTULO_DOC[docTipo(p.documento) ?? ""] ?? "Documento"}</dt><dd className="font-mono tabular-nums text-ink-2">{formatDoc(p.documento)}</dd></div>
                            )}
                            {advs.length > 0 && (
                              <div className="flex gap-1.5"><dt className="shrink-0 text-muted">{advs.length === 1 ? "Advogado(a)" : "Advogados"}</dt><dd className="min-w-0 text-ink-2">{advs.join(", ")}</dd></div>
                            )}
                          </dl>
                        )}
                        {temCliente && !p.client_id && p.igual && p.igual.id !== clienteId && (
                          <p className="mt-1.5 text-caption text-muted">Mesmo nome do cliente {p.igual.name}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-5 text-small text-muted">Nenhuma parte registrada.{podeEditar ? <> Use &quot;Consultar o DJEN&quot; ou inclua abaixo.</> : null}</p>
      )}

      {podeEditar && <details className="card px-5 py-3.5">
        <summary className="cursor-pointer text-ui text-ink">Incluir parte</summary>
        <form key={formKey} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end" noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setErro(null); setOk(null); setDocErro(null); setNomeErro(null);
            start(async () => {
              const r = await addParteAction(processId, { nome, polo, documento: String(fd.get("documento") ?? "") || null });
              if (r.ok) { sucessoDepoisDeAtualizar("Parte incluída.", () => { setNome(""); setFormKey((x) => x + 1); }); return; }
              if (r.field === "documento") setDocErro(r.error);
              else if (r.field === "nome") setNomeErro(r.error);
              else setErro(r.error);
            });
          }}>
          <label className="text-sm font-medium text-ink" htmlFor="parte-nome">Nome
            <input id="parte-nome" className="input mt-1" value={nome} maxLength={200} onChange={(e) => setNome(e.target.value)}
              aria-invalid={nomeErro ? true : undefined} aria-describedby={nomeErro ? "parte-nome-erro" : undefined} />
            {nomeErro && <span id="parte-nome-erro" role="alert" className="mt-1 block text-small text-danger">{nomeErro}</span>}
          </label>
          <label className="text-sm font-medium text-ink" htmlFor="parte-polo">Polo
            <select id="parte-polo" className="input mt-1" value={polo} onChange={(e) => setPolo(e.target.value as Polo)}>
              {POLOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-ink" htmlFor="parte-doc">CPF/CNPJ <span className="font-normal text-muted">(opcional)</span>
            <MaskedInput mask="doc" id="parte-doc" name="documento" className="input mt-1" error={docErro} />
          </label>
          <button className="btn-primary" disabled={pending || nome.trim().length < 2}>{pending ? "Incluindo…" : "Incluir"}</button>
        </form>
      </details>}
      <p role="status" className="text-sm text-brand empty:hidden">{pending ? "Atualizando…" : ok ?? ""}</p>
      {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}
      {dialogo}
    </section>
  );
}

type Linha = { chave: string; id: string | null; nome: string; papel: string; cliente: boolean };

/** "Editar partes": todas as partes numa tabela (Nome, Papel, É nosso cliente), salvas de uma vez. */
function EditorPartes({ processId, partes, clienteId, podeLigarCliente, onFechar }: { processId: string; partes: ParteFicha[]; clienteId: string | null; podeLigarCliente: boolean; onFechar: () => void }) {
  // Sem cliente no processo, marcar "É nosso cliente" liga um cliente novo: pede "processo.cliente".
  const travarCliente = !clienteId && !podeLigarCliente;
  const router = useRouter();
  const inicial = (): Linha[] => partes.map((p) => ({ chave: p.id, id: p.id, nome: nomeExibicao(p.nome), papel: p.papel ?? papelDoPolo(p.polo), cliente: !!p.client_id && p.client_id === clienteId }));
  const [linhas, setLinhas] = useState<Linha[]>(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const mudar = (chave: string, patch: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...patch } : l)));
  return (
    <form className="card space-y-3 p-5" data-dirty="1" onSubmit={(e) => {
      e.preventDefault(); setErro(null);
      start(async () => {
        const r = await salvarPartes(processId, linhas.map((l) => ({ id: l.id, nome: l.nome.trim(), papel: l.papel, cliente: l.cliente })));
        if (!r.ok) { setErro(r.error); return; }
        onFechar(); router.refresh();
      });
    }}>
      <div className="relative overflow-x-auto">
        <table className="w-full text-ui">
          <thead><tr className="text-left text-caption text-muted"><th className="pb-2 font-medium">Nome</th><th className="pb-2 font-medium">Papel</th><th className="w-px whitespace-nowrap px-4 pb-2 text-center font-medium">É nosso cliente</th><th className="w-px pb-2"><span className="sr-only">Remover</span></th></tr></thead>
          <tbody>
            {linhas.map((l, i) => (
              <tr key={l.chave}>
                <td className="py-1 pr-2"><input className="input min-w-44" aria-label={`Nome da parte ${i + 1}`} value={l.nome} maxLength={200} onChange={(e) => mudar(l.chave, { nome: e.target.value })} /></td>
                <td className="py-1 pr-2">
                  <select className="input min-w-32" aria-label={`Papel da parte ${i + 1}`} value={l.papel} onChange={(e) => mudar(l.chave, { papel: e.target.value })}>
                    {PAPEIS.map(([k, lab]) => <option key={k} value={k}>{lab}</option>)}
                  </select>
                </td>
                <td className="w-px px-4 py-1 text-center"><input type="checkbox" className="size-4 accent-[var(--color-brand)]" aria-label={`${l.nome || "Parte"} é nosso cliente`} checked={l.cliente} disabled={travarCliente && !l.cliente} title={travarCliente ? "Sua função não permite ligar o cliente ao processo." : undefined} onChange={(e) => mudar(l.chave, { cliente: e.target.checked })} /></td>
                <td className="w-px py-1"><button type="button" className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-danger" aria-label={`Remover ${l.nome || "parte"}`} onClick={() => setLinhas((ls) => ls.filter((x) => x.chave !== l.chave))}><X size={14} aria-hidden /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn-link inline-flex items-center gap-1 text-sm"
        onClick={() => setLinhas((ls) => [...ls, { chave: `n${Date.now()}`, id: null, nome: "", papel: "autor", cliente: false }])}>
        <Plus size={14} aria-hidden />Adicionar parte
      </button>
      {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onFechar}>Cancelar</button>
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar partes"}</button>
      </div>
    </form>
  );
}

/** "Quem é o seu cliente?": marca uma ou mais partes e confirma de uma vez (cada uma vira cliente, ou liga ao cadastro igual). */
function EscolherClientes({ processId, sugeridas, onPronto }: { processId: string; sugeridas: ParteFicha[]; onPronto: (texto: string) => void }) {
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const alternar = (id: string) => setMarcadas((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const confirmar = () => {
    if (!marcadas.size) return;
    setErro(null);
    const escolhas = sugeridas.filter((p) => marcadas.has(p.id)).map((p) => ({ parteId: p.id, clienteId: p.igual?.id ?? null }));
    start(async () => {
      const r = await definirClientesDasPartes(processId, escolhas);
      if (!r.ok) { setErro(r.error); return; }
      const n = r.criados + r.ligados;
      onPronto(n === 1 ? "Cliente ligado ao processo." : `${n} clientes ligados ao processo.`);
    });
  };
  return (
    <div className="rounded-[14px] border border-deadline-soon-line bg-deadline-soon-bg px-4 py-3.5 text-ui font-normal text-ink">
      <p className="text-title-3 text-[1.0625rem] leading-6">Quem é o seu cliente?</p>
      <p className="text-small text-ink-2">Marque as partes que você representa (pode ser mais de uma) e confirme. Quem já é cliente é ligado ao cadastro; os demais são cadastrados com o nome.</p>
      <ul className="mt-2 space-y-1">
        {sugeridas.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer flex-wrap items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-sheet/60">
              <input type="checkbox" className="size-4 shrink-0 accent-[var(--color-brand)]" checked={marcadas.has(p.id)} disabled={pending} onChange={() => alternar(p.id)} />
              <span className="badge rounded-md border-line bg-sheet text-ink-2">{POLO_CURTO[p.polo]}</span>
              <span className="min-w-0 flex-1">{nomeExibicao(p.nome)}</span>
              {p.igual && <span className="text-small text-muted">já é cliente: {p.igual.name}</span>}
            </label>
          </li>
        ))}
      </ul>
      {erro && <p role="alert" className="mt-2 text-small text-danger">{erro}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={pending || !marcadas.size} onClick={confirmar}>
          <UserPlus size={15} aria-hidden />
          {pending ? "Salvando…" : marcadas.size > 1 ? `Confirmar ${marcadas.size} clientes` : "Confirmar cliente"}
        </button>
      </div>
    </div>
  );
}
