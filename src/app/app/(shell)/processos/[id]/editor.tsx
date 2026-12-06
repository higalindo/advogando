"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateProcess } from "../../../_actions/processos";
import { AREAS, FASES, POLOS, STATUS, maskValorInput, valorInput } from "../dados";
import { OrigemTag } from "../ia-sugestoes";

export type DadosFicha = {
  status: string; client_id: string | null; polo: string | null; notes: string;
  tribunal: string | null; classe: string | null; orgao: string | null; area: string | null; fase: string | null;
  valor_causa_cents: number | null; responsible_id: string | null;
};

type Campo = "status" | "client_id" | "polo" | "notes" | "tribunal" | "classe" | "orgao" | "area" | "fase" | "valor_causa" | "responsible_id";

/** Dados do processo (itens 72 e 73): situação, fase, área, tribunal, classe, vara, valor, responsável, cliente, polo e anotações. */
export function ProcessEditor({ id, dados, origem, clients, membros, userId }: {
  id: string;
  dados: DadosFicha;
  origem: Record<string, string>;
  clients: { id: string; name: string }[];
  membros: { id: string; nome: string }[];
  userId: string;
}) {
  const inicial = {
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
    <form className="card space-y-3 p-5" noValidate onSubmit={(e) => {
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
        if (r.ok) { start(() => { setBase(enviado); setErros({}); setMsg({ ok: true, text: "Salvo." }); router.refresh(); }); return; }
        if (r.field && r.field in inicial) {
          const e: Partial<Record<Campo, string>> = {}; e[r.field as Campo] = r.error; setErros(e);
          setMsg({ ok: false, text: "Não salvamos. Corrija o campo marcado." });
          return;
        }
        setMsg({ ok: false, text: r.error });
      });
    }}>
      <h2 className="text-overline text-ink-2">Dados do processo</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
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
        <label className="block text-sm font-medium text-ink" htmlFor="pe-cliente">Cliente
          <select id="pe-cliente" className="input mt-1" value={v.client_id} onChange={(e) => set("client_id", e.target.value)} {...aria("client_id")}>
            <option value="">Sem cliente</option>
            {clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {err("client_id")}
        </label>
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
        <button className="btn-primary" disabled={pending || !mudou.length}>{pending ? "Salvando…" : "Salvar"}</button>
        {mudou.length > 0 && !pending && <button type="button" className="btn-link text-sm" onClick={() => { setV(base); setErros({}); setMsg(null); }}>Desfazer alterações</button>}
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
