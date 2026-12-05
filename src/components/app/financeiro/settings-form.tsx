"use client";
import { useMemo, useState } from "react";
import { saveFinSettingsAction } from "@/app/app/_actions/financeiro";
import { PIX_KEY_LABEL, normalizePixKey, tryPixPayload, type PixKeyType } from "@/lib/pix";
import { FinForm } from "./fin-form";
import { MENSAGEM_PADRAO, montarMensagem } from "./money";

export type FinSettingsData = {
  pix_key: string | null; pix_key_type: string | null; pix_name: string | null; pix_city: string | null;
  receipt_header: string | null; receipt_signature: string | null; charge_message: string | null;
  reminders_enabled: boolean; remind_before_days: number; remind_on_due: boolean; remind_after_days: number[];
};

/** Configurações do financeiro (só sócios): Pix, recibo, mensagem de cobrança e régua de avisos. */
export function SettingsForm({ s, officeName, officeCity }: { s: FinSettingsData; officeName: string; officeCity: string | null }) {
  const [key, setKey] = useState(s.pix_key ?? "");
  const [type, setType] = useState<string>(s.pix_key_type ?? "");
  const [name, setName] = useState(s.pix_name ?? officeName);
  const [city, setCity] = useState(s.pix_city ?? officeCity ?? "");
  const [msg, setMsg] = useState(s.charge_message ?? "");
  const [lembretes, setLembretes] = useState(s.reminders_enabled);

  const check = useMemo(() => (key.trim() ? normalizePixKey(key, (type || null) as PixKeyType | null) : null), [key, type]);
  const pix = check?.ok ? tryPixPayload({ key: check.key, name, city, amountCents: 150000, txid: "EXEMPLO" }) : null;
  const preview = montarMensagem(msg, {
    cliente: "Maria", valor: "R$ 1.500,00", vencimento: "10/01", descricao: "honorários de dezembro", pix: pix ?? "(sem Pix configurado)", escritorio: officeName,
  });

  return (
    <FinForm action={saveFinSettingsAction} reset={false} okText="Configurações salvas." submitLabel="Salvar configurações" className="space-y-6">
      <fieldset className="card grid min-w-0 gap-3 p-5 sm:grid-cols-6 [&>*]:min-w-0">
        <legend className="px-1 text-heading text-ink">Pix para cobrança</legend>
        <p className="hint sm:col-span-6">Geramos o Pix copia e cola com o valor de cada título. O dinheiro cai direto na sua conta; o Advogando não intermedeia.</p>
        <label className="text-sm sm:col-span-2">Tipo da chave
          <select name="pix_key_type" className="input mt-1" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Detectar</option>
            {Object.entries(PIX_KEY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="text-sm sm:col-span-4">Chave Pix
          <input name="pix_key" className="input mt-1" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off"
            aria-describedby="pix-key-status" aria-invalid={check && !check.ok ? true : undefined} placeholder="CPF, CNPJ, e-mail, celular ou chave aleatória" />
          <span id="pix-key-status" className={`mt-1 block text-caption ${check && !check.ok ? "text-danger" : "text-muted"}`}>
            {!check ? "Deixe em branco para não usar Pix." : check.ok ? `${PIX_KEY_LABEL[check.type]}: ${check.key}` : check.error}
          </span>
        </label>
        <label className="text-sm sm:col-span-4">Nome do recebedor (até 25 letras)
          <input name="pix_name" maxLength={25} className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="text-sm sm:col-span-2">Cidade (até 15)
          <input name="pix_city" maxLength={15} className="input mt-1" value={city} onChange={(e) => setCity(e.target.value)} />
        </label>
        {pix && (
          <div className="sm:col-span-6">
            <p className="text-caption text-muted">Exemplo (R$ 1.500,00):</p>
            <code className="mono mt-1 block break-all rounded bg-sunken p-2 text-caption">{pix}</code>
            <p className="hint mt-1">Antes de enviar a clientes, faça um teste: lance um título de R$ 1,00 e pague o Pix dele pelo seu banco.</p>
          </div>
        )}
      </fieldset>

      <fieldset className="card grid min-w-0 gap-3 p-5 [&>*]:min-w-0">
        <legend className="px-1 text-heading text-ink">Mensagem de cobrança</legend>
        <label className="text-sm">Texto
          <textarea name="charge_message" maxLength={1000} className="input mt-1 min-h-32 font-sans" value={msg} placeholder={MENSAGEM_PADRAO}
            onChange={(e) => setMsg(e.target.value)} aria-describedby="msg-vars" />
          <span id="msg-vars" className="hint mt-1 block">Use {"{cliente}"}, {"{valor}"}, {"{vencimento}"}, {"{descricao}"}, {"{pix}"} e {"{escritorio}"}. Em branco, usamos o texto padrão.</span>
        </label>
        <div>
          <p className="text-caption text-muted">Prévia</p>
          <pre className="mt-1 max-w-full whitespace-pre-wrap break-words rounded bg-sunken p-3 font-sans text-sm [overflow-wrap:anywhere]">{preview}</pre>
        </div>
      </fieldset>

      <fieldset className="card grid min-w-0 gap-3 p-5 sm:grid-cols-2 [&>*]:min-w-0">
        <legend className="px-1 text-heading text-ink">Recibo</legend>
        <label className="text-sm sm:col-span-2">Cabeçalho (nome, CNPJ/OAB, endereço, contato)
          <textarea name="receipt_header" maxLength={500} defaultValue={s.receipt_header ?? ""} className="input mt-1 min-h-20 font-sans" placeholder={`${officeName}\nOAB/UF 000.000 · CNPJ 00.000.000/0001-00\nRua…, nº … · Cidade/UF · (00) 00000-0000`} />
        </label>
        <label className="text-sm sm:col-span-2">Assinatura
          <input name="receipt_signature" maxLength={200} defaultValue={s.receipt_signature ?? ""} className="input mt-1" placeholder={`${officeName} · OAB/UF 000.000`} />
        </label>
      </fieldset>

      <fieldset className="card grid min-w-0 gap-3 p-5 sm:grid-cols-3 [&>*]:min-w-0">
        <legend className="px-1 text-heading text-ink">Avisos internos de cobrança</legend>
        <p className="hint sm:col-span-3">Todo dia, por volta das 7h30, quem cuida do financeiro recebe no sino (e no celular, se ativou) um resumo do que vence e do que atrasou. Nada é enviado ao cliente.</p>
        <label className="inline-flex items-center gap-2 text-sm sm:col-span-3">
          <input type="checkbox" name="reminders_enabled" checked={lembretes} onChange={(e) => setLembretes(e.target.checked)} />Enviar resumo diário
        </label>
        <label className="text-sm">Avisar antes do vencimento (dias)
          <input name="remind_before_days" type="number" min={0} max={30} defaultValue={s.remind_before_days} className="input mt-1" />
        </label>
        <label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="remind_on_due" defaultChecked={s.remind_on_due} />No dia do vencimento
        </label>
        <label className="text-sm">Depois de vencido (dias)
          <input name="remind_after_days" defaultValue={s.remind_after_days.join(", ")} className="input mt-1" placeholder="1, 7, 15" aria-describedby="after-hint" />
          <span id="after-hint" className="hint mt-1 block">Separe por vírgula. Ex.: 1, 7, 15, 30.</span>
        </label>
      </fieldset>
    </FinForm>
  );
}
