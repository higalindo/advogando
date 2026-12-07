"use client";
import { useMemo, useState } from "react";
import { CidadeUf } from "@/components/cidade-uf";
import { cidadeSemAcento } from "@/lib/municipios";
import { Info } from "lucide-react";
import { saveFinSettingsAction } from "@/app/app/_actions/financeiro";
import { PIX_KEY_LABEL, normalizePixKey, tryPixPayload, type PixKeyType } from "@/lib/pix";
import { FinForm } from "@/components/app/financeiro/fin-form";
import { MENSAGEM_PADRAO, montarMensagem, textoParcela } from "@/components/app/financeiro/money";

export type FinSettingsData = {
  pix_key: string | null; pix_key_type: string | null; pix_name: string | null; pix_city: string | null;
  receipt_header: string | null; receipt_signature: string | null; charge_message: string | null; charge_signature: string | null;
  reminders_enabled: boolean; remind_before_days: number; remind_on_due: boolean; remind_after_days: number[];
  remind_after_no_contact: boolean; remind_transfer_days: number; remind_counts_only: boolean;
};

/** Interruptor acessível (checkbox com aparência de chave). */
function Chave({ name, defaultChecked, children, hint, disabled }: { name: string; defaultChecked: boolean; children: React.ReactNode; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-3 py-2.5 text-sm ${disabled ? "opacity-60" : ""}`}>
      <input type="checkbox" role="switch" name={name} defaultChecked={defaultChecked} disabled={disabled} className="peer sr-only" />
      <span aria-hidden className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full border border-line-strong bg-sunken transition-quick peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-sheet after:shadow-sheet after:transition-transform peer-checked:after:translate-x-4" />
      <span className="min-w-0"><span className="text-ink">{children}</span>{hint && <span className="hint block">{hint}</span>}</span>
    </label>
  );
}

/** Configurações do financeiro (só sócios): Pix, recibo, mensagem de cobrança (com assinatura) e avisos no app. */
export function SettingsForm({ s, officeName, officeCity, temColunasNovas }: { s: FinSettingsData; officeName: string; officeCity: string | null; temColunasNovas: boolean }) {
  const [key, setKey] = useState(s.pix_key ?? "");
  const [type, setType] = useState<string>(s.pix_key_type ?? "");
  const [name, setName] = useState(s.pix_name ?? officeName);
  const [city, setCity] = useState(s.pix_city ?? officeCity ?? "");
  const [msg, setMsg] = useState(s.charge_message ?? "");
  const [assinatura, setAssinatura] = useState(s.charge_signature ?? "");
  const [lembretes, setLembretes] = useState(s.reminders_enabled);

  const check = useMemo(() => (key.trim() ? normalizePixKey(key, (type || null) as PixKeyType | null) : null), [key, type]);
  const pix = check?.ok ? tryPixPayload({ key: check.key, name, city, amountCents: 150000, txid: "EXEMPLO" }) : null;
  const preview = montarMensagem(msg, {
    cliente: "Maria", valor: "R$ 1.500,00", vencimento: "10/01", descricao: "honorários", parcela: textoParcela(2, 10),
    pix: pix ?? "", escritorio: officeName, assinatura,
  });
  const depois = new Set(s.remind_after_days);
  const extras = s.remind_after_days.filter((n) => n !== 1 && n !== 7 && n !== 15);

  return (
    <FinForm action={saveFinSettingsAction} reset={false} okText="Configurações salvas." submitLabel="Salvar configurações" className="space-y-6">
      <input type="hidden" name="regua_v2" value="1" />
      <div className="card p-5"><fieldset className="grid min-w-0 gap-3 sm:grid-cols-6 [&>*]:min-w-0">
        <legend className="mb-3 text-heading text-ink">Chave Pix</legend>
        <p className="hint sm:col-span-6">A mensagem de cobrança leva o Pix copia e cola com o valor de cada título. O dinheiro cai direto na sua conta; o Advogando não intermedeia. Sem chave, a mensagem vai sem o código.</p>
        <label className="text-sm sm:col-span-2">Tipo da chave
          <select name="pix_key_type" className="input mt-1" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Detectar</option>
            {Object.entries(PIX_KEY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="text-sm sm:col-span-4">Chave
          <input name="pix_key" className="input mt-1" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off"
            aria-describedby="pix-key-status" aria-invalid={check && !check.ok ? true : undefined} placeholder="CPF, CNPJ, e-mail, celular ou chave aleatória" />
          <span id="pix-key-status" className={`mt-1 block text-caption ${check && !check.ok ? "text-danger" : "text-muted"}`}>
            {!check ? "Deixe em branco para não usar Pix." : check.ok ? `${PIX_KEY_LABEL[check.type]}: ${check.key}` : check.error}
          </span>
        </label>
        <label className="text-sm sm:col-span-4">Nome de quem recebe (até 25 letras, sem acento no Pix)
          <input name="pix_name" maxLength={25} className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="text-sm sm:col-span-2">
          <CidadeUf id="pix-cidade" label="Cidade do Pix" semUf defaultCidade={city}
            hint="Vai no Pix sem acento e com até 15 letras."
            onChange={(v) => setCity(v.confirmado ? cidadeSemAcento(v.cidade) : v.cidade.slice(0, 15))} />
          <input type="hidden" name="pix_city" value={city} />
        </div>
        {pix && (
          <div className="sm:col-span-6">
            <p className="text-caption text-muted">Exemplo (R$ 1.500,00):</p>
            <code className="mono mt-1 block break-all rounded bg-sunken p-2 text-caption">{pix}</code>
            <p className="hint mt-1">Antes de enviar a clientes, faça um teste: lance um título de R$ 1,00 e pague o Pix dele pelo seu banco.</p>
          </div>
        )}
      </fieldset></div>

      <div className="card p-5"><fieldset className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <legend className="mb-3 text-heading text-ink">Mensagem de cobrança</legend>
        <label className="text-sm">Assinatura da mensagem (linha de fecho, até 120)
          <input name="charge_signature" maxLength={120} className="input mt-1" value={assinatura} onChange={(e) => setAssinatura(e.target.value)}
            placeholder={`${officeName} · (00) 00000-0000`} disabled={!temColunasNovas} aria-describedby="assin-hint" />
          <span id="assin-hint" className="hint mt-1 block">{temColunasNovas ? "Em branco, a mensagem fecha com o nome do escritório." : "Disponível depois da atualização do banco do financeiro."}</span>
        </label>
        <details className="rounded-lg border border-line px-4 py-3" open={!!s.charge_message}>
          <summary className="cursor-pointer text-sm text-ink-2">Personalizar o texto</summary>
          <label className="mt-3 block text-sm">Texto
            <textarea name="charge_message" maxLength={1000} className="input mt-1 min-h-32 font-sans" value={msg} placeholder={MENSAGEM_PADRAO}
              onChange={(e) => setMsg(e.target.value)} aria-describedby="msg-vars" />
            <span id="msg-vars" className="hint mt-1 block">Use {"{cliente}"} (primeiro nome), {"{valor}"}, {"{vencimento}"}, {"{descricao}"}, {"{parcela}"}, {"{pix}"}, {"{assinatura}"} e {"{escritorio}"}. Em branco, usamos o texto padrão.</span>
          </label>
        </details>
        <div>
          <p className="text-caption text-muted">Prévia da mensagem (valores de exemplo; nada é enviado daqui)</p>
          {!pix && (
            <p role="note" className="mt-1 flex items-start gap-2 rounded-lg border border-tag-sky-line bg-tag-sky px-3 py-2 text-small text-tag-sky-ink">
              <Info size={16} aria-hidden className="mt-0.5 shrink-0" />Sem chave Pix configurada, a mensagem sai sem o Pix copia e cola.
            </p>
          )}
          <pre className="mt-1 max-w-full whitespace-pre-wrap break-words rounded bg-sunken p-3 font-sans text-sm [overflow-wrap:anywhere]">{preview}</pre>
        </div>
      </fieldset></div>

      <div className="card p-5"><fieldset className="grid min-w-0 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <legend className="mb-3 text-heading text-ink">Recibo</legend>
        <label className="text-sm sm:col-span-2">Cabeçalho do recibo (nome, CNPJ/OAB, endereço, contato)
          <textarea name="receipt_header" maxLength={500} defaultValue={s.receipt_header ?? ""} className="input mt-1 min-h-20 font-sans" placeholder={`${officeName}\nOAB/UF 000.000 · CNPJ 00.000.000/0001-00\nRua…, nº … · Cidade/UF · (00) 00000-0000`} />
        </label>
        <label className="text-sm sm:col-span-2">Assinatura do recibo
          <input name="receipt_signature" maxLength={200} defaultValue={s.receipt_signature ?? ""} className="input mt-1" placeholder={`${officeName} · OAB/UF 000.000`} />
        </label>
      </fieldset></div>

      <div className="card p-5"><fieldset className="min-w-0">
        <legend className="mb-3 text-heading text-ink">Avisos no app</legend>
        <p className="hint">Um aviso por dia, por volta das 7h30, no sino (e no celular, se ativou), para quem cuida de cada parte: cobranças para quem lança ou recebe, repasses para quem registra pagamentos. Nada é enviado ao cliente.</p>
        <label className="mt-3 inline-flex items-center gap-2 text-sm">
          <input type="checkbox" name="reminders_enabled" checked={lembretes} onChange={(e) => setLembretes(e.target.checked)} />Enviar os avisos diários
        </label>
        <div className={`mt-2 divide-y divide-line ${lembretes ? "" : "opacity-60"}`}>
          <div className="flex flex-wrap items-center gap-3">
            <Chave name="remind_before_on" defaultChecked={s.remind_before_days > 0}>Vence em</Chave>
            <label className="inline-flex items-center gap-2 text-sm"><span className="sr-only">Dias antes do vencimento</span>
              <input name="remind_before_days" type="number" min={1} max={30} defaultValue={s.remind_before_days || 3} className="input w-20" />dias
            </label>
          </div>
          <Chave name="remind_on_due" defaultChecked={s.remind_on_due}>Vence hoje</Chave>
          <Chave name="after_1" defaultChecked={depois.has(1)}>Vencido há 1 dia</Chave>
          <Chave name="after_7" defaultChecked={depois.has(7)}>Vencido há 7 dias, sem contato registrado</Chave>
          <Chave name="after_15" defaultChecked={depois.has(15)}>Vencido há 15 dias, sem contato registrado</Chave>
          <div className="flex flex-wrap items-center gap-3">
            <Chave name="remind_transfer_on" defaultChecked={s.remind_transfer_days > 0} disabled={!temColunasNovas}>Repasse a fazer há mais de</Chave>
            <label className="inline-flex items-center gap-2 text-sm"><span className="sr-only">Dias sem repassar</span>
              <input name="remind_transfer_days" type="number" min={1} max={60} defaultValue={s.remind_transfer_days || 5} disabled={!temColunasNovas} className="input w-20" />dias
            </label>
          </div>
        </div>
        <details className="mt-3 rounded-lg border border-line px-4 py-3">
          <summary className="cursor-pointer text-sm text-ink-2">Ajustes da régua</summary>
          <div className="mt-2 grid gap-1">
            <Chave name="remind_after_no_contact" defaultChecked={s.remind_after_no_contact} disabled={!temColunasNovas}
              hint="Desligado, os atrasos entram no aviso mesmo com contato registrado.">Atrasos de 2 dias ou mais só sem contato registrado depois do vencimento</Chave>
            <Chave name="remind_counts_only" defaultChecked={s.remind_counts_only} disabled={!temColunasNovas}
              hint="Desligado, o aviso traz os nomes dos clientes e os valores.">Aviso só com contagens</Chave>
            <label className="mt-2 text-sm">Outros dias depois do vencimento
              <input name="remind_after_extra" defaultValue={extras.join(", ")} className="input mt-1 max-w-xs" placeholder="Ex.: 30, 60" aria-describedby="extra-hint" />
              <span id="extra-hint" className="hint mt-1 block">Além de 1, 7 e 15. Dias de 1 a 120, separados por vírgula.</span>
            </label>
          </div>
        </details>
      </fieldset></div>
    </FinForm>
  );
}
