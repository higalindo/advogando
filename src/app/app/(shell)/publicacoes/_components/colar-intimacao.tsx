"use client";
/**
 * "Colar intimação" (item 2.1): para a intimação que chegou fora do DJEN (PJe, eproc, e-SAJ, Domicílio…).
 * A pessoa cola o texto ou envia o PDF, diz a data da ciência (ou da publicação no Diário) e de onde veio.
 * A IA lê número, tribunal, partes e tipo de ato; o prazo entra como SUGERIDO, com a conta explicada.
 * O envio vai para /api/intimacao-externa (rota, não server action: o PDF pode passar de 1 MB).
 */
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { ClipboardPaste, FileText, LoaderCircle } from "lucide-react";
import { Modal } from "./modal";
import { mostrarToast } from "./toast";
import { maskCNJInput } from "@/lib/cnj";
import { FONTES_EXTERNAS, MODOS_DATA, PDF_MAX_BYTES, TEXTO_MAX, TEXTO_MIN, lerEnvioDaExtensao, type ModoData } from "@/lib/intimacao-externa";

/** Hoje em Brasília (AAAA-MM-DD). */
function hojeBrasilia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

type Resposta =
  | { ok: true; id: string; duplicada: boolean; ia: "ok" | "desligada" | "falhou" | "orcamento"; prazo: { dataFim: string } | null; numero: string | null; processoCadastrado: boolean; audiencia: boolean; auto?: boolean; parecida?: { id: string; data: string } | null }
  | { ok: false; error: string; field?: string };

const dmy = (iso: string) => iso.split("-").reverse().join("/");

/**
 * `daExtensao` (?colar=extensao): a extensão do Chrome trouxe a intimação do site do tribunal. O diálogo pede a
 * intimação à ponte da extensão (extensao/ponte.js) por postMessage e preenche os campos; a pessoa confere a data
 * e inclui. Nada é gravado sem o clique em "Incluir na caixa".
 */
