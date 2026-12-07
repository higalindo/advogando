"use client";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { useState, useTransition, type FocusEvent } from "react";
import { validarDocumento, onlyDigits, maskCEP, maskCPF, isValidCPF } from "@/lib/doc";
import { MaskedInput } from "@/components/app/masked-input";
import { confirmar } from "@/components/app/confirmar";
import { createClientV2, deleteClientV2, updateClientV2 } from "../../../_actions/clientes";
import { TELEFONE_ERRO, telefoneValido } from "../regras";
import { segTrilho, segItem } from "../../processos/visual";
import { ESTADOS_CIVIS, UFS, tipoDe, type Qualificacao, type TipoPessoa } from "../qualificacao";
import { CidadeUf } from "@/components/cidade-uf";

export type ClientInitial = {
  name?: string | null; document?: string | null; phone?: string | null; email?: string | null; notes?: string | null;
  preferred_channel?: string | null;
} & Qualificacao;

type Field = "name" | "document" | "phone" | "email" | "notes" | "preferred_channel"
  | "cep" | "representante_cpf" | "rg" | "profissao" | "nacionalidade" | "logradouro" | "endereco_numero" | "complemento" | "bairro" | "cidade" | "uf"
  | "razao_social" | "nome_fantasia" | "representante_nome" | "representante_cargo" | "estado_civil" | "tipo_pessoa";
type Errors = Partial<Record<Field, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validação local, a mesma regra do servidor (o servidor confere de novo). */
function checkField(f: Field, raw: string): string | undefined {
  const v = raw.trim();
  if (f === "name") return v.length < 2 ? "Informe o nome (mínimo 2 letras)." : undefined;
  if (f === "document") { const r = validarDocumento(v); return r.ok ? undefined : r.error; }
  if (f === "email") return v && !EMAIL_RE.test(v) ? "E-mail inválido." : undefined;
  if (f === "phone") return v && !telefoneValido(onlyDigits(v)) ? TELEFONE_ERRO : undefined;
  if (f === "cep") return v && onlyDigits(v).length !== 8 ? "CEP precisa de 8 números." : undefined;
  if (f === "representante_cpf") return v && !isValidCPF(v) ? "CPF inválido. Confira os números." : undefined;
  return undefined;
}

const FIELDS: Field[] = ["name", "document", "phone", "email", "notes", "preferred_channel", "cep", "representante_cpf", "rg", "profissao", "nacionalidade",
  "logradouro", "endereco_numero", "complemento", "bairro", "cidade", "uf", "razao_social", "nome_fantasia", "representante_nome", "representante_cargo", "estado_civil", "tipo_pessoa"];
/** Campos validados no navegador antes de enviar. */
const CHECK: Field[] = ["name", "document", "phone", "email", "cep", "representante_cpf"];

/** Canal preferido em controle segmentado. "Não contatar" fica como opção a mais (bloqueio por canal na aba Privacidade). */
const CANAIS: [string, string][] = [
  ["ligacao", "Ligação"],
  ["whatsapp", "WhatsApp"],
  ["email", "E-mail"],
  ["", "Sem preferência"],
  ["nenhum", "Não contatar"],
];

/**
 * Formulário de cliente (novo ou edição), com máscara de CPF/CNPJ e celular
 * e erro mostrado no próprio campo.
 */
