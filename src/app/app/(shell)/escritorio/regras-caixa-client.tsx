"use client";
/**
 * Escritório › Regras da caixa (feature 2.2): lista em ordem, editor, testar (30 dias) e aplicar às pendentes.
 * As regras e o casamento são de src/lib/regras-caixa.ts (puro); as ações, de _actions/regras-caixa.ts.
 */
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { ArrowDown, ArrowUp, FlaskConical, Pencil, Plus, Trash2, TriangleAlert, X, Wand2 } from "lucide-react";
import {
  acoesVazias, condicoesVazias, dependeDaLeitura, rodaDepoisDaLeitura, descreverAcoes, descreverCondicoes, semCondicao,
  LIMITE_ETIQUETAS, LIMITE_REGRAS, LIMITE_VALORES, TAM_ETIQUETA, TAM_NOME, TAM_TERMO,
  type AcoesRegra, type CondicoesRegra, type Nomes, type RegraCaixa,
} from "@/lib/regras-caixa";
import {
  alternarRegraCaixa, aplicarRegrasPendentes, excluirRegraCaixa, moverRegraCaixa, salvarRegraCaixa, testarRegraCaixa,
} from "@/app/app/_actions/regras-caixa";
import { confirmar } from "@/components/app/confirmar";

export type Opcao = { id: string; label: string };

type Props = {
  regras: RegraCaixa[];
  pessoas: Opcao[];
  oabs: Opcao[];
  clientes: Opcao[];
  processos: Opcao[];
  tribunais: string[];
  categorias: Opcao[];
  verClientes: boolean;
  podeTestar: boolean;
  indisponivel: boolean;
};

type Teste = { casariam: number; total: number; limitado: boolean; dias: number; exemplos: { id: string; titulo: string; data: string; tribunal: string | null }[] };

const ERRO_REDE = "Não foi possível falar com o servidor. Confira a conexão e tente de novo.";
const minusculaInicial = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const plural = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;

function nomesDe(p: Pick<Props, "pessoas" | "oabs" | "clientes" | "processos" | "categorias">): Nomes {
  const mapa = (l: Opcao[]) => new Map(l.map((o) => [o.id, o.label] as const));
  const [pe, oa, cl, pr, ca] = [mapa(p.pessoas), mapa(p.oabs), mapa(p.clientes), mapa(p.processos), mapa(p.categorias)];
  return {
    pessoa: (id) => pe.get(id), oab: (id) => oa.get(id), cliente: (id) => cl.get(id) ?? "sem acesso", processo: (id) => pr.get(id), categoria: (k) => ca.get(k),
  };
}

/* ======================================================================
 * Tela
 * ==================================================================== */

