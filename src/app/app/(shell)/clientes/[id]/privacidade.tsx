"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { confirmar } from "@/components/app/confirmar";
import { Download, ShieldAlert } from "lucide-react";
import { anonymizeClientV2, setChannelBlockV2 } from "../../../_actions/clientes";
import type { Bloqueios, CanalLgpd } from "../regras";
import { DeleteClientButton } from "./editor";

const dataBR = (ts: string) => (ts ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ts)) : "");
const BASE_CONTRATO = "Execução de contrato (LGPD, art. 7º, V)";

/** Um canal de contato: base legal, situação e o registro de que o titular pediu para parar. */
function LinhaCanal({ clientId, canal, rotulo, temDado, semDado, bloqueio, podeEditar }: {
  clientId: string; canal: CanalLgpd; rotulo: string; temDado: boolean; semDado: string;
  bloqueio: Bloqueios[CanalLgpd]; podeEditar: boolean;
}) {
  const router = useRouter();
  const [abrir, setAbrir] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const agir = (bloquear: boolean) => {
    setErro(null);
    start(async () => {
      const r = await setChannelBlockV2(clientId, canal, bloquear, motivo).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
      if (!r.ok) { setErro(r.error); return; }
      setAbrir(false); setMotivo("");
      router.refresh();
    });
  };
  const selo = bloqueio
    ? <span className="badge border-danger/30 bg-danger-50 text-danger-700">Bloqueado</span>
    : !temDado ? <span className="badge border-line bg-sunken text-ink-2">{semDado}</span>
    : <span className="badge border-success/40 bg-success-50 text-success-700">Liberado</span>;
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-ui font-semibold text-ink">Contato por {rotulo}</p>
          <p className="text-small text-ink-2">{BASE_CONTRATO}</p>
          {bloqueio ? (
            <p className="mt-1 text-small text-danger-700">O titular pediu para não ser contatado por {rotulo.toLowerCase()}{bloqueio.em ? <> desde <span className="font-mono tabular-nums">{dataBR(bloqueio.em)}</span></> : null}{bloqueio.motivo ? <>: “{bloqueio.motivo}”</> : "."}</p>
          ) : !temDado ? <p className="mt-1 text-small text-muted">{semDado === "Sem telefone" ? "Sem telefone cadastrado." : "Sem e-mail cadastrado."}</p> : null}
        </div>
        {selo}
      </div>
      {podeEditar && (bloqueio || temDado) && (
        <div className="mt-2">
          {bloqueio ? (
            <button type="button" className="btn-link text-small" disabled={pending} onClick={async () => { if (await confirmar(`Liberar de novo o contato por ${rotulo.toLowerCase()}? Faça isso só se o titular autorizou outra vez.`)) agir(false); }}>
              {pending ? "Salvando…" : "Liberar o canal"}
            </button>
          ) : abrir ? (
            <form className="mt-1 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); agir(true); }}>
              <label className="min-w-0 flex-1 basis-60 text-sm text-ink" htmlFor={`${uid}-m`}>Motivo ou como pediu (opcional)
                <input id={`${uid}-m`} className="input mt-1" maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Pediu por telefone em 10/12" autoFocus />
              </label>
              <button className="btn-ghost border-danger/60 text-danger hover:bg-danger-50" disabled={pending}>{pending ? "Salvando…" : `Bloquear ${rotulo}`}</button>
              <button type="button" className="btn-link" onClick={() => setAbrir(false)}>Cancelar</button>
            </form>
          ) : (
            <button type="button" className="btn-link text-small" onClick={() => setAbrir(true)}>O titular parou de autorizar este canal</button>
          )}
          {erro && <p role="alert" className="mt-1 text-small text-danger">{erro}</p>}
        </div>
      )}
    </li>
  );
}

