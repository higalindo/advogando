"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Search } from "lucide-react";
import { mergeClientsV2, searchClientsForMergeV2, type ClienteParaJuntar } from "../../../_actions/clientes";
import { iniciais } from "../regras";

/**
 * Conteúdo da janela "Juntar com outro cliente": busca o cadastro duplicado, mostra o que acontece e confirma.
 * O cadastro escolhido é absorvido por este (processos, lançamentos, agenda, anotações e documentos vêm junto).
 */
export function JuntarClientes({ id, nome, onCancel, onDone }: { id: string; nome: string; onCancel: () => void; onDone: (msg: string) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [lista, setLista] = useState<ClienteParaJuntar[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [escolhido, setEscolhido] = useState<ClienteParaJuntar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const seq = useRef(0);
  const uid = useId();

  useEffect(() => {
    const my = ++seq.current;
    setCarregando(true);
    const t = setTimeout(async () => {
      const r = await searchClientsForMergeV2(q, id).catch(() => [] as ClienteParaJuntar[]);
      if (my !== seq.current) return;
      setLista(r);
      setCarregando(false);
    }, 250);
    return () => clearTimeout(t);
  }, [q, id]);

  return (
    <div className="space-y-4" data-dirty={escolhido ? "1" : undefined}>
      <label className="block text-sm font-medium text-ink" htmlFor={`${uid}-q`}>Buscar o outro cadastro
        <span className="relative mt-1 block">
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input id={`${uid}-q`} type="search" value={q} onChange={(e) => { setQ(e.target.value); setEscolhido(null); }}
            className="input w-full pl-9" placeholder="Nome, CPF/CNPJ, telefone ou e-mail" autoComplete="off" aria-controls={`${uid}-lista`} data-dirty-ignore />
        </span>
      </label>
      <div id={`${uid}-lista`} role="radiogroup" aria-label="Cadastros encontrados" aria-busy={carregando || undefined}
        className="max-h-64 overflow-y-auto rounded-[14px] border border-line">
        {carregando && !lista.length ? <p className="px-4 py-3 text-small text-muted">Buscando…</p>
          : !lista.length ? <p className="px-4 py-3 text-small text-muted">Nenhum outro cadastro encontrado.</p>
          : (
            <ul className="divide-y divide-line">
              {lista.map((c) => (
                <li key={c.id}>
                  <label className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-sunken ${escolhido?.id === c.id ? "bg-brand-50" : ""}`}>
                    <input type="radio" name="juntar_com" value={c.id} checked={escolhido?.id === c.id} onChange={() => setEscolhido(c)} className="size-4" data-dirty-ignore />
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 text-caption font-semibold text-brand-700">{iniciais(c.name)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-ui text-ink">{c.name}</span>
                      {c.sub && <span className="block truncate font-mono text-[0.75rem] tabular-nums text-muted">{c.sub}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
      </div>
      {escolhido && (
        <div className="rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink" aria-live="polite">
          <strong className="font-semibold">{escolhido.name}</strong> deixa de existir como cadastro separado. Processos, lançamentos, compromissos,
          tarefas, anotações e documentos passam para <strong className="font-semibold">{nome}</strong>, e os campos vazios daqui são completados com os dados dele.
          Não dá para desfazer.
        </div>
      )}
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn-ghost" onClick={onCancel} disabled={pending}>Cancelar</button>
        {escolhido && (
          <button type="button" className="btn-primary" disabled={pending}
            onClick={() => {
              setErro(null);
              start(async () => {
                const r = await mergeClientsV2(id, escolhido.id).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
                if (!r.ok) { setErro(r.error); return; }
                router.refresh();
                onDone(`${r.nome} foi juntado a este cadastro.`);
              });
            }}>
            {pending ? "Juntando…" : "Juntar cadastros"}
          </button>
        )}
      </div>
    </div>
  );
}
