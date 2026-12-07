"use client";
/**
 * Audiência sugerida (item 3.1): cartão tracejado "sugerido" com "Confirmar na agenda" e "Descartar".
 * Aparece no detalhe da publicação e no painel da Agenda. Confirmar abre um diálogo para conferir
 * data, hora, modalidade, link e local; só então o compromisso é criado (com os lembretes normais).
 */
import { useId, useState, useTransition } from "react";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { CalendarCheck, CalendarClock, ExternalLink, LoaderCircle, MapPin, Undo2, Users, Video, X } from "lucide-react";
import { Modal } from "@/app/app/(shell)/publicacoes/_components/modal";
import { confirmarAudienciaSugeridaAction, descartarAudienciaSugeridaAction, restaurarAudienciaSugeridaAction } from "@/app/app/_actions/audiencias-sugeridas";
import { MODALIDADE_ROTULO, isModalidade, tituloDoCompromisso, type Modalidade } from "@/lib/audiencia-sugerida";

export type AudienciaCartaoDados = {
  id: string;
  data: string;
  hora: string | null;
  tipo: string;
  modalidade: Modalidade | null;
  link: string | null;
  local: string | null;
  partes: string[];
  trecho: string | null;
  origem: "ia" | "texto";
  status: "sugerida" | "confirmada" | "descartada";
  eventId: string | null;
  /** Processo cadastrado (id) — audiência só vai para a agenda com processo */
  processoId: string | null;
  numero: string | null;
  publicacaoId: string;
  publicacaoTitulo?: string | null;
};

const SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
function dataLonga(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const dia = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y} (${SEMANA[dia]})`;
}

export function AudienciaSugeridaCartao({ a, podeDecidir, naAgenda = false }: { a: AudienciaCartaoDados; podeDecidir: boolean; naAgenda?: boolean }) {
  const uid = useId();
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [pend, start] = useTransition();
  const [msg, setMsg] = useState<{ texto: string; tom: "ok" | "erro" } | null>(null);
  const [estado, setEstado] = useState(a.status);

  const descartar = () => start(async () => {
    setMsg(null);
    const r = await descartarAudienciaSugeridaAction(a.id);
    if (!r.ok) return setMsg({ texto: r.error, tom: "erro" });
    setEstado("descartada");
    setMsg({ texto: "Sugestão descartada.", tom: "ok" });
    router.refresh();
  });
  const restaurar = () => start(async () => {
    setMsg(null);
    const r = await restaurarAudienciaSugeridaAction(a.id);
    if (!r.ok) return setMsg({ texto: r.error, tom: "erro" });
    setEstado("sugerida");
    setMsg(null);
    router.refresh();
  });

  const titulo = tituloDoCompromisso(a.tipo, a.numero);
  const hId = `${uid}-h`;

  if (estado === "confirmada") {
    return (
      <section className="card p-4 text-small" aria-labelledby={hId}>
        <p id={hId} className="flex items-center gap-2 text-ui text-ink"><CalendarCheck size={16} aria-hidden className="text-success" />{a.tipo} confirmada na agenda</p>
        <p className="mt-1 text-ink-2"><span className="tabular-nums">{dataLonga(a.data)}{a.hora ? ` às ${a.hora}` : ""}</span>. Os lembretes normais já valem para ela.</p>
        <Link href={`/app/agenda?d=${a.data}`} className="btn-link mt-2 inline-flex text-caption">Ver na agenda</Link>
      </section>
    );
  }

  if (estado === "descartada") {
    return (
      <section className="card border-line bg-sunken p-4 text-small" aria-labelledby={hId}>
        <p id={hId} className="text-ui text-ink-2">Audiência sugerida descartada <span className="tabular-nums">({dataLonga(a.data)}{a.hora ? ` às ${a.hora}` : ""})</span></p>
        {msg && <p role="status" className={`mt-1 ${msg.tom === "erro" ? "text-danger" : "text-ink-2"}`}>{msg.texto}</p>}
        {podeDecidir && (
          <button type="button" className="btn-link mt-2 inline-flex items-center gap-1 text-caption" onClick={restaurar} disabled={pend}>
            <Undo2 size={13} aria-hidden />Desfazer
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="card dashed-pending p-4 text-small" aria-labelledby={hId} data-audiencia-sugerida>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow flex items-center gap-1.5"><CalendarClock size={13} aria-hidden />Sugerida · confirme na agenda</p>
        <span className="badge border-line text-muted">{a.origem === "ia" ? "Lida pela IA" : "Lida no texto"}</span>
      </div>
      <h3 id={hId} className="mt-2 text-ui text-ink">{a.tipo}</h3>
      <p className="mt-1 text-title-3 tabular-nums text-ink">{dataLonga(a.data)}{a.hora ? ` às ${a.hora}` : <span className="text-small text-warn"> · hora não informada</span>}</p>
      <dl className="mt-2 space-y-1 text-ink-2">
        {a.modalidade && <div className="flex gap-1.5"><dt className="sr-only">Modalidade</dt><dd className="flex items-center gap-1.5">{a.modalidade === "presencial" ? <MapPin size={13} aria-hidden /> : <Video size={13} aria-hidden />}{MODALIDADE_ROTULO[a.modalidade]}</dd></div>}
        {a.link && <div className="flex min-w-0 gap-1.5"><dt className="sr-only">Link da sala</dt><dd className="min-w-0"><a href={a.link} target="_blank" rel="noopener noreferrer" className="btn-link inline-flex max-w-full items-center gap-1 break-all"><ExternalLink size={13} aria-hidden className="shrink-0" />{a.link.replace(/^https?:\/\//, "").slice(0, 60)}</a></dd></div>}
        {a.local && <div className="flex gap-1.5"><dt className="sr-only">Local</dt><dd className="flex items-start gap-1.5"><MapPin size={13} aria-hidden className="mt-0.5 shrink-0" />{a.local}</dd></div>}
        {(a.numero || naAgenda) && <div><dt className="sr-only">Processo</dt><dd>{a.numero ? <>Processo <span className="text-data text-ink">{a.numero}</span></> : "Processo não identificado"}</dd></div>}
        {a.partes.length > 0 && <div className="flex gap-1.5"><dt className="sr-only">Partes</dt><dd className="flex items-start gap-1.5"><Users size={13} aria-hidden className="mt-0.5 shrink-0" />{a.partes.slice(0, 4).join("; ")}{a.partes.length > 4 ? ` e mais ${a.partes.length - 4}` : ""}</dd></div>}
      </dl>
      {a.trecho && <blockquote className="mt-2 border-l-2 border-warn pl-3 font-serif text-[0.875rem] italic leading-relaxed text-ink-2">“{a.trecho}”</blockquote>}
      {!a.processoId && (
        <p className="mt-2 rounded-lg border border-warn/40 bg-warn-50 px-3 py-2 text-ink-2">
          Audiência precisa de um processo cadastrado.{" "}
          {naAgenda ? <Link href={`/app/publicacoes/${a.publicacaoId}`} className="btn-link">Abrir a publicação para cadastrar</Link> : "Cadastre o processo acima e confirme depois."}
        </p>
      )}
      {naAgenda && <p className="mt-2"><Link href={`/app/publicacoes/${a.publicacaoId}`} className="btn-link text-caption">Ver a publicação{a.publicacaoTitulo ? `: ${a.publicacaoTitulo.slice(0, 60)}` : ""}</Link></p>}
      {msg && <p role={msg.tom === "erro" ? "alert" : "status"} className={`mt-2 ${msg.tom === "erro" ? "text-danger" : "text-ink-2"}`}>{msg.texto}</p>}
      {podeDecidir ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button type="button" className="btn-primary min-h-11 sm:min-h-0" onClick={() => setConfirmando(true)} disabled={pend || !a.processoId} aria-haspopup="dialog">
            <CalendarCheck size={15} aria-hidden />Confirmar na agenda
          </button>
          <button type="button" className="btn-ghost min-h-11 sm:min-h-0" onClick={descartar} disabled={pend}>
            {pend ? <LoaderCircle size={15} aria-hidden className="animate-spin" /> : <X size={15} aria-hidden />}Descartar
          </button>
        </div>
      ) : <p className="mt-2 text-caption text-muted">Quem edita a agenda confirma ou descarta esta sugestão.</p>}
      <p className="mt-2 text-caption text-muted">Sem lembretes até alguém confirmar.</p>
      {confirmando && (
        <ConfirmarDialogo a={a} tituloInicial={titulo} onClose={() => setConfirmando(false)}
          onOk={() => { setConfirmando(false); setEstado("confirmada"); router.refresh(); }} />
      )}
    </section>
  );
}

function ConfirmarDialogo({ a, tituloInicial, onClose, onOk }: { a: AudienciaCartaoDados; tituloInicial: string; onClose: () => void; onOk: () => void }) {
  const uid = useId();
  const [titulo, setTitulo] = useState(tituloInicial);
  const [data, setData] = useState(a.data);
  const [hora, setHora] = useState(a.hora ?? "");
  const [modalidade, setModalidade] = useState<string>(a.modalidade ?? "");
  const [link, setLink] = useState(a.link ?? "");
  const [local, setLocal] = useState(a.local ?? "");
  const [erro, setErro] = useState<{ texto: string; campo?: string } | null>(null);
  const [pend, start] = useTransition();

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    start(async () => {
      const r = await confirmarAudienciaSugeridaAction(a.id, {
        titulo, data, hora, modalidade: isModalidade(modalidade) ? modalidade : "", link: link.trim(), local: local.trim(),
      });
      if (!r.ok) return setErro({ texto: r.error, campo: r.field });
      onOk();
    });
  };
  const erroDe = (c: string) => (erro?.campo === c ? erro.texto : null);
  const desc = (c: string) => (erro?.campo === c ? `${uid}-e-${c}` : undefined);

  return (
    <Modal titulo="Confirmar audiência na agenda" largura="max-w-lg" onClose={onClose}
      sub="Confira com o texto da intimação. O compromisso entra na agenda já confirmado, com os lembretes normais.">
      <form onSubmit={enviar} noValidate className="space-y-4">
        <div>
          <label htmlFor={`${uid}-t`} className="label">Título</label>
          <input id={`${uid}-t`} className="input w-full" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} required
            aria-invalid={!!erroDe("titulo")} aria-describedby={desc("titulo")} />
          {erroDe("titulo") && <p id={desc("titulo")} role="alert" className="mt-1 text-small text-danger">{erroDe("titulo")}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${uid}-d`} className="label">Data</label>
            <input id={`${uid}-d`} type="date" className="input w-full" value={data} onChange={(e) => setData(e.target.value)} required
              aria-invalid={!!erroDe("data")} aria-describedby={desc("data")} />
            {erroDe("data") && <p id={desc("data")} role="alert" className="mt-1 text-small text-danger">{erroDe("data")}</p>}
          </div>
          <div>
            <label htmlFor={`${uid}-h`} className="label">Hora <span className="font-normal text-muted">(opcional)</span></label>
            <input id={`${uid}-h`} type="time" className="input w-full" value={hora} onChange={(e) => setHora(e.target.value)}
              aria-invalid={!!erroDe("hora")} aria-describedby={desc("hora")} />
            {erroDe("hora") && <p id={desc("hora")} role="alert" className="mt-1 text-small text-danger">{erroDe("hora")}</p>}
          </div>
        </div>
        <div>
          <label htmlFor={`${uid}-m`} className="label">Modalidade</label>
          <select id={`${uid}-m`} className="input w-full" value={modalidade} onChange={(e) => setModalidade(e.target.value)}>
            <option value="">Não informada</option>
            {(Object.keys(MODALIDADE_ROTULO) as Modalidade[]).map((m) => <option key={m} value={m}>{MODALIDADE_ROTULO[m]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-l`} className="label">Link da sala <span className="font-normal text-muted">(opcional)</span></label>
          <input id={`${uid}-l`} type="url" inputMode="url" className="input w-full" value={link} onChange={(e) => setLink(e.target.value)} maxLength={500}
            placeholder="https://" aria-invalid={!!erroDe("link")} aria-describedby={desc("link")} />
          {erroDe("link") && <p id={desc("link")} role="alert" className="mt-1 text-small text-danger">{erroDe("link")}</p>}
        </div>
        <div>
          <label htmlFor={`${uid}-lo`} className="label">Local <span className="font-normal text-muted">(opcional)</span></label>
          <input id={`${uid}-lo`} className="input w-full" value={local} onChange={(e) => setLocal(e.target.value)} maxLength={300}
            aria-invalid={!!erroDe("local")} aria-describedby={desc("local")} />
          {erroDe("local") && <p id={desc("local")} role="alert" className="mt-1 text-small text-danger">{erroDe("local")}</p>}
        </div>
        {erro && (!erro.campo || !["titulo", "data", "hora", "link", "local"].includes(erro.campo)) && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger-50 px-3 py-2 text-small text-danger">{erro.texto}</p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-ghost min-h-11 sm:min-h-0" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn-primary min-h-11 sm:min-h-0" disabled={pend} aria-busy={pend}>
            {pend ? <LoaderCircle size={15} aria-hidden className="animate-spin" /> : <CalendarCheck size={15} aria-hidden />}Confirmar na agenda
          </button>
        </div>
      </form>
    </Modal>
  );
}
