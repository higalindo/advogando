"use client";
import Link from "@/components/link";
import { useState, useTransition } from "react";
import { Copy, Mail, MessageCircle, Send } from "lucide-react";
import { logContactAction } from "@/app/app/_actions/financeiro";
import { FinDialog } from "./dialog";
import { CANAL_CONTATO } from "./money";
import { PixDiretoAviso } from "./pix-aviso";

async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

/** Telefone para o wa.me: só dígitos, com 55 na frente quando vier só DDD + número. */
function waNumber(phone: string | null | undefined) {
  const d = String(phone ?? "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return d;
  return null;
}

/**
 * Cobrança em um clique: mensagem pronta (editável) com Pix copia e cola,
 * envio por WhatsApp ou e-mail e registro do contato. Nada é enviado sozinho.
 */
export function CobrancaButton({ entryId, clientName, phone, email, message, pix, subject, lastContact, settingsHref }: {
  entryId: string;
  clientName: string | null;
  phone: string | null;
  email: string | null;
  message: string;
  pix: string | null;
  subject: string;
  lastContact: string | null;
  settingsHref?: string | null;
}) {
  return (
    <FinDialog trigger={<><Send size={12} aria-hidden className="shrink-0" />Cobrar</>} title={`Cobrar ${clientName ?? "cliente"}`} wide>
      {() => <CobrancaBody entryId={entryId} phone={phone} email={email} message={message} pix={pix} subject={subject} lastContact={lastContact} settingsHref={settingsHref} />}
    </FinDialog>
  );
}

/**
 * Conteúdo do diálogo Cobrar. Fica num componente próprio: o diálogo desmonta ao fechar,
 * então o aviso ("Contato registrado.", "Mensagem copiada.") não reaparece ao abrir de novo.
 */
function CobrancaBody({ entryId, phone, email, message, pix, subject, lastContact, settingsHref }: {
  entryId: string;
  phone: string | null;
  email: string | null;
  message: string;
  pix: string | null;
  subject: string;
  lastContact: string | null;
  settingsHref?: string | null;
}) {
  const [texto, setTexto] = useState(message);
  const [aviso, setAviso] = useState<string | null>(null);
  const [canal, setCanal] = useState("whatsapp");
  const [nota, setNota] = useState("");
  const [pending, start] = useTransition();
  const wa = waNumber(phone);

  const registrar = (c: string) => start(async () => {
    const r = await logContactAction(entryId, c, nota);
    setAviso(r.ok ? "Contato registrado." : r.error);
    if (r.ok) setNota("");
  });

  return (
    <div className="space-y-4">
      {lastContact && <p className="hint">Último contato registrado: {lastContact}</p>}
      <label className="block text-sm">Mensagem
        <textarea className="input mt-1 min-h-40 font-sans" value={texto} onChange={(e) => setTexto(e.target.value)} />
      </label>
      {!pix && (
        <p className="text-sm text-ink-2">
          Sem chave Pix configurada.{" "}
          {settingsHref ? <Link href={settingsHref} className="btn-link">Configurar Pix</Link> : "Peça a um(a) sócio(a) para configurar."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost text-sm" onClick={async () => setAviso((await copiar(texto)) ? "Mensagem copiada." : "Não foi possível copiar. Selecione o texto.")}>
          <Copy size={14} aria-hidden className="shrink-0" />Copiar mensagem
        </button>
        {pix && (
          <button type="button" className="btn-ghost text-sm" onClick={async () => setAviso((await copiar(pix)) ? "Pix copia e cola copiado." : "Não foi possível copiar.")}>
            <Copy size={14} aria-hidden className="shrink-0" />Copiar só o Pix
          </button>
        )}
        {wa ? (
          <a className="btn-ghost text-sm" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${wa}?text=${encodeURIComponent(texto)}`}
            onClick={() => setCanal("whatsapp")}>
            <MessageCircle size={14} aria-hidden className="shrink-0" />Abrir no WhatsApp
          </a>
        ) : <span className="hint self-center">Cliente sem celular cadastrado.</span>}
        {email && (
          <a className="btn-ghost text-sm" href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(texto)}`}
            onClick={() => setCanal("email")}>
            <Mail size={14} aria-hidden className="shrink-0" />Enviar por e-mail
          </a>
        )}
      </div>
      {/* Sem Pix, o aviso acima já orienta (e respeita quem pode configurar) */}
      {pix && <PixDiretoAviso configurado compacto />}
      <fieldset className="border-t border-line pt-3 [&>legend+*]:clear-both">
        <legend className="float-left w-full eyebrow mb-2">Registrar contato</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto] [&>*]:min-w-0">
          <label className="sr-only" htmlFor={`canal-${entryId}`}>Canal</label>
          <select id={`canal-${entryId}`} className="input" value={canal} onChange={(e) => setCanal(e.target.value)}>
            {Object.entries(CANAL_CONTATO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label className="sr-only" htmlFor={`nota-${entryId}`}>Anotação</label>
          <input id={`nota-${entryId}`} className="input" maxLength={500} placeholder="Ex.: prometeu pagar sexta" value={nota} onChange={(e) => setNota(e.target.value)} />
          <button type="button" className="btn-primary" disabled={pending} onClick={() => registrar(canal)}>{pending ? "Salvando…" : "Registrar"}</button>
        </div>
      </fieldset>
      <p role="status" aria-live="polite" className="text-sm text-brand">{aviso ?? ""}</p>
    </div>
  );
}