/** Aba Privacidade (LGPD): bases legais por finalidade, bloqueio por canal e direitos do titular. */
export function Privacidade({ clientId, nome, temTelefone, temEmail, bloqueios, podeEditar, podeExportar, podeAnonimizar, podeExcluir, processosLigados, anonimizadoEm, indisponivel, avisoExportar }: {
  clientId: string; nome: string; temTelefone: boolean; temEmail: boolean; bloqueios: Bloqueios;
  /** Registrar/liberar canal (cliente.consentimento). */
  podeEditar: boolean; podeExportar: boolean; podeAnonimizar: boolean; podeExcluir: boolean; processosLigados: number;
  anonimizadoEm: string | null; indisponivel: boolean; avisoExportar?: string | null;
}) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const bloqAnon = processosLigados > 0;

  return (
    <div className="space-y-6">
      <section aria-labelledby={`${uid}-t`}>
        <h2 id={`${uid}-t`} className="text-overline text-ink-2">Privacidade (LGPD)</h2>
        <p className="mt-1 max-w-[70ch] font-voice text-[1.0625rem] leading-6">Telefone e e-mail que o cliente deu servem para tratar do caso dele. Se ele pedir para parar, registre aqui: o canal fica bloqueado na ficha.</p>
        <div className="mt-3 flex gap-3 rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <ShieldAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-warn" />
          <p><strong className="font-semibold">Confira as bases legais.</strong> São sugestões gerais, não um parecer: valide com quem cuida da proteção de dados no escritório. O Advogando não manda mensagens ao cliente por conta própria.</p>
        </div>
        {indisponivel && <p className="hint mt-2">O bloqueio por canal e a anonimização ficam disponíveis depois da atualização do banco.</p>}
        <ul className="card mt-4 divide-y divide-line">
          <li className="px-5 py-4">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-ui font-semibold text-ink">Atender o cliente e conduzir os processos</p>
                <p className="text-small text-ink-2">{BASE_CONTRATO}</p>
              </div>
              <span className="badge border-line bg-sunken text-ink-2">Sempre</span>
            </div>
          </li>
          <LinhaCanal clientId={clientId} canal="whatsapp" rotulo="WhatsApp" temDado={temTelefone} semDado="Sem telefone" bloqueio={bloqueios.whatsapp} podeEditar={podeEditar && !indisponivel} />
          <LinhaCanal clientId={clientId} canal="ligacao" rotulo="Ligação" temDado={temTelefone} semDado="Sem telefone" bloqueio={bloqueios.ligacao} podeEditar={podeEditar && !indisponivel} />
          <LinhaCanal clientId={clientId} canal="email" rotulo="E-mail" temDado={temEmail} semDado="Sem e-mail" bloqueio={bloqueios.email} podeEditar={podeEditar && !indisponivel} />
        </ul>
      </section>

      <section aria-labelledby={`${uid}-d`}>
        <h2 id={`${uid}-d`} className="text-overline text-ink-2">Direitos do titular</h2>
        <p className="mt-1 max-w-[70ch] text-small text-ink-2">O titular pode pedir uma cópia dos dados ou que eles sejam apagados. A cópia deixa de fora as anotações internas e as observações da equipe (sigilo profissional).</p>
        {anonimizadoEm && <p className="mt-2 text-small font-semibold text-ink">Dados anonimizados em <span className="font-mono tabular-nums">{dataBR(anonimizadoEm)}</span>.</p>}
        {avisoExportar && <p role="alert" className="mt-2 text-small text-danger">{avisoExportar}</p>}
        <div className="mt-3 flex flex-wrap items-start gap-3">
          {podeExportar && (
            <a href={`/app/clientes/${clientId}/exportar-titular`} className="btn-ghost inline-flex items-center gap-1.5"><Download size={15} aria-hidden />Exportar dados do titular</a>
          )}
          {podeAnonimizar && !anonimizadoEm && (
            <span className="inline-flex max-w-md flex-col">
              <button type="button" className="btn-ghost border-danger/60 text-danger hover:bg-danger-50" disabled={bloqAnon || pending || indisponivel}
                aria-describedby={bloqAnon ? `${uid}-anon` : undefined}
                onClick={async () => {
                  if (!(await confirmar({ titulo: `Anonimizar ${nome}?`, texto: "Nome, documento, contato, qualificação, anotações e documentos são apagados. Não dá para desfazer.", ok: "Anonimizar", perigo: true }))) return;
                  setErro(null);
                  start(async () => {
                    const r = await anonymizeClientV2(clientId).catch(() => ({ ok: false as const, error: "Falha de conexão. Tente de novo." }));
                    if (!r.ok) setErro(r.error); else router.refresh();
                  });
                }}>
                {pending ? "Anonimizando…" : "Anonimizar dados"}
              </button>
              {bloqAnon && <span id={`${uid}-anon`} className="mt-1 text-caption text-muted">Indisponível enquanto houver processo ligado: os dados servem à defesa.</span>}
              {erro && <span role="alert" className="mt-1 text-caption text-danger">{erro}</span>}
            </span>
          )}
        </div>
      </section>

      {podeExcluir && (
        <section id="excluir" aria-labelledby={`${uid}-x`} className="scroll-mt-24 rounded-[14px] border border-danger/30 p-5">
          <h2 id={`${uid}-x`} className="text-overline text-danger">Excluir cliente</h2>
          <p className="mb-3 mt-1 text-small text-ink-2">Processos e lançamentos continuam no sistema, sem cliente. Anotações e documentos deste cliente são apagados.</p>
          <DeleteClientButton id={clientId} name={nome} />
        </section>
      )}
    </div>
  );
}
