"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, X } from "lucide-react";
import { addParteAction, removeParteAction, definirClienteDaParte } from "../../../_actions/processos";
import { POLOS, POLO_CURTO, nomeExibicao, type Polo } from "../dados";
import { OrigemTag } from "../ia-sugestoes";
import { MaskedInput } from "@/components/app/masked-input";

export type ParteFicha = {
  id: string; nome: string; polo: Polo; documento: string | null; client_id: string | null; origem: string;
  /** Cliente já cadastrado com o mesmo nome (sugestão) */
  igual: { id: string; name: string } | null;
};

const ORDEM: Polo[] = ["ativo", "passivo", "terceiro", "outro"];
const TITULO: Record<Polo, string> = { ativo: "Polo ativo", passivo: "Polo passivo", terceiro: "Terceiros", outro: "Outros" };

/** Partes do processo por polo, com origem, "É meu cliente" (item 51) e inclusão/remoção (item 46). */
export function PartesDoProcesso({ processId, partes, temCliente, clienteId }: {
  processId: string; partes: ParteFicha[]; temCliente: boolean; clienteId: string | null;
}) {
  const router = useRouter();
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

  const sugeridas = !temCliente ? partes.filter((p) => p.polo === "ativo" || p.polo === "passivo") : [];

  return (
    <section aria-labelledby="partes-titulo" className="space-y-3">
      <div>
        <h2 id="partes-titulo" className="text-overline text-ink-2">Partes{partes.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {partes.length}</span> : null}</h2>
        <p className="mt-1 font-voice text-[1.0625rem] leading-6">Quem está de cada lado, e qual delas é o seu cliente.</p>
      </div>

      {sugeridas.length > 0 && (
        <div className="rounded-[14px] border border-deadline-soon-line bg-deadline-soon-bg px-4 py-3.5 text-ui font-normal text-ink">
          <p className="text-title-3 text-[1.0625rem] leading-6">Quem é o seu cliente?</p>
          <p className="text-small text-ink-2">Escolha a parte que você representa. Se já for cliente, ligamos ao cadastro; senão, cadastramos com o nome.</p>
          <ul className="mt-2 space-y-1.5">
            {sugeridas.slice(0, 8).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <span className="badge rounded-md border-line bg-sheet text-ink-2">{POLO_CURTO[p.polo]}</span>
                <span className="min-w-0 flex-1">{nomeExibicao(p.nome)}</span>
                {p.igual ? (
                  <button type="button" className="btn-ghost text-sm" disabled={pending}
                    onClick={() => run(() => definirClienteDaParte(p.id, p.igual!.id), `Processo ligado ao cliente ${p.igual!.name}.`)}>
                    Vincular a {p.igual.name}
                  </button>
                ) : (
                  <button type="button" className="btn-ghost inline-flex items-center gap-1.5 text-sm" disabled={pending}
                    onClick={() => run(() => definirClienteDaParte(p.id, null), "Cliente cadastrado e ligado ao processo.")}>
                    <UserPlus size={14} aria-hidden />É meu cliente
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {partes.length ? (
        <div className="card divide-y divide-line">
          {ORDEM.filter((k) => partes.some((p) => p.polo === k)).map((k) => (
            <div key={k} className="px-5 py-4">
              <h3 className="eyebrow">{TITULO[k]}</h3>
              <ul className="mt-2 space-y-1 text-ui font-normal text-ink">
                {partes.filter((p) => p.polo === k).map((p) => (
                  <li key={p.id} className="flex min-h-9 flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1">{nomeExibicao(p.nome)}</span>
                    {p.client_id && p.client_id === clienteId && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700">Seu cliente</span>}
                    <OrigemTag o={p.origem} />
                    {temCliente && !p.client_id && p.igual && p.igual.id !== clienteId && (
                      <span className="text-small text-muted">mesmo nome do cliente {p.igual.name}</span>
                    )}
                    <button type="button" className="btn-link text-small" disabled={pending} aria-label={`Remover ${nomeExibicao(p.nome)}`}
                      onClick={() => { if (window.confirm(`Remover ${nomeExibicao(p.nome)} das partes?`)) run(() => removeParteAction(p.id), "Parte removida."); }}>
                      <X size={14} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line px-5 py-5 text-small text-muted">Nenhuma parte registrada. Use &quot;Consultar o DJEN&quot; ou inclua abaixo.</p>
      )}

      <details className="card px-5 py-3.5">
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
      </details>
      <p role="status" className="text-sm text-brand empty:hidden">{pending ? "Atualizando…" : ok ?? ""}</p>
      {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}
    </section>
  );
}
