"use client";
import Link from "@/components/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Copy, Mail, MessageCircle, Phone, Sparkles } from "lucide-react";
import {
  moveDeadlineEtapa, conferirPrazo, setDeadlineResponsavel, setProcessEtapa, setProcessArea, ignorarSugestaoEtapa, sugerirEtapasComIA, aceitarSugestoesEtapa,
} from "../../_actions/board";
import { AREAS, type EtapaPrazo, type EtapaProcesso } from "./board-config";
import type { Opcao } from "./new-task-form";
import { confirmar } from "@/components/app/confirmar";

type R = { ok: true } | { ok: false; error: string };

function useAcao() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<R>, okText = "Salvo.") => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.error });
    });
  };
  return { pending, run, msg };
}

function Feedback({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return <p role={msg.ok ? "status" : "alert"} className={`mt-1 text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>;
}

/* ---------- Prazo ---------- */

export function DeadlinePanel(p: {
  id: string; etapa: EtapaPrazo; sugerido: boolean; cumprido: boolean; cols: { key: EtapaPrazo; label: string }[];
  bloqueioConcluir: string | null; podeReabrir: boolean;
  responsavelId: string | null; podeTrocarResponsavel: boolean; membros: Opcao[];
  naConferencia: boolean; conferidoTexto: string | null; podeConferirAgora: boolean;
  mensagemCliente: string | null;
  /** Contato do cliente para "Avisar o cliente" (só para quem vê clientes). */
  contato?: ContatoCliente | null;
}) {
  const mover = useAcao();
  const resp = useAcao();
  const conf = useAcao();
  const [destino, setDestino] = useState<EtapaPrazo>(p.etapa);
  const [quem, setQuem] = useState(p.responsavelId ?? "");
  const [devolvendo, setDevolvendo] = useState(false);
  const [obs, setObs] = useState("");

  const desabilitada = (k: EtapaPrazo) => (k === "concluido" && !!p.bloqueioConcluir) || (p.cumprido && k !== "concluido" && !p.podeReabrir);

  return (
    <div className="space-y-6">
      {p.sugerido ? (
        <p className="rounded-xl border-2 border-dashed border-warn/60 px-3 py-2 text-sm">
          Prazo sugerido, ainda não confirmado. Confira a contagem e confirme pelo botão acima para ele andar no quadro.
        </p>
      ) : (
        <section aria-labelledby="dp-etapa">
          <h3 id="dp-etapa" className="eyebrow mb-2">Etapa</h3>
          <div className="flex flex-wrap gap-2">
            <label htmlFor="dp-destino" className="sr-only">Mover para</label>
            <select id="dp-destino" data-autofocus className="input w-auto" value={destino} onChange={(e) => setDestino(e.target.value as EtapaPrazo)}>
              {p.cols.map((c) => <option key={c.key} value={c.key} disabled={c.key !== p.etapa && desabilitada(c.key)}>{c.label}{c.key === p.etapa ? " (atual)" : ""}</option>)}
            </select>
            <button type="button" className="btn-primary" disabled={destino === p.etapa || mover.pending}
              onClick={() => mover.run(() => moveDeadlineEtapa(p.id, destino), "Movido.")}>{mover.pending ? "Movendo…" : "Mover"}</button>
          </div>
          {p.bloqueioConcluir && !p.cumprido && <p className="hint">{p.bloqueioConcluir}</p>}
          <Feedback msg={mover.msg} />
        </section>
      )}

      {p.naConferencia && (
        <section aria-labelledby="dp-conf" className="rounded-xl border border-line p-3">
          <h3 id="dp-conf" className="eyebrow mb-2">Conferência</h3>
          {p.conferidoTexto ? (
            <p className="text-sm text-brand-700">{p.conferidoTexto}</p>
          ) : p.podeConferirAgora ? (
            <>
              <p className="mb-2 text-sm">Confira data fatal, contagem, peça e anexos antes de aprovar.</p>
              {!devolvendo ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" disabled={conf.pending} onClick={() => conf.run(() => conferirPrazo(p.id, true), "Conferência registrada.")}>Conferi, está certo</button>
                  <button type="button" className="btn-ghost" onClick={() => setDevolvendo(true)}>Devolver com observação</button>
                </div>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); conf.run(() => conferirPrazo(p.id, false, obs), "Devolvido para quem fez."); }}>
                  <label htmlFor="dp-obs" className="label">O que precisa ser corrigido</label>
                  <textarea id="dp-obs" className="input" rows={3} maxLength={500} value={obs} onChange={(e) => setObs(e.target.value)} required minLength={3} />
                  <div className="mt-2 flex gap-2">
                    <button className="btn-primary" disabled={conf.pending || obs.trim().length < 3}>Devolver</button>
                    <button type="button" className="btn-ghost" onClick={() => { setDevolvendo(false); setObs(""); }}>Cancelar</button>
                  </div>
                </form>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">Aguardando outra pessoa da equipe conferir. Quem fez o trabalho não confere o próprio prazo.</p>
          )}
          <Feedback msg={conf.msg} />
        </section>
      )}

      <section aria-labelledby="dp-resp">
        <h3 id="dp-resp" className="eyebrow mb-2">Responsável</h3>
        {p.podeTrocarResponsavel ? (
          <div className="flex flex-wrap gap-2">
            <label htmlFor="dp-quem" className="sr-only">Responsável</label>
            <select id="dp-quem" className="input w-auto" value={quem} onChange={(e) => setQuem(e.target.value)}>
              <option value="">Sem responsável</option>
              {p.membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
            <button type="button" className="btn-ghost" disabled={quem === (p.responsavelId ?? "") || resp.pending}
              onClick={() => resp.run(() => setDeadlineResponsavel(p.id, quem || null))}>Salvar</button>
          </div>
        ) : (
          <p className="text-sm">{p.membros.find((m) => m.id === p.responsavelId)?.nome ?? "Sem responsável"} <span className="hint block">Só sócios ou o responsável atual passam o prazo adiante.</span></p>
        )}
        <Feedback msg={resp.msg} />
      </section>

      {p.mensagemCliente && <AvisarCliente mensagem={p.mensagemCliente} contato={p.contato ?? null} />}
    </div>
  );
}

/* ---------- Avisar o cliente ---------- */

export type ContatoCliente = {
  nome: string | null;
  /** Telefone já no formato do wa.me (55 + DDD + número) ou null. */
  whatsapp: string | null;
  /** Telefone para ligar (só dígitos) ou null. */
  telefone: string | null;
  email: string | null;
  /** clients.preferred_channel: ligacao | whatsapp | email | nenhum. */
  preferido: string | null;
  /** Canais que o cliente bloqueou (LGPD) ou todos, com "não contatar": não viram atalho de envio. */
  bloqueados?: string[];
  assunto: string;
};

/**
 * Mensagem pronta (editável) e atalhos para enviar pelo canal do cliente: WhatsApp (wa.me) e e-mail (mailto).
 * O canal preferido do cliente vem primeiro. Nada é enviado sozinho: abre o app com o texto pronto.
 */
function AvisarCliente({ mensagem, contato }: { mensagem: string; contato: ContatoCliente | null }) {
  const [texto, setTexto] = useState(mensagem);
  const [copiado, setCopiado] = useState(false);
  const canais: { key: string; label: string; href: string; externo: boolean; icon: typeof Copy }[] = [];
  if (contato?.whatsapp) canais.push({ key: "whatsapp", label: "Abrir no WhatsApp", href: `https://wa.me/${contato.whatsapp}?text=${encodeURIComponent(texto)}`, externo: true, icon: MessageCircle });
  if (contato?.email) canais.push({ key: "email", label: "Enviar por e-mail", href: `mailto:${contato.email.replace(/[?#&%]/g, encodeURIComponent)}?subject=${encodeURIComponent(contato.assunto)}&body=${encodeURIComponent(texto)}`, externo: false, icon: Mail });
  if (contato?.telefone && contato.preferido === "ligacao") canais.push({ key: "ligacao", label: "Ligar", href: `tel:${contato.telefone.length >= 12 ? `+${contato.telefone}` : contato.telefone}`, externo: false, icon: Phone });
  canais.sort((a, b) => Number(b.key === contato?.preferido) - Number(a.key === contato?.preferido));
  const PREF: Record<string, string> = { whatsapp: "WhatsApp", email: "e-mail", ligacao: "ligação" };

  return (
    <section aria-labelledby="dp-msg">
      <h3 id="dp-msg" className="eyebrow mb-2">Avisar o cliente{contato?.nome ? `: ${contato.nome}` : ""}</h3>
      <label htmlFor="dp-msg-texto" className="sr-only">Mensagem para o cliente (dá para editar antes de enviar)</label>
      <textarea id="dp-msg-texto" className="input text-sm" rows={4} maxLength={1500} value={texto} onChange={(e) => setTexto(e.target.value)} />
      {contato?.preferido === "nenhum"
        ? <p className="hint">O cliente pediu para não ser contatado. Os atalhos de envio ficam desligados.</p>
        : !!contato?.bloqueados?.length && <p className="hint">O cliente bloqueou contato por {contato.bloqueados.join(", ")} (Privacidade). Esses canais não aparecem aqui.</p>}
      {contato?.preferido && PREF[contato.preferido] && canais.some((c) => c.key === contato.preferido) && (
        <p className="hint">Canal preferido do cliente: {PREF[contato.preferido]}.</p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {canais.map((c, i) => {
          const Icon = c.icon;
          return (
            <a key={c.key} href={c.href} className={i === 0 ? "btn-primary" : "btn-ghost"}
              {...(c.externo ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              <Icon size={14} aria-hidden /> {c.label}{c.externo && <span className="sr-only"> (abre em nova aba)</span>}
            </a>
          );
        })}
        <button type="button" className="btn-ghost" onClick={async () => {
          try { await navigator.clipboard.writeText(texto); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { setCopiado(false); }
        }}>
          <Copy size={14} aria-hidden /> {copiado ? "Copiada" : "Copiar mensagem"}
        </button>
      </div>
      {contato && !canais.length && contato.preferido !== "nenhum" && !contato.bloqueados?.length && <p className="hint">Sem telefone nem e-mail no cadastro do cliente. Copie a mensagem e envie pelo canal de costume.</p>}
      <span className="sr-only" aria-live="polite">{copiado ? "Mensagem copiada" : ""}</span>
    </section>
  );
}

/* ---------- Processo ---------- */

export function ProcessPanel(p: {
  id: string; etapa: EtapaProcesso; area: string | null; cols: { key: EtapaProcesso; label: string }[];
  sugestao: { etapa: EtapaProcesso; label: string; motivo: string; trecho?: string | null; ia?: boolean } | null;
}) {
  const etapa = useAcao();
  const area = useAcao();
  const sug = useAcao();
  const [destino, setDestino] = useState<EtapaProcesso>(p.etapa);
  const [a, setA] = useState(p.area ?? "");
  return (
    <div className="space-y-6">
      {p.sugestao && (
        <section className="rounded-xl bg-info-50 p-3" aria-labelledby="pp-sug">
          <h3 id="pp-sug" className="flex items-center gap-1 text-sm font-semibold text-ink"><Sparkles size={14} aria-hidden /> Sugestão de etapa: {p.sugestao.label}</h3>
          <p className="mt-1 text-sm text-ink-2">{p.sugestao.ia ? "Leitura com IA: " : ""}{p.sugestao.motivo} Nada muda sem a sua confirmação.</p>
          {p.sugestao.trecho && <blockquote className="mt-2 border-l-2 border-line pl-3 font-serif text-sm italic text-ink-2">“{p.sugestao.trecho}”</blockquote>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={sug.pending} onClick={() => sug.run(() => setProcessEtapa(p.id, p.sugestao!.etapa), "Etapa atualizada.")}>Mover para {p.sugestao.label}</button>
            <button type="button" className="btn-ghost" disabled={sug.pending} onClick={() => sug.run(() => ignorarSugestaoEtapa(p.id, p.sugestao!.etapa), "Sugestão dispensada.")}>Agora não</button>
          </div>
          <Feedback msg={sug.msg} />
        </section>
      )}
      <section aria-labelledby="pp-etapa">
        <h3 id="pp-etapa" className="eyebrow mb-2">Etapa processual</h3>
        <div className="flex flex-wrap gap-2">
          <label htmlFor="pp-destino" className="sr-only">Etapa</label>
          <select id="pp-destino" data-autofocus className="input w-auto" value={destino} onChange={(e) => setDestino(e.target.value as EtapaProcesso)}>
            {p.cols.map((c) => <option key={c.key} value={c.key}>{c.label}{c.key === p.etapa ? " (atual)" : ""}</option>)}
          </select>
          <button type="button" className="btn-primary" disabled={destino === p.etapa || etapa.pending} onClick={() => etapa.run(() => setProcessEtapa(p.id, destino), "Movido.")}>Mover</button>
        </div>
        <Feedback msg={etapa.msg} />
      </section>
      <section aria-labelledby="pp-area">
        <h3 id="pp-area" className="eyebrow mb-2">Área</h3>
        <div className="flex flex-wrap gap-2">
          <label htmlFor="pp-a" className="sr-only">Área do direito</label>
          <select id="pp-a" className="input w-auto" value={a} onChange={(e) => setA(e.target.value)}>
            <option value="">Sem área</option>
            {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button type="button" className="btn-ghost" disabled={a === (p.area ?? "") || area.pending} onClick={() => area.run(() => setProcessArea(p.id, a || null))}>Salvar</button>
        </div>
        <Feedback msg={area.msg} />
      </section>
    </div>
  );
}

/* ---------- Revisar etapas (sugestões; nunca move sozinho) ---------- */

export type SugestaoItem = {
  id: string; numero: string; atual: string; etapa: EtapaProcesso; label: string; motivo: string; href: string;
  trecho?: string | null; ia?: boolean;
  /** Partes do processo ("Fulano x Beltrano e outros"), quando cadastradas. */
  titulo?: string | null;
  tribunal?: string | null;
  /** Publicação que embasa: data AAAA-MM-DD e resumo curto. */
  fonte?: { data: string | null; resumo: string | null } | null;
  /** Ficha completa do processo. */
  fichaHref?: string;
};

/**
 * `iaLigada`: mostra "Ler publicações com IA" (respeita as preferências de IA do escritório).
 * `lerAoAbrir`: veio de "Sugerir etapas": a leitura com IA começa sozinha ao abrir.
 */
export function StageSuggestions({ itens, iaLigada, lerAoAbrir = false }: { itens: SugestaoItem[]; iaLigada: boolean; lerAoAbrir?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [resolvidos, setResolvidos] = useState<Set<string>>(new Set());
  const todas = useAcao();
  const jaLeu = useRef(false);
  const lerComIA = () => {
    setMsg(null);
    start(async () => {
      const r = await sugerirEtapasComIA();
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setMsg({
        ok: true,
        text: r.analisados === 0
          ? "Nenhuma publicação nova para ler. Volte quando chegarem novidades."
          : `Li ${r.analisados} ${r.analisados === 1 ? "processo" : "processos"}: ${r.sugestoes === 0 ? "nenhuma sugestão nova" : r.sugestoes === 1 ? "1 sugestão nova" : `${r.sugestoes} sugestões novas`}.`,
      });
    });
  };
  useEffect(() => {
    if (lerAoAbrir && iaLigada && !jaLeu.current) { jaLeu.current = true; lerComIA(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lerAoAbrir, iaLigada]);

  const pendentes = itens.filter((s) => !resolvidos.has(s.id));
  const resolver = (id: string) => setResolvidos((cur) => new Set(cur).add(id));
  const aceitarTodas = async () => {
    if (!pendentes.length) return;
    if (!(await confirmar(`Mover ${pendentes.length === 1 ? "o processo" : `os ${pendentes.length} processos`} para a etapa sugerida?`))) return;
    const lote = pendentes.map((s) => ({ id: s.id, etapa: s.etapa }));
    todas.run(async () => {
      const r = await aceitarSugestoesEtapa(lote);
      if (!r.ok) return r;
      // os que falharam continuam na lista para tentar de novo
      const falhou = new Set(r.falhaIds);
      setResolvidos((cur) => { const n = new Set(cur); lote.forEach((x) => { if (!falhou.has(x.id.toLowerCase())) n.add(x.id); }); return n; });
      return r.falhas ? { ok: false as const, error: `${r.movidos} movidos; ${r.falhas} não puderam ser movidos. Tente de novo esses.` } : { ok: true as const };
    }, "Etapas atualizadas.");
  };

  return (
    <div className="flex min-h-full flex-col">
      <p className="mb-4 text-sm text-ink-2">A IA e as regras leem as movimentações e publicações e sugerem a etapa de cada processo. Confira: nada muda sem a sua decisão.</p>
      {iaLigada && (
        <div className="mb-4 rounded-xl border border-line p-3">
          <p className="text-sm text-ink-2">A leitura com IA cobre até 6 processos com novidade por vez e cita o trecho da publicação.</p>
          <button type="button" className="btn-ghost mt-2" disabled={pending} onClick={lerComIA} aria-busy={pending || undefined}>
            <Sparkles size={14} aria-hidden /> {pending ? "Lendo publicações…" : "Ler publicações com IA"}
          </button>
          <Feedback msg={msg} />
        </div>
      )}
      {!pendentes.length ? (
        <p className="text-sm text-muted">{itens.length ? "Tudo revisado por aqui." : "Nenhuma sugestão agora. Elas aparecem quando uma publicação indica provas, sentença, recurso, cumprimento ou arquivamento."}</p>
      ) : (
        <ul className="flex-1 space-y-2">{pendentes.map((s) => <SugestaoLinha key={s.id} s={s} onFeito={() => resolver(s.id)} />)}</ul>
      )}
      {pendentes.length > 1 && (
        <div className="sticky bottom-0 -mx-6 -mb-5 mt-4 border-t border-line bg-sheet px-6 py-3">
          <button type="button" className="btn-primary w-full" disabled={todas.pending} onClick={aceitarTodas}>
            {todas.pending ? "Movendo…" : `Aceitar todas (${pendentes.length})`}
          </button>
          <Feedback msg={todas.msg} />
        </div>
      )}
      {pendentes.length <= 1 && <Feedback msg={todas.msg} />}
    </div>
  );
}

function SugestaoLinha({ s, onFeito }: { s: SugestaoItem; onFeito: () => void }) {
  const acao = useAcao();
  const rodar = (fn: () => Promise<R>, ok: string) => acao.run(async () => { const r = await fn(); if (r.ok) onFeito(); return r; }, ok);
  const dataFonte = s.fonte?.data ? s.fonte.data.slice(0, 10).split("-").reverse().join("/") : null;
  return (
    <li className="card p-3 text-sm">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link href={s.fichaHref ?? s.href} className="line-clamp-2 font-semibold leading-snug text-ink hover:underline">{s.titulo || s.numero}</Link>
          {s.titulo && <p className="truncate text-data text-muted" title={s.numero}>{s.numero}</p>}
        </div>
        {s.tribunal && <span className="badge shrink-0 border-line bg-sunken font-mono tracking-normal text-ink-2">{s.tribunal}</span>}
      </div>
      <p className="mt-1.5 text-small text-muted">{s.atual} → <strong className="text-ink">{s.label}</strong></p>
      <p className="mt-1 text-small text-ink-2">{s.ia ? "Leitura com IA: " : ""}{s.motivo}</p>
      {(dataFonte || s.fonte?.resumo) && (
        <p className="mt-1 text-small text-muted">
          <span className="font-medium text-ink-2">{dataFonte ? `Publicação de ${dataFonte}` : "Publicação"}</span>
          {s.fonte?.resumo && s.fonte.resumo !== s.trecho ? `: ${s.fonte.resumo}` : ""}
        </p>
      )}
      {s.trecho && <blockquote className="mt-1 border-l-2 border-line pl-3 font-serif text-sm italic text-ink-2">“{s.trecho}”</blockquote>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={acao.pending} title="A sugestão some até surgir outra diferente"
          onClick={() => rodar(() => ignorarSugestaoEtapa(s.id, s.etapa), "Ignorada.")}>Ignorar</button>
        <button type="button" className="btn-primary px-3 py-1.5 text-small" disabled={acao.pending}
          onClick={() => rodar(() => setProcessEtapa(s.id, s.etapa), "Movido.")}>Aceitar</button>
      </div>
      <Feedback msg={acao.msg} />
    </li>
  );
}