export function ClientForm({ id, initial = {}, onSaved, vigiarNome, onCancel, submitLabel }: {
  id?: string; initial?: ClientInitial; onSaved?: (id: string) => void;
  /** Mostra "Cancelar" (formulário dentro de modal). */
  onCancel?: () => void;
  submitLabel?: string;
  /** clients.vigiar_nome; null = coluna ainda não existe (migração 20261208000700_1) e o interruptor some. */
  vigiarNome?: boolean | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Errors>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [formKey, setFormKey] = useState(0);
  const pref = id ? `c-${id.slice(0, 8)}` : "c-novo";
  const [tipo, setTipo] = useState<TipoPessoa>(() => tipoDe(initial));
  const [cep, setCep] = useState(() => maskCEP(initial.cep));
  const [repCpf, setRepCpf] = useState(() => maskCPF(initial.representante_cpf ?? ""));
  const [canal, setCanal] = useState(initial.preferred_channel ?? "");
  // Campos controlados (máscaras, PF/PJ, canal) não aparecem na comparação com o valor inicial: marca o formulário.
  const [sujo, setSujo] = useState(false);
  const temQualif = !!(initial.rg || initial.estado_civil || initial.profissao || initial.nacionalidade || initial.logradouro || initial.cidade
    || initial.razao_social || initial.representante_nome);
  const campo = (f: Field, label: string, opts: { max: number; span?: boolean; placeholder?: string; autoComplete?: string } ) => (
    <label className={`text-sm font-medium text-ink${opts.span ? " sm:col-span-2" : ""}`} htmlFor={`${pref}-${f}`}>{label}
      <input id={`${pref}-${f}`} name={f} maxLength={opts.max} defaultValue={(initial as Record<string, string | null | undefined>)[f] ?? ""}
        placeholder={opts.placeholder} autoComplete={opts.autoComplete ?? "off"}
        className={`input mt-1${errors[f] ? " border-danger" : ""}`} {...errProps(f)} />
      {errMsg(f)}
    </label>
  );

  const blur = (f: Field) => (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const err = checkField(f, e.currentTarget.value);
    setErrors((prev) => ({ ...prev, [f]: err }));
  };
  const errProps = (f: Field) => (errors[f] ? { "aria-invalid": true as const, "aria-describedby": `${pref}-${f}-erro` } : {});
  const errMsg = (f: Field) => errors[f] ? <span id={`${pref}-${f}-erro`} role="alert" className="mt-1 block text-small text-danger">{errors[f]}</span> : null;

  return (
    <form key={formKey} className="grid gap-3 sm:grid-cols-2" noValidate data-dirty={sujo ? "1" : undefined}
      onInput={() => { if (!sujo) setSujo(true); }}
      onReset={() => { setSujo(false); setTipo(tipoDe(initial)); setCep(maskCEP(initial.cep)); setRepCpf(maskCPF(initial.representante_cpf ?? "")); setCanal(initial.preferred_channel ?? ""); }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const local: Errors = {};
        for (const f of CHECK) { const err = checkField(f, String(fd.get(f) ?? "")); if (err) local[f] = err; }
        if (tipo === "pf" && onlyDigits(String(fd.get("document") ?? "")).length > 11) local.document = "Para pessoa física, informe um CPF.";
        if (tipo === "pj" && String(fd.get("document") ?? "").replace(/[^0-9A-Za-z]/g, "").length === 11) local.document = "Para pessoa jurídica, informe um CNPJ.";
        setErrors(local);
        if (Object.keys(local).length) { setMsg({ ok: false, text: "Corrija os campos marcados." }); return; }
        setMsg(null);
        start(async () => {
          if (id) {
            const r = await updateClientV2(id, fd);
            // "Salvo." só aparece junto com a tela já atualizada (o botão fica em "Salvando…" até lá).
            if (r.ok) { start(() => { setErrors({}); setSujo(false); setMsg({ ok: true, text: r.aviso ?? "Salvo." }); router.refresh(); }); onSaved?.(id); return; }
            const f = r.field as Field | undefined;
            if (f && FIELDS.includes(f)) setErrors({ [f]: r.error }); else setMsg({ ok: false, text: r.error });
            return;
          }
          const r = await createClientV2(fd);
          if (r.ok) {
            start(() => {
              setFormKey((k) => k + 1);
              setErrors({});
              setMsg({ ok: true, text: r.aviso ?? "Cliente cadastrado.", href: `/app/clientes/${r.id}` });
              setTipo("pf"); setCep(""); setRepCpf(""); setCanal(""); setSujo(false);
              router.refresh();
            });
            onSaved?.(r.id);
            return;
          }
          const f = r.field as Field | undefined;
          if (f && FIELDS.includes(f)) setErrors({ [f]: r.error }); else setMsg({ ok: false, text: r.error });
        });
      }}>
      <input type="hidden" name="qualificacao" value="1" />
      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium text-ink">Tipo de pessoa</legend>
        <div className="mt-1 flex flex-wrap gap-4 text-sm" role="radiogroup">
          {([["pf", "Pessoa física"], ["pj", "Pessoa jurídica"]] as [TipoPessoa, string][]).map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input type="radio" name="tipo_pessoa" value={k} checked={tipo === k} onChange={() => setTipo(k)} />{l}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="text-sm font-medium text-ink sm:col-span-2" htmlFor={`${pref}-name`}>{tipo === "pj" ? "Nome da empresa (como vocês chamam)" : "Nome completo"}
        <input id={`${pref}-name`} name="name" required maxLength={160} defaultValue={initial.name ?? ""} onBlur={blur("name")} data-autofocus
          className={`input mt-1${errors.name ? " border-danger" : ""}`} {...errProps("name")} />
        {errMsg("name")}
      </label>
      <label className="text-sm font-medium text-ink" htmlFor={`${pref}-document`}>{tipo === "pj" ? "CNPJ" : "CPF"}
        <MaskedInput mask="doc" id={`${pref}-document`} name="document" defaultValue={initial.document ?? ""}
          className="input mono mt-1" placeholder={tipo === "pj" ? "00.000.000/0000-00" : "000.000.000-00"} onBlur={blur("document")} error={errors.document} />
      </label>
      <label className="text-sm font-medium text-ink" htmlFor={`${pref}-phone`}>Celular ou telefone
        <MaskedInput mask="phone" id={`${pref}-phone`} name="phone" type="tel" defaultValue={initial.phone ?? ""}
          className="input mt-1" placeholder="(11) 98765-4321" onBlur={blur("phone")} error={errors.phone} />
      </label>
      <label className="text-sm font-medium text-ink sm:col-span-2" htmlFor={`${pref}-email`}>E-mail
        <input id={`${pref}-email`} name="email" type="email" maxLength={200} defaultValue={initial.email ?? ""} onBlur={blur("email")}
          className={`input mt-1${errors.email ? " border-danger" : ""}`} {...errProps("email")} />
        {errMsg("email")}
      </label>
      <fieldset className="sm:col-span-2" {...errProps("preferred_channel")}>
        <legend className="text-sm font-medium text-ink">Canal preferido</legend>
        <div className={`mt-1 ${segTrilho} flex-wrap`} role="radiogroup" aria-label="Canal preferido">
          {CANAIS.map(([v, l]) => (
            <label key={v || "sem"} className={`${segItem(canal === v)} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand`}>
              <input type="radio" name="preferred_channel" value={v} checked={canal === v} onChange={() => setCanal(v)} className="sr-only" />{l}
            </label>
          ))}
        </div>
        {errMsg("preferred_channel")}
      </fieldset>
      <details className="rounded-[14px] border border-line bg-canvas/50 px-4 py-3 sm:col-span-2" open={temQualif || undefined}>
        <summary className="cursor-pointer text-sm font-semibold">Qualificação para petições {tipo === "pj" ? "(empresa e representante)" : "(RG, estado civil, profissão)"} e endereço</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {tipo === "pf" ? (
            <>
              {campo("rg", "RG (com órgão emissor)", { max: 30, placeholder: "12.345.678-9 SSP/SP" })}
              <label className="text-sm font-medium text-ink" htmlFor={`${pref}-estado_civil`}>Estado civil
                <select id={`${pref}-estado_civil`} name="estado_civil" defaultValue={initial.estado_civil ?? ""} className="input mt-1">
                  <option value="">Não informado</option>
                  {ESTADOS_CIVIS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              {campo("profissao", "Profissão", { max: 120, placeholder: "Professora" })}
              {campo("nacionalidade", "Nacionalidade", { max: 60, placeholder: "brasileira" })}
            </>
          ) : (
            <>
              {campo("razao_social", "Razão social", { max: 200, span: true, placeholder: "Empresa Exemplo Ltda." })}
              {campo("nome_fantasia", "Nome fantasia", { max: 200, span: true })}
              {campo("representante_nome", "Representante legal", { max: 160 })}
              {campo("representante_cargo", "Cargo do representante", { max: 80, placeholder: "sócio-administrador" })}
              <label className="text-sm font-medium text-ink" htmlFor={`${pref}-representante_cpf`}>CPF do representante
                <input id={`${pref}-representante_cpf`} name="representante_cpf" inputMode="numeric" autoComplete="off" value={repCpf}
                  onChange={(e) => setRepCpf(maskCPF(e.target.value))} onBlur={blur("representante_cpf")} placeholder="000.000.000-00"
                  className={`input mono mt-1${errors.representante_cpf ? " border-danger" : ""}`} {...errProps("representante_cpf")} />
                {errMsg("representante_cpf")}
              </label>
            </>
          )}
          <label className="text-sm font-medium text-ink" htmlFor={`${pref}-cep`}>CEP
            <input id={`${pref}-cep`} name="cep" inputMode="numeric" autoComplete="postal-code" value={cep} placeholder="00000-000"
              onChange={(e) => setCep(maskCEP(e.target.value))} onBlur={blur("cep")}
              className={`input mono mt-1${errors.cep ? " border-danger" : ""}`} {...errProps("cep")} />
            {errMsg("cep")}
          </label>
          {campo("logradouro", "Rua, avenida…", { max: 200, span: true, autoComplete: "address-line1" })}
          {campo("endereco_numero", "Número", { max: 20 })}
          {campo("complemento", "Complemento", { max: 120, placeholder: "apto 12, bloco B" })}
          {campo("bairro", "Bairro", { max: 120 })}
          <CidadeUf id={`${pref}-cidade`} nameCidade="cidade" nameUf="uf" defaultCidade={initial.cidade ?? ""} defaultUf={initial.uf ?? ""}
            className="text-sm sm:col-span-2" hint="Opcional. Digite e escolha na lista; o estado é preenchido sozinho." />
          {(errMsg("cidade") || errMsg("uf"))}
        </div>
      </details>
      {vigiarNome !== null && (
        <label className="flex items-start gap-2 text-sm sm:col-span-2" htmlFor={`${pref}-vigiar_nome`}>
          <input type="hidden" name="vigiar_nome_campo" value="1" />
          <input id={`${pref}-vigiar_nome`} type="checkbox" role="switch" name="vigiar_nome" className="mt-0.5 size-4"
            defaultChecked={!!vigiarNome} aria-describedby={`${pref}-vigiar_nome-h`} />
          <span><span className="font-semibold">Vigiar o nome no DJEN</span>
            <span id={`${pref}-vigiar_nome-h`} className="block text-small font-normal text-muted">Toda semana procuramos o nome exato no DJEN e avisamos se aparecer.</span></span>
        </label>
      )}
      <label className="text-sm font-medium text-ink sm:col-span-2" htmlFor={`${pref}-notes`}>Observações
        <textarea id={`${pref}-notes`} name="notes" rows={3} maxLength={2000} defaultValue={initial.notes ?? ""}
          className={`input mt-1${errors.notes ? " border-danger" : ""}`} {...errProps("notes")} />
        {errMsg("notes")}
      </label>
      <div className={`flex flex-wrap items-center gap-3 sm:col-span-2${onCancel ? " flex-row-reverse justify-start border-t border-line pt-4" : ""}`}>
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : submitLabel ?? (id ? "Salvar alterações" : "Cadastrar cliente")}</button>
        {onCancel && <button type="button" className="btn-ghost" onClick={onCancel} disabled={pending}>Cancelar</button>}
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>
            {msg.text}{msg.href && <> <Link href={msg.href} className="btn-link">Abrir ficha</Link></>}
          </span>
        )}
      </div>
    </form>
  );
}

/** Excluir cliente (só sócio). Se houver processos/lançamentos ligados, pede uma segunda confirmação. */
export function DeleteClientButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button type="button" className="btn-ghost text-danger" disabled={pending}
        onClick={async () => {
          if (!(await confirmar(`Excluir o cliente "${name}"? Essa ação não pode ser desfeita.`))) return;
          setErr(null);
          start(async () => {
            let r = await deleteClientV2(id);
            if (!r.ok && r.precisaConfirmar) {
              if (!(await confirmar({ titulo: "Continuar mesmo assim?", texto: r.error, ok: "Continuar" }))) return;
              r = await deleteClientV2(id, true);
            }
            if (r.ok) { router.push("/app/clientes"); router.refresh(); }
            else setErr(r.error);
          });
        }}>
        {pending ? "Excluindo…" : "Excluir cliente"}
      </button>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
    </span>
  );
}