export function ColarIntimacaoBotao({ abrirAoCarregar = false, daExtensao = false }: { abrirAoCarregar?: boolean; daExtensao?: boolean }) {
  const [aberto, setAberto] = useState(false);
  // Guarda o modo extensão do primeiro render: o router.replace abaixo tira ?colar da URL e a prop viraria false.
  const [extensao] = useState(daExtensao);
  const router = useRouter();
  // ?colar=1 (atalho do "+ Novo"): abre já com o diálogo e limpa o parâmetro
  useEffect(() => {
    if (!abrirAoCarregar) return;
    setAberto(true);
    const q = new URLSearchParams(window.location.search);
    if (q.has("colar")) {
      q.delete("colar");
      router.replace(`/app/publicacoes${q.size ? `?${q.toString()}` : ""}`, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirAoCarregar]);
  return (
    <>
      <button type="button" className="btn-ghost py-2" onClick={() => setAberto(true)} aria-haspopup="dialog">
        <ClipboardPaste size={16} aria-hidden />Colar intimação
      </button>
      {aberto && <ColarIntimacaoDialogo daExtensao={extensao} onClose={() => setAberto(false)} />}
    </>
  );
}

export function ColarIntimacaoDialogo({ onClose, daExtensao = false }: { onClose: () => void; daExtensao?: boolean }) {
  const uid = useId();
  const router = useRouter();
  const hoje = hojeBrasilia();
  const [aba, setAba] = useState<"texto" | "pdf">("texto");
  const [texto, setTexto] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [fonte, setFonte] = useState<string>("pje");
  const [modo, setModo] = useState<ModoData>("ciencia");
  const [data, setData] = useState(hoje);
  const [numero, setNumero] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; campo?: string } | null>(null);
  const inputArquivo = useRef<HTMLInputElement>(null);
  /** Aviso sobre o que veio da extensão (ou por que não veio). */
  const [avisoExt, setAvisoExt] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);
  const [pdfDaExtensao, setPdfDaExtensao] = useState(false);
  const recebido = useRef(false);

  // Extensão do Chrome: avisa a ponte que o diálogo está pronto e preenche com o que ela mandar.
  useEffect(() => {
    if (!daExtensao) return;
    const origem = window.location.origin;
    const ouvir = (ev: MessageEvent) => {
      if (ev.source !== window || ev.origin !== origem) return;
      const d = ev.data as { origem?: unknown; tipo?: unknown; dados?: unknown } | null;
      if (!d || typeof d !== "object" || d.origem !== "advogando-extensao" || d.tipo !== "extensao:intimacao") return;
      if (recebido.current) return; // já preencheu: uma resposta a mais (remontagem, 2ª aba) não apaga nada
      const env = lerEnvioDaExtensao(d.dados);
      if (!env) {
        // Pode ser só a resposta vazia de uma remontagem; se a intimação chegar depois, ela substitui este aviso.
        setAvisoExt({ tom: "erro", texto: "A extensão não trouxe nenhuma intimação: ela vale por 10 minutos e é usada uma vez. Selecione de novo no site do tribunal ou cole aqui." });
        return;
      }
      recebido.current = true;
      setErro(null);
      setFonte(env.fonte);
      setModo(env.fonte === "diario" ? "diario" : "ciencia");
      if (env.numero) setNumero(maskCNJInput(env.numero));
      if (env.tipo === "texto") {
        setAba("texto");
        setTexto(env.texto);
      } else {
        setAba("pdf");
        setArquivo(new File([env.pdf.bytes as BlobPart], env.pdf.nome, { type: "application/pdf" }));
        setPdfDaExtensao(true);
      }
      const de = env.pagina ? ` de ${env.pagina}` : "";
      setAvisoExt({ tom: "ok", texto: `Intimação trazida pela extensão${de}. Confira a data da ciência (ou da publicação no Diário): a contagem parte dela.` });
    };
    window.addEventListener("message", ouvir);
    window.postMessage({ origem: "advogando-painel", tipo: "extensao:pronto" }, origem);
    const semResposta = window.setTimeout(() => {
      if (!recebido.current && !document.documentElement.dataset.advogandoExtensao) {
        // Sem a marca que a ponte põe no <html>: a extensão não está instalada (ou está desativada).
        setAvisoExt({ tom: "erro", texto: "Não encontramos a extensão do Advogando neste navegador. Cole o texto ou envie o PDF da intimação." });
      }
    }, 4000);
    return () => { window.removeEventListener("message", ouvir); window.clearTimeout(semResposta); };
  }, [daExtensao]);

  const ajudaModo = MODOS_DATA.find((m) => m.v === modo)?.ajuda;
  const erroDe = (campo: string) => (erro?.campo === campo ? erro.texto : null);
  const idErro = (campo: string) => (erro?.campo === campo ? `${uid}-erro-${campo}` : undefined);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setErro(null);
    if (aba === "texto" && texto.trim().length < TEXTO_MIN) return setErro({ texto: `Cole o texto completo da intimação (pelo menos ${TEXTO_MIN} caracteres).`, campo: "texto" });
    if (aba === "pdf" && !arquivo) return setErro({ texto: "Escolha o PDF da intimação.", campo: "arquivo" });
    if (aba === "pdf" && arquivo && arquivo.size > PDF_MAX_BYTES) return setErro({ texto: "O PDF passa de 4 MB. Envie só a intimação ou cole o texto.", campo: "arquivo" });
    if (!data) return setErro({ texto: "Informe a data.", campo: "data" });
    if (data > hoje) return setErro({ texto: "A data não pode ser no futuro.", campo: "data" });

    const fd = new FormData();
    fd.set("fonte", fonte);
    fd.set("modo", modo);
    fd.set("data", data);
    if (numero.trim()) fd.set("numero", numero.trim());
    if (aba === "pdf" && arquivo) fd.set("arquivo", arquivo);
    else fd.set("texto", texto);

    setEnviando(true);
    try {
      const res = await fetch("/api/intimacao-externa", { method: "POST", body: fd, credentials: "same-origin" });
      const r = (await res.json().catch(() => null)) as Resposta | null;
      if (!r) return setErro({ texto: "Não foi possível enviar agora. Tente de novo." });
      if (!r.ok) return setErro({ texto: r.error, campo: r.field });
      onClose();
      if (r.duplicada) {
        mostrarToast({ texto: "Esta intimação já estava na caixa. Abrimos a que já existe." });
      } else {
        const partes = [
          r.auto ? "Prazo agendado automaticamente na Agenda. Revise no Hoje"
            : r.prazo ? `Prazo sugerido para ${dmy(r.prazo.dataFim)}` : "Sem prazo sugerido: confira e lance à mão se houver",
          r.ia === "falhou" || r.ia === "orcamento" ? "a leitura automática não funcionou agora, confira os dados" : null,
          r.ia === "desligada" ? "leitura por IA desligada no escritório" : null,
          r.numero && !r.processoCadastrado ? `o processo ${r.numero} não está cadastrado` : null,
          r.audiencia ? "há audiência sugerida para a agenda" : null,
          r.parecida ? `atenção: pode ser a mesma intimação que chegou pelo DJEN em ${dmy(r.parecida.data)}; confira antes de confirmar o prazo` : null,
        ].filter(Boolean);
        mostrarToast({ texto: `Intimação incluída na caixa. ${partes.join("; ")}.` });
      }
      router.push(`/app/publicacoes/${r.id}`);
      router.refresh();
    } catch {
      setErro({ texto: "Sem conexão. Confira a internet e tente de novo." });
    } finally {
      setEnviando(false);
    }
  }

  const abaBtn = (v: "texto" | "pdf", rotulo: string, Icone: typeof ClipboardPaste) => (
    <button type="button" role="tab" id={`${uid}-tab-${v}`} aria-selected={aba === v} aria-controls={`${uid}-painel`}
      tabIndex={aba === v ? 0 : -1}
      onClick={() => { setAba(v); setErro(null); }}
      onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); const o = v === "texto" ? "pdf" : "texto"; setAba(o); document.getElementById(`${uid}-tab-${o}`)?.focus(); } }}
      className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-small font-medium sm:min-h-9 ${aba === v ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
      <Icone size={15} aria-hidden />{rotulo}
    </button>
  );

  return (
    <Modal titulo="Colar intimação" largura="max-w-xl" onClose={onClose}
      sub="Para a intimação que chegou fora do DJEN (PJe, eproc, e-SAJ, Domicílio…). O prazo entra como sugerido, para alguém confirmar.">
      <form onSubmit={enviar} noValidate className="space-y-4">
        {avisoExt && (
          <p role="status" className={`rounded-xl border px-3 py-2 text-small ${avisoExt.tom === "ok" ? "border-brand/30 bg-brand-50 text-ink" : "border-warn/30 bg-warn-50 text-ink"}`}>{avisoExt.texto}</p>
        )}
        <div role="tablist" aria-label="Como enviar a intimação" className="flex gap-1 rounded-xl bg-sunken p-1">
          {abaBtn("texto", "Colar texto", ClipboardPaste)}
          {abaBtn("pdf", "Enviar PDF", FileText)}
        </div>

        <div id={`${uid}-painel`} role="tabpanel" aria-labelledby={`${uid}-tab-${aba}`}>
          {aba === "texto" ? (
            <div>
              <label htmlFor={`${uid}-texto`} className="label">Texto da intimação</label>
              <textarea id={`${uid}-texto`} data-autofocus className="input min-h-40 w-full font-mono text-[0.8125rem] leading-5" value={texto}
                onChange={(e) => setTexto(e.target.value)} maxLength={TEXTO_MAX} required
                placeholder="Copie no sistema do tribunal e cole aqui o inteiro teor da intimação."
                aria-invalid={!!erroDe("texto")} aria-describedby={idErro("texto") ?? `${uid}-texto-dica`} />
              <p id={`${uid}-texto-dica`} className="hint mt-1">Cole o inteiro teor: cabeçalho, número do processo e o despacho ou a decisão.</p>
              {erroDe("texto") && <p id={idErro("texto")} role="alert" className="mt-1 text-small text-danger">{erroDe("texto")}</p>}
            </div>
          ) : (
            <div>
              <label htmlFor={`${uid}-arquivo`} className="label">PDF da intimação</label>
              <input ref={inputArquivo} id={`${uid}-arquivo`} type="file" accept="application/pdf,.pdf" className="input w-full py-2"
                onChange={(e) => { setArquivo(e.target.files?.[0] ?? null); setPdfDaExtensao(false); }}
                aria-invalid={!!erroDe("arquivo")} aria-describedby={idErro("arquivo") ?? `${uid}-arquivo-dica`} />
              {pdfDaExtensao && arquivo && <p className="mt-1 text-small text-ink">Arquivo da extensão: <span className="font-medium">{arquivo.name}</span> ({Math.max(1, Math.round(arquivo.size / 1024))} KB)</p>}
              <p id={`${uid}-arquivo-dica`} className="hint mt-1">Até 4 MB. O PDF precisa ter texto selecionável; se for imagem (digitalizado), cole o texto.</p>
              {erroDe("arquivo") && <p id={idErro("arquivo")} role="alert" className="mt-1 text-small text-danger">{erroDe("arquivo")}</p>}
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-fonte`} className="label">De onde veio</label>
            <select id={`${uid}-fonte`} className="input w-full" value={fonte} onChange={(e) => setFonte(e.target.value)}
              aria-invalid={!!erroDe("fonte")} aria-describedby={idErro("fonte")}>
              {FONTES_EXTERNAS.map((f) => <option key={f.v} value={f.v}>{f.label}</option>)}
            </select>
            {erroDe("fonte") && <p id={idErro("fonte")} role="alert" className="mt-1 text-small text-danger">{erroDe("fonte")}</p>}
          </div>
          <div>
            <label htmlFor={`${uid}-numero`} className="label">Número do processo <span className="font-normal text-muted">(opcional)</span></label>
            <input id={`${uid}-numero`} className="input w-full font-mono tabular-nums" inputMode="numeric" autoComplete="off"
              value={numero} onChange={(e) => setNumero(maskCNJInput(e.target.value))} placeholder="0000000-00.0000.0.00.0000"
              aria-invalid={!!erroDe("numero")} aria-describedby={idErro("numero") ?? `${uid}-numero-dica`} />
            <p id={`${uid}-numero-dica`} className="hint mt-1">Em branco, lemos do texto.</p>
            {erroDe("numero") && <p id={idErro("numero")} role="alert" className="mt-1 text-small text-danger">{erroDe("numero")}</p>}
          </div>
        </div>

        <fieldset aria-describedby={`${uid}-modo-dica`}>
          <legend className="label">Como a intimação chegou</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {MODOS_DATA.map((m) => (
              <label key={m.v} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-small ${modo === m.v ? "border-brand bg-brand-50 text-ink" : "border-line text-ink-2"}`}>
                <input type="radio" name={`${uid}-modo`} value={m.v} checked={modo === m.v} onChange={() => setModo(m.v)} />
                {m.label}
              </label>
            ))}
          </div>
          <p id={`${uid}-modo-dica`} className="hint mt-1">{ajudaModo}</p>
        </fieldset>

        <div>
          <label htmlFor={`${uid}-data`} className="label">{modo === "ciencia" ? "Data da ciência" : "Data da disponibilização no Diário"} <span aria-hidden className="text-danger">*</span></label>
          <input id={`${uid}-data`} type="date" className="input w-full sm:w-56" value={data} max={hoje} required
            onChange={(e) => setData(e.target.value)} aria-invalid={!!erroDe("data")} aria-describedby={idErro("data") ?? `${uid}-data-dica`} />
          <p id={`${uid}-data-dica`} className="hint mt-1">Confira no sistema do tribunal. A contagem parte desta data.</p>
          {erroDe("data") && <p id={idErro("data")} role="alert" className="mt-1 text-small text-danger">{erroDe("data")}</p>}
        </div>

        {erro && !erro.campo && <p role="alert" className="rounded-xl border border-danger/30 bg-danger-50 px-3 py-2 text-small text-danger">{erro.texto}</p>}

        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" className="btn-ghost min-h-11 sm:min-h-0" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn-primary min-h-11 sm:min-h-0" disabled={enviando} aria-busy={enviando}>
            {enviando ? <><LoaderCircle size={16} aria-hidden className="animate-spin" />Lendo a intimação…</> : "Incluir na caixa"}
          </button>
        </div>
        <p className="text-caption text-muted">A leitura automática só sugere. Confira número, data e prazo antes de confirmar.</p>
      </form>
    </Modal>
  );
}