export function RegrasCaixa(props: Props) {
  const { regras, indisponivel } = props;
  const router = useRouter();
  const nomes = useMemo(() => nomesDe(props), [props]);
  const [editando, setEditando] = useState<RegraCaixa | "nova" | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [pending, start] = useTransition();
  const tituloRef = useRef<HTMLHeadingElement>(null);

  const aplicarPendentes = async () => {
    const ok = await confirmar(
      "Aplicar as regras ligadas às publicações que estão em \"Para ler\"?\n\n"
      + "• Só muda o que ainda não foi definido: quem já tem responsável escolhido por uma pessoa continua com ela.\n"
      + "• \"Sem providência\" não vale para publicação com prazo.\n"
      + "• Cada mudança fica registrada na publicação.",
    );
    if (!ok) return;
    setAviso(null);
    start(async () => {
      try {
        const r = await aplicarRegrasPendentes();
        if (!r.ok) { setAviso({ tipo: "erro", texto: r.error }); return; }
        const partes = [
          r.atribuidas ? plural(r.atribuidas, "atribuída", "atribuídas") : null,
          r.etiquetadas ? plural(r.etiquetadas, "com etiqueta nova", "com etiqueta nova") : null,
          r.urgentes ? plural(r.urgentes, "marcada como urgente", "marcadas como urgentes") : null,
          r.semProvidencia ? plural(r.semProvidencia, "enviada para Sem providência", "enviadas para Sem providência") : null,
        ].filter(Boolean);
        const texto = r.alteradas
          ? `Pronto. ${plural(r.avaliadas, "publicação conferida", "publicações conferidas")}: ${partes.join(", ")}.`
          : `${plural(r.avaliadas, "publicação conferida", "publicações conferidas")}. Nenhuma precisou mudar.`;
        const extra = [
          r.semProvidenciaBloqueadas ? `${plural(r.semProvidenciaBloqueadas, "ficou", "ficaram")} na caixa por ter prazo ou estar marcada como urgente.` : null,
          r.limitado ? "Foram conferidas as 1.000 mais recentes; clique de novo para seguir." : null,
        ].filter(Boolean).join(" ");
        setAviso({ tipo: "ok", texto: extra ? `${texto} ${extra}` : texto });
        router.refresh();
      } catch {
        setAviso({ tipo: "erro", texto: ERRO_REDE });
      }
    });
  };

  const fecharEditor = (salvou?: string) => {
    setEditando(null);
    if (salvou) { setAviso({ tipo: "ok", texto: salvou }); router.refresh(); }
    requestAnimationFrame(() => tituloRef.current?.focus());
  };

  return (
    <div className="space-y-6">
      <section className="card p-5" aria-labelledby="regras-titulo">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="regras-titulo" ref={tituloRef} tabIndex={-1} className="text-heading text-ink focus:outline-none">Regras da caixa</h2>
            <p className="mt-1 max-w-2xl text-small text-ink-2">
              Quando uma publicação chega, as regras ligadas dão a ela um responsável, etiquetas ou a marca de urgente.
              A publicação continua na caixa para alguém ler e decidir.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!indisponivel && regras.length > 0 && (
              <button type="button" className="btn-ghost" onClick={aplicarPendentes} disabled={pending || !!editando} aria-busy={pending}>
                <Wand2 size={15} aria-hidden />{pending ? "Aplicando…" : "Aplicar às pendentes"}
              </button>
            )}
            {!indisponivel && (
              <button type="button" className="btn-primary" onClick={() => { setAviso(null); setEditando("nova"); }}
                disabled={!!editando || regras.length >= LIMITE_REGRAS}>
                <Plus size={15} aria-hidden />Nova regra
              </button>
            )}
          </div>
        </div>
        <ul className="mt-4 grid gap-2 text-small text-ink-2 sm:grid-cols-3">
          <li className="rounded-md border border-line bg-sunken px-3 py-2"><strong className="font-semibold text-ink">A ordem importa.</strong> A primeira regra que casa decide o responsável.</li>
          <li className="rounded-md border border-line bg-sunken px-3 py-2"><strong className="font-semibold text-ink">Etiquetas somam.</strong> Todas as regras que casam deixam as suas.</li>
          <li className="rounded-md border border-line bg-sunken px-3 py-2"><strong className="font-semibold text-ink">Sem regra que case,</strong> vale o dono da OAB, como hoje.</li>
        </ul>
        {aviso && (
          <p role={aviso.tipo === "erro" ? "alert" : "status"} className={`mt-4 text-small ${aviso.tipo === "erro" ? "text-danger" : "text-brand"}`}>{aviso.texto}</p>
        )}
      </section>

      {indisponivel && (
        <p role="status" className="card border-dashed p-5 text-body text-ink-2">
          As regras da caixa ainda não estão disponíveis neste escritório. Tente de novo mais tarde.
        </p>
      )}

      {editando && (
        <RegraEditor
          key={editando === "nova" ? "nova" : editando.id}
          inicial={editando === "nova" ? null : editando}
          {...props}
          nomes={nomes}
          onFechar={fecharEditor}
        />
      )}

      {!indisponivel && regras.length === 0 && !editando && (
        <div className="card border-dashed p-8 text-center">
          <p className="text-heading text-ink">Nenhuma regra ainda</p>
          <p className="mx-auto mt-1 max-w-md text-small text-ink-2">
            Exemplos: “publicação do TJSP vai para a Maria”, “texto com penhora recebe a etiqueta Bloqueio e fica urgente”.
          </p>
          <button type="button" className="btn-primary mt-4" onClick={() => setEditando("nova")}><Plus size={15} aria-hidden />Criar a primeira regra</button>
        </div>
      )}

      {regras.length > 0 && (
        <ol className="space-y-3" aria-label="Regras, na ordem em que são conferidas">
          {regras.map((r, i) => (
            <RegraItem key={r.id} regra={r} ordem={i + 1} primeira={i === 0} ultima={i === regras.length - 1}
              nomes={nomes} podeTestar={props.podeTestar} bloqueado={!!editando}
              onEditar={() => { setAviso(null); setEditando(r); }} />
          ))}
        </ol>
      )}
      {regras.length >= LIMITE_REGRAS && <p className="text-small text-muted">O escritório chegou ao limite de {LIMITE_REGRAS} regras.</p>}
    </div>
  );
}

