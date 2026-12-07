"use client";
import { useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { updateProcess } from "../../../_actions/processos";
import { AREAS, FASES, POLOS, STATUS, maskValorInput, valorInput } from "../dados";
import { OrigemTag } from "../ia-sugestoes";
import { ClienteCombobox } from "../cliente-combobox";

export type DadosFicha = {
  status: string; client_id: string | null; polo: string | null; notes: string;
  tribunal: string | null; classe: string | null; orgao: string | null; area: string | null; fase: string | null;
  valor_causa_cents: number | null; responsible_id: string | null;
  nome_curto: string;
};

type Campo = "nome_curto" | "status" | "client_id" | "polo" | "notes" | "tribunal" | "classe" | "orgao" | "area" | "fase" | "valor_causa" | "responsible_id";

/**
 * "Editar dados" do processo (modal da ficha): nome curto, cliente (busca), responsável, área, fase, classe,
 * valor da causa, vara, situação, tribunal, polo do cliente e anotações. Tribunal continua editável (muda o calendário).
 */
export function ProcessEditor({ id, dados, origem, clients, membros, userId, onSalvo, semCliente = false }: {
  id: string;
  dados: DadosFicha;
  origem: Record<string, string>;
  clients: { id: string; name: string }[];
  membros: { id: string; nome: string }[];
  userId: string;
  /** Chamado depois de salvar (o modal fecha). */
  onSalvo?: () => void;
  /** Sem cliente.ver: a escolha de cliente vira só leitura. */
  semCliente?: boolean;
}) {
  const inicial = {
    nome_curto: dados.nome_curto,
    status: dados.status, client_id: dados.client_id ?? "", polo: dados.polo ?? "", notes: dados.notes,
    tribunal: dados.tribunal ?? "", classe: dados.classe ?? "", orgao: dados.orgao ?? "", area: dados.area ?? "", fase: dados.fase || "conhecimento",
    valor_causa: valorInput(dados.valor_causa_cents), responsible_id: dados.responsible_id ?? "",
  };
  const [v, setV] = useState(inicial);
  const [base, setBase] = useState(inicial);
  const [erros, setErros] = useState<Partial<Record<Campo, string>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  // Dados mudaram no servidor (salvar, DJEN, IA, "É meu cliente"): atualiza os campos que a pessoa
  // não está editando e mantém o que ela digitou. Sem remontar, para não perder a mensagem "Salvo.".
  const assinatura = JSON.stringify(inicial);
  const [vista, setVista] = useState(assinatura);
  if (assinatura !== vista) {
    setVista(assinatura);
    const antiga = base;
    setV((atual) => {
      const n = { ...inicial };
      for (const k of Object.keys(n) as Campo[]) if (atual[k] !== antiga[k]) n[k] = atual[k];
      return n;
    });
    setBase(inicial);
  }

  const set = (k: Campo, val: string) => {
    setV((x) => { const n = { ...x }; n[k] = val; return n; });
    if (erros[k]) setErros((e) => { const n = { ...e }; delete n[k]; return n; });
    setMsg(null);
  };
  const mudou = (Object.keys(v) as Campo[]).filter((k) => v[k] !== base[k]);
  const err = (k: Campo) => erros[k] ? <span id={`pe-${k}-erro`} role="alert" className="mt-1 block text-small text-danger">{erros[k]}</span> : null;
  const aria = (k: Campo) => ({ "aria-invalid": erros[k] ? true : undefined, "aria-describedby": erros[k] ? `pe-${k}-erro` : undefined });
  const responsavelFora = !!dados.responsible_id && !membros.some((m) => m.id === dados.responsible_id);

  return (
    <form className="space-y-3" noValidate data-dirty={mudou.length ? "1" : undefined} onReset={() => { setV(base); setErros({}); setMsg(null); }} onSubmit={(e) => {
      e.preventDefault();
      if (!mudou.length) { setMsg({ ok: true, text: "Nada para salvar." }); return; }
      const input: Record<string, string | null> = {};
      for (const k of mudou) input[k] = k === "notes" ? v[k] : v[k] || null;
      const enviado = v;
      // Novo envio: some o erro antigo (não pode ficar ao lado de "Salvo.").
      setErros({}); setMsg(null);
      start(async () => {
        const r = await updateProcess(id, input as Parameters<typeof updateProcess>[1]);
        // "Salvo." só aparece com a ficha já atualizada (o botão fica em "Salvando…" até lá).
        if (r.ok) { start(() => { setBase(enviado); setErros({}); setMsg({ ok: true, text: "Salvo." }); router.refresh(); onSalvo?.(); }); return; }
        if (r.field && r.field in inicial) {
          const e: Partial<Record<Campo, string>> = {}; e[r.field as Campo] = r.error; setErros(e);
          setMsg({ ok: false, text: "Não salvamos. Corrija o campo marcado." });
          return;
        }
        setMsg({ ok: false, text: r.error });
      });
    }}>
      <p className="hint -mt-1">Número e tribunal vêm do CNJ. Mudar o tribunal troca o calendário das próximas contas.</p>
      <label className="block text-sm font-medium text-ink" htmlFor="pe-nome-curto">Nome curto <span className="font-normal text-muted">(opcional)</span>
        <input id="pe-nome-curto" className="input mt-1" maxLength={120} value={v.nome_curto} placeholder="Ex.: Silva x Banco Azul (revisional)"
          onChange={(e) => set("nome_curto", e.target.value)} aria-invalid={erros.nome_curto ? true : undefined} aria-describedby={erros.nome_curto ? "pe-nome_curto-erro" : "pe-nome-curto-ajuda"} />
        {err("nome_curto") ?? <span id="pe-nome-curto-ajuda" className="hint block">Aparece como título na lista e na ficha. Em branco, usamos &quot;Autor x Réu&quot;.</span>}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink" htmlFor="pe-status">Situação
          <select id="pe-status" className="input mt-1" value={v.status} onChange={(e) => set("status", e.target.value)} {...aria("status")}>
            {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {err("status")}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-fase"><span className="flex items-center gap-2">Fase <OrigemTag o={origem.fase} /></span>
          <select id="pe-fase" className="input mt-1" value={v.fase} onChange={(e) => set("fase", e.target.value)}
            aria-invalid={erros.fase ? true : undefined} aria-describedby={erros.fase ? "pe-fase-erro" : "pe-fase-ajuda"}>
            {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {err("fase") ?? <span id="pe-fase-ajuda" className="hint block">É a mesma etapa das colunas de processos do Board.</span>}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-area"><span className="flex items-center gap-2">Área <OrigemTag o={origem.area} /></span>
          <select id="pe-area" className="input mt-1" value={v.area} onChange={(e) => set("area", e.target.value)} {...aria("area")}>
            <option value="">Não informada</option>
            {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {err("area")}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-tribunal"><span className="flex items-center gap-2">Tribunal <OrigemTag o={origem.tribunal} /></span>
          <input id="pe-tribunal" className="input mt-1 uppercase" maxLength={20} value={v.tribunal} onChange={(e) => set("tribunal", e.target.value)} {...aria("tribunal")} />
          {err("tribunal")}
          {!erros.tribunal && v.tribunal !== base.tribunal && <span className="hint block">Muda o calendário das próximas contas. Prazos já calculados não mudam: use &quot;Ajustar o prazo&quot;.</span>}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-classe"><span className="flex items-center gap-2">Classe <OrigemTag o={origem.classe} /></span>
          <input id="pe-classe" className="input mt-1" maxLength={120} value={v.classe} onChange={(e) => set("classe", e.target.value)} {...aria("classe")} />
          {err("classe")}
        </label>
        <label className="block text-sm font-medium text-ink sm:col-span-2 lg:col-span-1" htmlFor="pe-orgao"><span className="flex items-center gap-2">Vara ou órgão <OrigemTag o={origem.orgao} /></span>
          <input id="pe-orgao" className="input mt-1" maxLength={200} value={v.orgao} onChange={(e) => set("orgao", e.target.value)} {...aria("orgao")} />
          {err("orgao")}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-valor"><span className="flex items-center gap-2">Valor da causa <OrigemTag o={origem.valor_causa} /></span>
          <span className="relative mt-1 block">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden>R$</span>
            <input id="pe-valor" className="input pl-9 font-mono tabular-nums" inputMode="numeric" maxLength={22} placeholder="0,00" value={v.valor_causa}
              onChange={(e) => set("valor_causa", maskValorInput(e.target.value))} {...aria("valor_causa")} />
          </span>
          {err("valor_causa")}
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor="pe-resp">Responsável
          <select id="pe-resp" className="input mt-1" value={v.responsible_id} onChange={(e) => set("responsible_id", e.target.value)} {...aria("responsible_id")}>
            <option value="">Ninguém</option>
            {responsavelFora && <option value={dados.responsible_id!}>Pessoa que saiu da equipe</option>}
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>)}
          </select>
          {err("responsible_id")}
        </label>
        {semCliente ? (
          <p className="text-sm font-medium text-ink">Cliente<span className="mt-1 block text-small font-normal text-muted">{v.client_id ? "Vinculado (sem acesso ao cadastro)" : "Sem cliente"}</span></p>
        ) : (
          <div>
            <ClienteCombobox id="pe-cliente" name="pe_client_id" clients={clients} value={v.client_id} onChange={(x) => set("client_id", x)} error={erros.client_id} />
            {v.client_id && <button type="button" className="btn-link mt-1 text-small" onClick={() => set("client_id", "")}>Tirar o cliente</button>}
          </div>
        )}
        <label className="block text-sm font-medium text-ink" htmlFor="pe-polo">Polo do cliente
          <select id="pe-polo" className="input mt-1" value={v.polo} onChange={(e) => set("polo", e.target.value)} {...aria("polo")}>
            <option value="">Não informado</option>
            {POLOS.filter(([k]) => k !== "outro").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {err("polo")}
        </label>
      </div>
      <label className="block text-sm font-medium text-ink" htmlFor="pe-notes">Anotações
        <textarea id="pe-notes" className="input mt-1" rows={4} value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={4000} {...aria("notes")} />
        {err("notes")}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending || !mudou.length}>{pending ? "Salvando…" : "Salvar dados"}</button>
        {mudou.length > 0 && !pending && <button type="button" className="btn-link text-sm" onClick={() => { setV(base); setErros({}); setMsg(null); }}>Desfazer alterações</button>}
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
