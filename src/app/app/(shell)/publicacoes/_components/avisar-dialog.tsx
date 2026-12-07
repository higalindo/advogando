"use client";
import { useId, useState } from "react";
import Link from "@/components/link";
import { MessageCircle, TriangleAlert } from "lucide-react";
import { Modal } from "./modal";

export type AvisoCliente =
  | { tipo: "sem_cliente"; processoId: string | null }
  | { tipo: "sem_telefone"; cliente: string; clienteId: string }
  | { tipo: "sem_acesso" }
  | { tipo: "canal_bloqueado"; cliente: string; clienteId: string }
  | { tipo: "ok"; cliente: string; telefone: string; mensagem: string };

/**
 * "Avisar o cliente": mostra o que falta (cliente ligado ou telefone) ou a mensagem pronta para o WhatsApp.
 * Você revisa o texto e envia pelo seu próprio WhatsApp; nada sai do Advogando.
 */
export function AvisarDialog({ aviso, onClose }: { aviso: AvisoCliente; onClose: () => void }) {
  const uid = useId();
  const [msg, setMsg] = useState(aviso.tipo === "ok" ? aviso.mensagem : "");
  const nome = aviso.tipo === "ok" || aviso.tipo === "sem_telefone" || aviso.tipo === "canal_bloqueado" ? aviso.cliente : "o cliente";
  const alerta = (titulo: string, texto: string) => (
    <div role="note" className="flex gap-3 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink">
      <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" />
      <div><p className="text-ui">{titulo}</p><p className="mt-0.5 text-ink-2">{texto}</p></div>
    </div>
  );

  return (
    <Modal titulo={`Avisar ${nome}`} onClose={onClose}>
      {aviso.tipo === "sem_cliente" && (
        <>
          {alerta("Não há cliente ligado a isto", "Ligue o processo a um cliente para avisá-lo por aqui.")}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
            {aviso.processoId && <Link href={`/app/processos/${aviso.processoId}`} className="btn-primary">Abrir o processo</Link>}
          </div>
        </>
      )}
      {aviso.tipo === "sem_acesso" && (
        <>
          {alerta("Sem acesso aos clientes", "Sua função não vê os dados dos clientes. Peça a um(a) sócio(a) para avisar.")}
          <div className="mt-4 flex justify-end"><button type="button" className="btn-ghost" onClick={onClose}>Fechar</button></div>
        </>
      )}
      {aviso.tipo === "sem_telefone" && (
        <>
          {alerta("O cliente não tem telefone cadastrado", "Para abrir o WhatsApp, cadastre o celular do cliente.")}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
            <Link href={`/app/clientes/${aviso.clienteId}`} className="btn-primary">Abrir o cliente</Link>
          </div>
        </>
      )}
      {aviso.tipo === "canal_bloqueado" && (
        <>
          {alerta("O cliente bloqueou o contato por WhatsApp", "Pela LGPD, este canal está bloqueado (ou o cliente pediu para não ser contatado). Veja na aba Privacidade do cliente.")}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
            <Link href={`/app/clientes/${aviso.clienteId}`} className="btn-primary">Abrir o cliente</Link>
          </div>
        </>
      )}
      {aviso.tipo === "ok" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const d = aviso.telefone;
          window.open(`https://wa.me/${d}?text=${encodeURIComponent(msg.trim())}`, "_blank", "noopener,noreferrer");
          onClose();
        }}>
          <label className="label" htmlFor={`${uid}-msg`}>Mensagem</label>
          <textarea id={`${uid}-msg`} data-autofocus rows={5} maxLength={1500} className="input" value={msg} onChange={(e) => setMsg(e.target.value)} aria-describedby={`${uid}-h`} />
          <p id={`${uid}-h`} className="hint">Revise antes de enviar. O WhatsApp abre numa nova aba, com o texto pronto.</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={!msg.trim()}><MessageCircle size={16} aria-hidden />Abrir o WhatsApp</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