/* ======================================================================
 * Uma regra na lista
 * ==================================================================== */

function RegraItem({ regra, ordem, primeira, ultima, nomes, podeTestar, bloqueado, onEditar }: {
  regra: RegraCaixa; ordem: number; primeira: boolean; ultima: boolean; nomes: Nomes; podeTestar: boolean; bloqueado: boolean; onEditar: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [teste, setTeste] = useState<Teste | null>(null);
  const tituloId = useId();

  const rodar = (f: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setErro(null);
    start(async () => {
      try {
        const r = await f();
        if (!r.ok) setErro(r.error); else router.refresh();
      } catch {
        setErro(ERRO_REDE);
      }
    });
  };
  const testar = () => {
    setErro(null); setTeste(null);
    start(async () => {
      try {
        const r = await testarRegraCaixa(regra.condicoes);
        if (!r.ok) setErro(r.error); else setTeste(r);
      } catch {
        setErro(ERRO_REDE);
      }
    });
  };

  return (
    <li className={`card p-4 ${regra.ativa ? "" : "bg-sunken/60"}`} aria-labelledby={tituloId}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="mono grid size-7 shrink-0 place-items-center rounded-full border border-line bg-sheet text-small text-ink-2" aria-hidden>{ordem}</span>
        <div className="min-w-0 flex-1">
          <h3 id={tituloId} className="text-ui font-semibold text-ink">
            <span className="sr-only">Regra {ordem}: </span>{regra.nome}
            {!regra.ativa && <span className="badge ml-2 border-line text-muted align-middle">Desligada</span>}
            {regra.acoes.sem_providencia && <span className="badge ml-2 border-warn/40 bg-warn-50 text-ink-2 align-middle">Sem providência</span>}
          </h3>
          <p className="mt-1 text-small text-ink-2"><span className="text-muted">Quando: </span>{descreverCondicoes(regra.condicoes, nomes)}</p>
          <p className="mt-0.5 text-small text-ink-2"><span className="text-muted">Então: </span>{descreverAcoes(regra.acoes, nomes)}</p>
          {rodaDepoisDaLeitura(regra) && (
            <p className="mt-1 text-caption text-muted">
              {dependeDaLeitura(regra.condicoes)
                ? "Usa categoria ou ato: roda depois que a publicação é lida."
                : "Roda depois que a publicação é lida."}
              {regra.acoes.sem_providencia && " Só vai para \"Sem providência\" se a leitura não achar nada a fazer; com a IA desligada ou com falha, fica em \"Para ler\"."}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" role="switch" aria-checked={regra.ativa} disabled={pending || bloqueado}
            aria-label={`${regra.ativa ? "Desligar" : "Ligar"} a regra ${regra.nome}`}
            onClick={() => rodar(() => alternarRegraCaixa(regra.id, !regra.ativa))}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60 ${regra.ativa ? "border-brand bg-brand" : "border-line bg-sunken"}`}>
            <span className={`inline-block size-4 rounded-full bg-sheet shadow-sheet transition-quick ${regra.ativa ? "translate-x-6" : "translate-x-1"}`} />
          </button>
          <button type="button" className="btn-ghost px-2" disabled={pending || bloqueado || primeira} onClick={() => rodar(() => moverRegraCaixa(regra.id, -1))}
            aria-label={`Subir a regra ${regra.nome}`} title="Subir"><ArrowUp size={15} aria-hidden /></button>
          <button type="button" className="btn-ghost px-2" disabled={pending || bloqueado || ultima} onClick={() => rodar(() => moverRegraCaixa(regra.id, 1))}
            aria-label={`Descer a regra ${regra.nome}`} title="Descer"><ArrowDown size={15} aria-hidden /></button>
          {podeTestar && (
            <button type="button" className="btn-ghost" disabled={pending} onClick={testar} aria-busy={pending}>
              <FlaskConical size={15} aria-hidden />Testar
            </button>
          )}
          <button type="button" className="btn-ghost" disabled={pending || bloqueado} onClick={onEditar}><Pencil size={15} aria-hidden />Editar</button>
          <button type="button" className="btn-ghost px-2 text-danger" disabled={pending || bloqueado} aria-label={`Excluir a regra ${regra.nome}`} title="Excluir"
            onClick={async () => {
              if (!(await confirmar(`Excluir a regra "${regra.nome}"? O que ela já fez nas publicações continua registrado.`))) return;
              rodar(() => excluirRegraCaixa(regra.id));
            }}>
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      </div>
      {erro && <p role="alert" className="mt-2 text-small text-danger">{erro}</p>}
      {teste && <ResultadoTeste teste={teste} onFechar={() => setTeste(null)} />}
    </li>
  );
}

function ResultadoTeste({ teste, onFechar }: { teste: Teste; onFechar?: () => void }) {
  return (
    <div role="status" className="mt-3 rounded-md border border-line bg-sunken p-3 text-small">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-ink">
          Nos últimos {teste.dias} dias, <strong className="font-semibold">{plural(teste.casariam, "publicação casaria", "publicações casariam")}</strong>
          {" "}com esta regra, de {plural(teste.total, "recebida", "recebidas")}.
          {teste.limitado && <span className="text-muted"> Conferimos as 3.000 mais recentes.</span>}
        </p>
        {onFechar && <button type="button" className="btn-ghost -m-1 px-1.5" onClick={onFechar} aria-label="Fechar o resultado do teste"><X size={14} aria-hidden /></button>}
      </div>
      {teste.exemplos.length > 0 && (
        <ul className="mt-2 space-y-1">
          {teste.exemplos.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-2">
              <span className="mono tabular-nums text-muted">{dmy(e.data)}</span>
              {e.tribunal && <span className="text-muted">{e.tribunal}</span>}
              <Link href={`/app/publicacoes/${e.id}`} className="btn-link min-w-0 truncate" title={e.titulo}>{e.titulo}</Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-caption text-muted">O teste só conta: não muda nenhuma publicação.</p>
    </div>
  );
}

/* ======================================================================
 * Editor
 * ==================================================================== */

type EditorProps = Props & { inicial: RegraCaixa | null; nomes: Nomes; onFechar: (salvou?: string) => void };

function RegraEditor({ inicial, pessoas, oabs, clientes, processos, tribunais, categorias, verClientes, podeTestar, nomes, onFechar }: EditorProps) {
  const [nome, setNome] = useState(inicial?.nome ?? "");
  const [ativa, setAtiva] = useState(inicial?.ativa ?? true);
  const [c, setC] = useState<CondicoesRegra>(inicial?.condicoes ?? condicoesVazias());
  const [a, setA] = useState<AcoesRegra>(inicial?.acoes ?? acoesVazias());
  // Confirmação de "Sem providência": sempre desmarcada ao abrir (vale para este salvamento)
  const [confirmou, setConfirmou] = useState(false);
  const [erro, setErro] = useState<{ texto: string; campo?: string } | null>(null);
  const [teste, setTeste] = useState<Teste | null>(null);
  const [pending, start] = useTransition();
  const [testando, startTeste] = useTransition();
  const nomeRef = useRef<HTMLInputElement>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);
  const base = useId();

  useEffect(() => { nomeRef.current?.focus(); }, []);
  useEffect(() => { if (erro) erroRef.current?.focus(); }, [erro]);
  // O teste vale para as condições de quando foi feito
  useEffect(() => { setTeste(null); }, [c]);

  const setCond = <K extends keyof CondicoesRegra>(k: K, v: CondicoesRegra[K]) => setC((x) => ({ ...x, [k]: v }));
  const vazia = semCondicao(c);

  const salvar = (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    start(async () => {
      try {
        const r = await salvarRegraCaixa({ id: inicial?.id ?? null, nome, ativa, condicoes: c, acoes: a, confirmouSemProvidencia: confirmou });
        if (!r.ok) { setErro({ texto: r.error, campo: r.field }); return; }
        onFechar(inicial ? "Regra salva." : "Regra criada. Ela vale para as próximas publicações; use \"Aplicar às pendentes\" para as que já estão na caixa.");
      } catch {
        setErro({ texto: ERRO_REDE });
      }
    });
  };

  const testar = () => {
    setTeste(null); setErro(null);
    startTeste(async () => {
      try {
        const r = await testarRegraCaixa(c);
        if (!r.ok) setErro({ texto: r.error }); else setTeste(r);
      } catch {
        setErro({ texto: ERRO_REDE });
      }
    });
  };

  const titulo = inicial ? `Editar a regra “${inicial.nome}”` : "Nova regra";
  return (
    <form onSubmit={salvar} className="card space-y-6 p-5" aria-labelledby={`${base}-t`} noValidate>
      <div className="flex items-start justify-between gap-3">
        <h3 id={`${base}-t`} className="text-heading text-ink">{titulo}</h3>
        <button type="button" className="btn-ghost -m-1 px-2" onClick={() => onFechar()} aria-label="Fechar sem salvar"><X size={16} aria-hidden /></button>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <label htmlFor={`${base}-nome`} className="label">Nome da regra</label>
          <input id={`${base}-nome`} ref={nomeRef} className="input w-full" value={nome} maxLength={TAM_NOME} required
            placeholder="Ex.: TJSP para a Maria" onChange={(e) => setNome(e.target.value)}
            aria-invalid={erro?.campo === "nome" || undefined} aria-describedby={erro?.campo === "nome" ? `${base}-erro` : undefined} />
        </div>
        <label className="inline-flex min-h-10 items-center gap-2 text-ui text-ink">
          <input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} className="size-4 accent-brand" />
          Regra ligada
        </label>
      </div>

      {/* ---------------- Condições ---------------- */}
      <fieldset className="space-y-4" aria-describedby={`${base}-cond-ajuda`}>
        <legend className="text-ui font-semibold text-ink">Quando a publicação…</legend>
        <p id={`${base}-cond-ajuda`} className="-mt-2 text-small text-muted">
          Todas as condições preenchidas precisam valer. Dentro de uma condição, basta um dos valores. Sem nenhuma, a regra vale para toda publicação.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <ListaDeTextos id={`${base}-trib`} rotulo="É do tribunal" ajuda="Sigla, como TJSP ou TRT2." valores={c.tribunais}
            onChange={(v) => setCond("tribunais", v)} sugestoes={tribunais} max={LIMITE_VALORES} tam={12}
            transformar={(s) => s.toUpperCase().replace(/[^A-Z0-9-]/g, "")} placeholder="TJSP" />
          <ListaDeTextos id={`${base}-org`} rotulo="Órgão ou vara contém" ajuda="Ex.: “2ª Vara Cível” ou “Fazenda”." valores={c.orgao_contem}
            onChange={(v) => setCond("orgao_contem", v)} max={LIMITE_VALORES} tam={TAM_TERMO} placeholder="Vara do Trabalho" />
          <ListaDeTextos id={`${base}-termo`} rotulo="Texto contém" ajuda="Palavra ou expressão inteira, sem diferença de acento." valores={c.termos}
            onChange={(v) => setCond("termos", v)} max={LIMITE_VALORES} tam={TAM_TERMO} placeholder="penhora" />
          <ListaDeTextos id={`${base}-ato`} rotulo="Tipo de ato contém" ajuda="Tipo da comunicação, do documento ou ato lido pela IA (ex.: Sentença, Citação)." valores={c.ato_contem}
            onChange={(v) => setCond("ato_contem", v)} max={LIMITE_VALORES} tam={TAM_TERMO} placeholder="Sentença" />
        </div>

        <Caixinhas legenda="Categoria" ajuda="A categoria sai da leitura: a regra roda depois que a publicação é lida." opcoes={categorias}
          valores={c.categorias} onChange={(v) => setCond("categorias", v)} />
        {oabs.length > 0 && (
          <Caixinhas legenda="Cita a OAB" opcoes={oabs} valores={c.oabs} onChange={(v) => setCond("oabs", v)} />
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <EscolherDaLista id={`${base}-proc`} rotulo="É do processo" ajuda="Digite o número e escolha da lista." opcoes={processos}
            valores={c.processos} onChange={(v) => setCond("processos", v)} placeholder="0000000-00.0000.0.00.0000" />
          {verClientes ? (
            <EscolherDaLista id={`${base}-cli`} rotulo="É de processo do cliente" ajuda="Vale quando a publicação está ligada a um processo do cliente." opcoes={clientes}
              valores={c.clientes} onChange={(v) => setCond("clientes", v)} placeholder="Nome do cliente" />
          ) : c.clientes.length > 0 ? (
            <p className="text-small text-muted">Esta regra também confere {plural(c.clientes.length, "cliente", "clientes")}. Sua função não mostra clientes; isso não muda ao salvar.</p>
          ) : null}
        </div>
        {podeTestar && (
          <div>
            <button type="button" className="btn-ghost" onClick={testar} disabled={testando} aria-busy={testando}>
              <FlaskConical size={15} aria-hidden />{testando ? "Contando…" : "Testar a regra nos últimos 30 dias"}
            </button>
            {teste && <ResultadoTeste teste={teste} />}
          </div>
        )}
      </fieldset>

      {/* ---------------- Ações ---------------- */}
      <fieldset className="space-y-4">
        <legend className="text-ui font-semibold text-ink">…então</legend>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor={`${base}-resp`} className="label">Atribuir a</label>
            <select id={`${base}-resp`} className="input w-full" value={a.responsavel ?? ""} onChange={(e) => setA((x) => ({ ...x, responsavel: e.target.value || null }))}>
              <option value="">Não mudar o responsável</option>
              {pessoas.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              {a.responsavel && !pessoas.some((p) => p.id === a.responsavel) && <option value={a.responsavel}>Pessoa que saiu da equipe</option>}
            </select>
            <p className="hint mt-1">O prazo sugerido da publicação nasce com essa pessoa.</p>
          </div>
          <ListaDeTextos id={`${base}-etq`} rotulo="Aplicar etiquetas" ajuda={`Até ${LIMITE_ETIQUETAS}, com até ${TAM_ETIQUETA} letras cada.`} valores={a.etiquetas}
            onChange={(v) => setA((x) => ({ ...x, etiquetas: v }))} max={LIMITE_ETIQUETAS} tam={TAM_ETIQUETA} placeholder="Bloqueio" />
        </div>
        <label className="flex items-start gap-2 text-ui text-ink">
          <input type="checkbox" className="mt-1 size-4 accent-brand" checked={a.urgente}
            onChange={(e) => setA((x) => ({ ...x, urgente: e.target.checked, sem_providencia: e.target.checked ? false : x.sem_providencia }))} />
          <span>Marcar como urgente<span className="block text-small text-muted">Aparece em destaque na publicação.</span></span>
        </label>
        <div className={`rounded-md border p-3 ${a.sem_providencia ? "border-warn/40 bg-warn-50" : "border-line"}`}>
          <label className="flex items-start gap-2 text-ui text-ink">
            <input type="checkbox" className="mt-1 size-4 accent-brand" checked={a.sem_providencia} disabled={a.urgente}
              onChange={(e) => { setA((x) => ({ ...x, sem_providencia: e.target.checked })); setConfirmou(false); }}
              aria-describedby={`${base}-sp-ajuda`} />
            <span>Mandar direto para “Sem providência”
              <span id={`${base}-sp-ajuda`} className="block text-small text-muted">
                {a.urgente ? "Não combina com urgente." : "Para avisos que o escritório nunca precisa ler, como pautas de outros processos. Use com cuidado."}
              </span>
            </span>
          </label>
          {a.sem_providencia && (
            <div className="mt-3 space-y-2 border-t border-warn/30 pt-3 text-small">
              <p className="flex gap-2 text-ink-2">
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
                <span>
                  As publicações que casarem não vão aparecer em “Para ler”. Elas ficam em Publicações › Mais › “Sem providência”, com o nome desta regra.
                  Se a publicação tiver prazo, estiver marcada como urgente ou a leitura achar prazo depois, ela volta para a caixa.
                  {vazia && <strong className="block font-semibold text-danger">Escolha ao menos uma condição acima.</strong>}
                </span>
              </p>
              <label className="flex items-start gap-2 font-semibold text-ink">
                <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={confirmou} onChange={(e) => setConfirmou(e.target.checked)}
                  aria-invalid={erro?.campo === "confirmacao" || undefined} />
                Entendo e quero que estas publicações vão direto para “Sem providência”.
              </label>
            </div>
          )}
        </div>
      </fieldset>

      {erro && <p id={`${base}-erro`} ref={erroRef} tabIndex={-1} role="alert" className="text-small text-danger focus:outline-none">{erro.texto}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn-ghost" onClick={() => onFechar()} disabled={pending}>Cancelar</button>
        <button type="submit" className="btn-primary" disabled={pending} aria-busy={pending}>{pending ? "Salvando…" : inicial ? "Salvar regra" : "Criar regra"}</button>
      </div>
      <p className="text-small text-muted">
        <span className="text-ink-2">Resumo: </span>{descreverCondicoes(c, nomes)} → {minusculaInicial(descreverAcoes(a, nomes))}.
      </p>
    </form>
  );
}

/* ======================================================================
 * Campos
 * ==================================================================== */

function Fichas({ itens, onRemover, rotulo }: { itens: { k: string; label: string }[]; onRemover: (k: string) => void; rotulo: string }) {
  if (!itens.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${rotulo}: escolhidos`}>
      {itens.map((i) => (
        <li key={i.k} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-sheet py-0.5 pl-2.5 pr-1 text-small text-ink">
          <span className="truncate" title={i.label}>{i.label}</span>
          <button type="button" onClick={() => onRemover(i.k)} aria-label={`Remover ${i.label}`}
            className="grid size-6 place-items-center rounded-full text-muted hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
            <X size={12} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Lista de textos livres: digite e tecle Enter (ou Adicionar). */
function ListaDeTextos({ id, rotulo, ajuda, valores, onChange, sugestoes, max, tam, transformar, placeholder }: {
  id: string; rotulo: string; ajuda?: string; valores: string[]; onChange: (v: string[]) => void;
  sugestoes?: string[]; max: number; tam: number; transformar?: (s: string) => string; placeholder?: string;
}) {
  const [txt, setTxt] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const cheio = valores.length >= max;
  const adicionar = () => {
    const bruto = txt.replace(/\s+/g, " ").trim();
    const v = (transformar ? transformar(bruto) : bruto).slice(0, tam).trim();
    if (!v) return;
    const chave = v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    if (valores.some((x) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase() === chave)) { setMsg("Já está na lista."); return; }
    if (cheio) { setMsg(`Até ${max} valores.`); return; }
    onChange([...valores, v]);
    setTxt(""); setMsg(null);
  };
  return (
    <div>
      <label htmlFor={id} className="label">{rotulo}</label>
      <div className="flex gap-2">
        <input id={id} className="input min-w-0 flex-1" value={txt} maxLength={tam + 10} placeholder={placeholder} disabled={cheio}
          list={sugestoes?.length ? `${id}-lista` : undefined} aria-describedby={`${id}-ajuda`}
          onChange={(e) => { setTxt(e.target.value); setMsg(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); adicionar(); } }} />
        <button type="button" className="btn-ghost shrink-0" onClick={adicionar} disabled={cheio || !txt.trim()}>Adicionar</button>
      </div>
      {sugestoes?.length ? <datalist id={`${id}-lista`}>{sugestoes.map((s) => <option key={s} value={s} />)}</datalist> : null}
      <p id={`${id}-ajuda`} className="hint mt-1">{msg ?? ajuda}</p>
      <Fichas rotulo={rotulo} itens={valores.map((v) => ({ k: v, label: v }))} onRemover={(k) => onChange(valores.filter((x) => x !== k))} />
    </div>
  );
}

/** Escolha de itens de uma lista grande (processos, clientes): digite e escolha. */
function EscolherDaLista({ id, rotulo, ajuda, opcoes, valores, onChange, placeholder }: {
  id: string; rotulo: string; ajuda?: string; opcoes: Opcao[]; valores: string[]; onChange: (v: string[]) => void; placeholder?: string;
}) {
  const [txt, setTxt] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const porId = useMemo(() => new Map(opcoes.map((o) => [o.id, o.label] as const)), [opcoes]);
  const cheio = valores.length >= LIMITE_VALORES;
  const adicionar = () => {
    const t = txt.trim().toLowerCase();
    if (!t) return;
    const digitos = t.replace(/\D/g, "");
    const exata = opcoes.find((o) => o.label.toLowerCase() === t);
    const parecidas = exata ? [exata] : opcoes.filter((o) => o.label.toLowerCase().includes(t) || (digitos.length >= 6 && o.label.replace(/\D/g, "").includes(digitos)));
    if (parecidas.length !== 1) { setMsg(parecidas.length ? "Mais de uma opção parecida: escolha uma da lista." : "Nada encontrado. Confira o que digitou."); return; }
    const o = parecidas[0];
    if (valores.includes(o.id)) { setMsg("Já está na lista."); return; }
    if (cheio) { setMsg(`Até ${LIMITE_VALORES} valores.`); return; }
    onChange([...valores, o.id]);
    setTxt(""); setMsg(null);
  };
  return (
    <div>
      <label htmlFor={id} className="label">{rotulo}</label>
      <div className="flex gap-2">
        <input id={id} className="input min-w-0 flex-1" value={txt} placeholder={placeholder} list={`${id}-lista`} disabled={cheio || !opcoes.length}
          aria-describedby={`${id}-ajuda`} onChange={(e) => { setTxt(e.target.value); setMsg(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); adicionar(); } }} />
        <button type="button" className="btn-ghost shrink-0" onClick={adicionar} disabled={cheio || !txt.trim()}>Adicionar</button>
      </div>
      <datalist id={`${id}-lista`}>{opcoes.map((o) => <option key={o.id} value={o.label} />)}</datalist>
      <p id={`${id}-ajuda`} className="hint mt-1">{msg ?? (opcoes.length ? ajuda : "Nada cadastrado ainda.")}</p>
      <Fichas rotulo={rotulo} itens={valores.map((v) => ({ k: v, label: porId.get(v) ?? "Removido" }))} onRemover={(k) => onChange(valores.filter((x) => x !== k))} />
    </div>
  );
}

/** Poucas opções fixas (categorias, OABs): caixinhas. */
function Caixinhas({ legenda, ajuda, opcoes, valores, onChange }: { legenda: string; ajuda?: string; opcoes: Opcao[]; valores: string[]; onChange: (v: string[]) => void }) {
  const base = useId();
  return (
    <fieldset aria-describedby={ajuda ? `${base}-ajuda` : undefined}>
      <legend className="label">{legenda}</legend>
      {ajuda && <p id={`${base}-ajuda`} className="hint -mt-0.5 mb-1.5">{ajuda}</p>}
      <div className="flex flex-wrap gap-1.5">
        {opcoes.map((o) => {
          const on = valores.includes(o.id);
          return (
            <label key={o.id} className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-small transition-quick has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${on ? "border-brand bg-brand-50 text-ink" : "border-line text-ink-2 hover:bg-sunken"}`}>
              <input type="checkbox" className="sr-only" checked={on} onChange={(e) => onChange(e.target.checked ? [...valores, o.id] : valores.filter((x) => x !== o.id))} />
              {on && <span aria-hidden>✓</span>}{o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
