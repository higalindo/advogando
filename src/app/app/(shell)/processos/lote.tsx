"use client";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { extractCNJs, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";
import { previewLote, cadastrarLote, buscarPublicacoesProcesso, type LinhaLote } from "../../_actions/processos";
import { AREAS, nomeNorm } from "./dados";

const MAX = 200;

/** cliente: nome digitado (resolvido pela lista de clientes); area: slug. Vazios = valem os do lote. */
type Item = { numero: string; existeId: string | null; marcado: boolean; cliente: string; area: string };
type Progresso = { feitos: number; total: number; achadas: number; parado: string | null; fim: boolean };

/**
 * Cadastro em lote (item 47): cola um texto qualquer, extrai os números CNJ válidos,
 * mostra a prévia (novos e já cadastrados), cadastra e busca 30 dias de publicações de cada um, com progresso.
 */
export function LoteProcessos({ clients, membros, userId }: {
  clients: { id: string; name: string }[];
  membros: { id: string; nome: string }[];
  userId: string;
}) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [itens, setItens] = useState<Item[] | null>(null);
  const [invalidos, setInvalidos] = useState(0);
  const [excedentes, setExcedentes] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [resp, setResp] = useState(userId);
  const [cliente, setCliente] = useState("");
  const [area, setArea] = useState("");
  const [buscar, setBuscar] = useState(true);
  const [porLinha, setPorLinha] = useState(false);
  const [resultado, setResultado] = useState<{ criados: number; jaExistiam: number } | null>(null);
  const [prog, setProg] = useState<Progresso | null>(null);
  const [conferindo, startConferir] = useTransition();
  const [cadastrando, startCadastro] = useTransition();
  const parar = useRef(false);

  const marcados = (itens ?? []).filter((i) => i.marcado && !i.existeId);
  // Contagem ao vivo enquanto a pessoa cola ou digita (antes de conferir no servidor)
  const aoVivo = useMemo(() => (texto.trim() ? extractCNJs(texto) : { validos: [] as string[], invalidos: 0 }), [texto]);
  const achados = Math.min(aoVivo.validos.length, MAX);
  const ocupado = conferindo || cadastrando || (!!prog && !prog.fim);
  /*
   * "Sair sem salvar" (NewPanel/isFormDirty): campos controlados não diferem do defaultValue,
   * então o formulário marca data-dirty="1" enquanto houver texto colado ou processos novos marcados.
   */
  const sujo = !!texto.trim() || marcados.length > 0;

  /**
   * Descartar pelo NewPanel (form.reset()): limpa o estado. Com conferência, cadastro ou busca em andamento,
   * cancela o reset nativo (senão selects e checkboxes voltariam ao inicial só no DOM, fora do estado) e mantém tudo.
   */
  function descartar(e: FormEvent<HTMLFormElement>) {
    if (ocupado) { e.preventDefault(); return; }
    setTexto(""); setItens(null); setInvalidos(0); setExcedentes(0); setErro(null); setResultado(null); setProg(null);
    setCliente(""); setArea(""); setPorLinha(false); setBuscar(true); setResp(userId);
  }

  function conferir() {
    setErro(null); setResultado(null); setProg(null);
    const { validos, invalidos: inv } = extractCNJs(texto);
    setInvalidos(inv);
    if (!validos.length) { setItens(null); setErro(inv ? `Achamos ${inv} número${inv === 1 ? "" : "s"} com dígito verificador errado e nenhum válido.` : "Nenhum número CNJ no texto."); return; }
    const lista = validos.slice(0, MAX);
    setExcedentes(Math.max(0, validos.length - MAX));
    startConferir(async () => {
      const r = await previewLote(lista);
      if (!r.ok) { setErro(r.error); return; }
      setItens(lista.map((n) => ({ numero: n, existeId: r.existentes[n] ?? null, marcado: !r.existentes[n], cliente: "", area: "" })));
    });
  }

  async function buscarTodos(criados: { id: string; numero: string }[]) {
    parar.current = false;
    let achadas = 0;
    setProg({ feitos: 0, total: criados.length, achadas: 0, parado: null, fim: false });
    for (let i = 0; i < criados.length; i++) {
      if (parar.current) { setProg({ feitos: i, total: criados.length, achadas, parado: "Busca interrompida. As publicações dos demais chegam pela captura.", fim: true }); return; }
      const r = await buscarPublicacoesProcesso(criados[i].id);
      if (!r.ok) {
        setProg({ feitos: i, total: criados.length, achadas, parado: `${r.error} As publicações dos demais chegam pela captura.`, fim: true });
        router.refresh();
        return;
      }
      achadas += r.inseridas;
      setProg({ feitos: i + 1, total: criados.length, achadas, parado: null, fim: i + 1 === criados.length });
    }
    router.refresh();
  }

  const clientePorNome = new Map(clients.map((c) => [nomeNorm(c.name), c.id] as [string, string]));
  const setItem = (numero: string, patch: Partial<Item>) =>
    setItens((a) => (a ?? []).map((x) => (x.numero === numero ? { ...x, ...patch } : x)));

  function cadastrar() {
    if (!marcados.length) return;
    setErro(null);
    // Cliente e área por linha (quando ligado): nome do cliente precisa existir no cadastro
    const linhas: Record<string, LinhaLote> = {};
    if (porLinha) {
      for (const i of marcados) {
        const l: LinhaLote = {};
        if (i.cliente.trim()) {
          const id = clientePorNome.get(nomeNorm(i.cliente));
          if (!id) { setErro(`Cliente "${i.cliente.trim()}" (processo ${maskCNJ(i.numero)}) não está cadastrado. Escolha um nome da lista ou deixe em branco.`); return; }
          l.clientId = id;
        }
        if (i.area) l.area = i.area;
        if (l.clientId || l.area) linhas[i.numero] = l;
      }
    }
    startCadastro(async () => {
      const r = await cadastrarLote({
        numeros: marcados.map((i) => i.numero), responsibleId: resp || null, clientId: cliente || null, area: area || null,
        ...(Object.keys(linhas).length ? { porLinha: linhas } : {}),
      });
      if (!r.ok) { setErro(r.error); return; }
      setResultado({ criados: r.criados.length, jaExistiam: r.jaExistiam });
      setTexto(""); // cadastro feito: limpa o texto colado (a prévia continua com os links "Já cadastrado")
      const criadosSet = new Map(r.criados.map((c) => [c.numero, c.id] as [string, string]));
      setItens((a) => (a ?? []).map((i) => (criadosSet.has(i.numero) ? { ...i, existeId: criadosSet.get(i.numero)!, marcado: false } : i)));
      if (buscar && r.criados.length) void buscarTodos(r.criados);
      else router.refresh();
    });
  }

  return (
    <form className="grid gap-4" noValidate aria-label="Cadastrar vários processos" data-dirty={sujo ? "1" : undefined}
      onSubmit={(e) => e.preventDefault()} onReset={descartar}>
      <label className="text-sm font-medium text-ink" htmlFor="lote-texto">Cole a lista de processos
        <textarea id="lote-texto" className="input mono mt-1" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)}
          placeholder={"Pode colar de planilha, e-mail ou PDF. Ex.:\n0001234-56.2024.8.26.0100\n5004321-11.2023.4.03.6100"} aria-describedby="lote-ajuda" />
        <span id="lote-ajuda" className="hint block">Pode colar de planilha, e-mail ou relatório: achamos os números e ignoramos o resto. Até {MAX} por vez.</span>
        <span role="status" aria-live="polite" className="mt-1.5 block text-small font-normal">
          {!aoVivo.validos.length && !aoVivo.invalidos
            ? <span className="text-muted">Nenhum número encontrado ainda.</span>
            : <span className="text-ink-2"><strong className="font-mono font-semibold tabular-nums text-ink">{aoVivo.validos.length}</strong> encontrado{aoVivo.validos.length === 1 ? "" : "s"}{aoVivo.validos.length > MAX ? ` (só os ${MAX} primeiros entram)` : ""}.</span>}
          {aoVivo.invalidos > 0 && (
            <span className="mt-0.5 block text-warn-700">
              {aoVivo.invalidos} trecho{aoVivo.invalidos === 1 ? " parecia" : "s pareciam"} número de processo mas o dígito verificador não confere; {aoVivo.invalidos === 1 ? "ficou" : "ficaram"} de fora.
            </span>
          )}
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={conferir} disabled={!achados || ocupado}>
          {conferindo ? "Conferindo…" : achados ? `Conferir ${achados} processo${achados === 1 ? "" : "s"}` : "Conferir processos"}
        </button>
        {itens && <span className="text-sm text-muted" role="status">
          {itens.length} válido{itens.length === 1 ? "" : "s"}
          {` · ${itens.filter((i) => i.existeId).length} já cadastrado${itens.filter((i) => i.existeId).length === 1 ? "" : "s"}`}
          {invalidos > 0 && ` · ${invalidos} com dígito errado (ignorado${invalidos === 1 ? "" : "s"})`}
          {excedentes > 0 && ` · ${excedentes} além do limite de ${MAX}`}
        </span>}
      </div>
      {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}

      {itens && itens.length > 0 && (
        <>
          <div className="max-h-80 overflow-auto rounded-[14px] border border-line bg-sheet">
            <table className="data-table">
              <caption className="sr-only">Prévia dos processos encontrados no texto</caption>
              <thead className="sticky top-0 z-[1]">
                <tr>
                  <th scope="col" className="p-2">
                    <input type="checkbox" aria-label="Marcar todos os novos"
                      checked={itens.filter((i) => !i.existeId).every((i) => i.marcado)}
                      onChange={(e) => setItens((a) => (a ?? []).map((i) => (i.existeId ? i : { ...i, marcado: e.target.checked })))} />
                  </th>
                  <th scope="col" className="px-2 py-2.5">Número</th><th scope="col" className="px-2 py-2.5">Tribunal</th><th scope="col" className="px-2 py-2.5">Situação</th>
                  {porLinha && <><th scope="col" className="p-2">Cliente</th><th scope="col" className="p-2">Área</th></>}
                </tr>
              </thead>
              <tbody>
                {itens.map((i) => (
                  <tr key={i.numero}>
                    <td className="p-2">
                      <input type="checkbox" checked={i.marcado} disabled={!!i.existeId} aria-label={`Cadastrar ${maskCNJ(i.numero)}`}
                        onChange={(e) => setItem(i.numero, { marcado: e.target.checked })} />
                    </td>
                    <td className="mono whitespace-nowrap p-2">{maskCNJ(i.numero)}</td>
                    <td className="p-2">{tribunalFromCNJ(i.numero) ?? "—"}</td>
                    <td className="p-2">{i.existeId
                      ? <Link href={`/app/processos/${i.existeId}`} className="btn-link">Já cadastrado</Link>
                      : <span className="text-ink-2">Novo</span>}</td>
                    {porLinha && (
                      <>
                        <td className="p-2">
                          {!i.existeId && (
                            <input className={`input min-w-40 py-1 text-sm ${i.cliente.trim() && !clientePorNome.has(nomeNorm(i.cliente)) ? "border-danger" : ""}`}
                              list="lote-clientes" value={i.cliente} placeholder="O do lote" maxLength={160}
                              aria-label={`Cliente de ${maskCNJ(i.numero)}`} onChange={(e) => setItem(i.numero, { cliente: e.target.value })} />
                          )}
                        </td>
                        <td className="p-2">
                          {!i.existeId && (
                            <select className="input py-1 text-sm" value={i.area} aria-label={`Área de ${maskCNJ(i.numero)}`}
                              onChange={(e) => setItem(i.numero, { area: e.target.value })}>
                              <option value="">A do lote</option>
                              {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {porLinha && <datalist id="lote-clientes">{clients.map((c) => <option key={c.id} value={c.name} />)}</datalist>}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={porLinha} onChange={(e) => setPorLinha(e.target.checked)} disabled={ocupado} />
            Escolher cliente e área processo a processo
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium text-ink" htmlFor="lote-resp">Responsável
              <select id="lote-resp" className="input mt-1" value={resp} onChange={(e) => setResp(e.target.value)}>
                {membros.length ? membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>) : <option value={userId}>Você</option>}
              </select>
            </label>
            <label className="text-sm font-medium text-ink" htmlFor="lote-cliente">{porLinha ? "Cliente (linhas em branco)" : "Cliente"}
              <select id="lote-cliente" className="input mt-1" value={cliente} onChange={(e) => setCliente(e.target.value)}>
                <option value="">Sem cliente (escolher depois)</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium text-ink" htmlFor="lote-area">{porLinha ? "Área (linhas em branco)" : "Área"}
              <select id="lote-area" className="input mt-1" value={area} onChange={(e) => setArea(e.target.value)}>
                <option value="">Não informada</option>
                {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={buscar} onChange={(e) => setBuscar(e.target.checked)} />
            Buscar as publicações dos últimos 30 dias de cada um (cerca de 4 segundos por processo)
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={cadastrar} disabled={!marcados.length || ocupado}>
              {cadastrando ? "Cadastrando…" : `Cadastrar ${marcados.length} processo${marcados.length === 1 ? "" : "s"}`}
            </button>
            {prog && !prog.fim && <button type="button" className="btn-ghost" onClick={() => { parar.current = true; }}>Parar a busca</button>}
          </div>
        </>
      )}

      {resultado && (
        <div role="status" aria-live="polite" className="rounded-[14px] border border-brand-100 bg-brand-50 px-4 py-3 text-sm">
          <p className="font-semibold">
            {resultado.criados} processo{resultado.criados === 1 ? " cadastrado" : "s cadastrados"}
            {resultado.jaExistiam > 0 && ` · ${resultado.jaExistiam} já existia${resultado.jaExistiam === 1 ? "" : "m"}`}.
          </p>
          {prog && (
            <>
              <p className="mt-1">
                {prog.fim
                  ? `Busca no DJEN concluída em ${prog.feitos} de ${prog.total}: ${prog.achadas} publicaç${prog.achadas === 1 ? "ão" : "ões"} trazida${prog.achadas === 1 ? "" : "s"}.`
                  : `Buscando publicações: ${prog.feitos} de ${prog.total} · ${prog.achadas} encontrada${prog.achadas === 1 ? "" : "s"}`}
              </p>
              <progress className="mt-1 h-2 w-full" max={prog.total} value={prog.feitos} aria-label="Progresso da busca no DJEN" />
              {prog.parado && <p className="mt-1 text-small text-ink-2">{prog.parado}</p>}
            </>
          )}
          <p className="mt-1 text-small text-ink-2">As partes entram com as publicações. Para completar vara, classe e partes, abra o processo e use &quot;Consultar o DJEN&quot; ou &quot;Completar com IA&quot;.</p>
        </div>
      )}
    </form>
  );
}
