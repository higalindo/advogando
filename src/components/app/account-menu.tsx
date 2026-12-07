"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { Bell, CreditCard, Building2, LogOut, Monitor, Sun, Moon, Rows3, Rows4, ArrowLeftRight, Check, SlidersHorizontal, Gift, KeyRound } from "lucide-react";
import { useDismiss } from "@/lib/use-hotkeys";
import { useFitDetails } from "@/components/app/fit-panel";
import { setDensity, switchOffice } from "@/app/app/_actions/shell";

type Theme = "auto" | "light" | "dark";
type Density = "conforto" | "compacta";

const THEME_KEY = "adv-theme";
const DENSITY_KEY = "adv-density";

function applyTheme(v: Theme) {
  try { if (v === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v); } catch { /* ok */ }
  const dark = v === "dark" || (v === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function applyDensity(v: Density) {
  try { if (v === "conforto") localStorage.removeItem(DENSITY_KEY); else localStorage.setItem(DENSITY_KEY, v); } catch { /* ok */ }
  document.documentElement.classList.toggle("dense", v === "compacta");
}

/**
 * Ao sair, apaga do navegador o que tem dados de cliente/processo: rascunhos da Agenda e itens recentes.
 * Tema e densidade ficam (são do aparelho, não da pessoa).
 */
function limparDadosLocais() {
  try {
    const apagar: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("advogando:agenda:rascunho:") || k === "adv-recentes")) apagar.push(k);
    }
    apagar.forEach((k) => localStorage.removeItem(k));
  } catch { /* ok */ }
}

/** Menu da conta: tema, densidade, avisos, plano, trocar escritório e sair. */
export function AccountMenu({ name, email, officeName, role, initialDensity, officeId, offices = [] }: {
  name: string; email: string; officeName: string; role: "owner" | "admin" | "member"; initialDensity?: Density | null;
  /** Escritório aberto agora e os outros da pessoa (lista vazia esconde "Trocar escritório"). */
  officeId?: string; offices?: { id: string; name: string }[];
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  const router = useRouter();
  useDismiss(ref, path);
  const panelRef = useRef<HTMLDivElement>(null);
  useFitDetails(ref, panelRef);
  const [theme, setTheme] = useState<Theme>("auto");
  const [density, setDens] = useState<Density>(initialDensity ?? "conforto");
  const [switching, startSwitch] = useTransition();
  const [alvo, setAlvo] = useState<string | null>(null);
  const [switchErr, setSwitchErr] = useState<string | null>(null);
  // Depois de trocar, a página recarrega com o novo escritório; se em alguns segundos ele não mudar, avisa.
  const officeRef = useRef(officeId);
  officeRef.current = officeId;
  useEffect(() => {
    if (!alvo || switching) return;
    if (alvo === officeId) { setAlvo(null); return; }
    const t = setTimeout(() => {
      if (officeRef.current !== alvo) setSwitchErr("Não foi possível trocar de escritório agora. Saia e entre de novo.");
      setAlvo(null);
    }, 4000);
    return () => clearTimeout(t);
  }, [alvo, officeId, switching]);
  useEffect(() => {
    try {
      const t = localStorage.getItem(THEME_KEY);
      setTheme(t === "dark" || t === "light" ? t : "auto");
      // Chegando por navegação no cliente (ex.: do site público), o script inline do shell não roda: aplica aqui.
      document.documentElement.classList.toggle("dark", t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches));
      const d = localStorage.getItem(DENSITY_KEY);
      // O banco vale quando o aparelho ainda não tem escolha própria.
      const eff: Density = d === "compacta" ? "compacta" : d === null && initialDensity === "compacta" ? "compacta" : "conforto";
      setDens(eff);
      document.documentElement.classList.toggle("dense", eff === "compacta");
    } catch { /* ok */ }
  }, [initialDensity]);
  // Tema automático acompanha o sistema enquanto a página está aberta.
  useEffect(() => {
    if (theme !== "auto") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => document.documentElement.classList.toggle("dark", mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [theme]);

  const close = () => { if (ref.current) ref.current.open = false; };
  const onKey = (e: KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key === "Escape") { close(); ref.current?.querySelector("summary")?.focus(); }
  };
  const initial = (name || email || "?").trim().slice(0, 1).toUpperCase();
  const papel = role === "owner" ? "Titular" : role === "admin" ? "Sócio(a)" : "Equipe";
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-ui text-ink hover:bg-sunken focus:bg-sunken focus:outline-none";
  const seg = (on: boolean) => `flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold ${on ? "bg-ink text-sheet" : "text-ink-2 hover:bg-sunken"}`;

  return (
    <details ref={ref} className="relative" onKeyDown={onKey}>
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg py-1 pl-1 pr-1 transition-quick hover:bg-sheet hover:shadow-sheet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:pr-2.5 [&::-webkit-details-marker]:hidden"
        aria-label={`Conta de ${name || email} (${papel})`} title={email}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 font-display text-[0.9375rem] font-semibold text-brand-700" aria-hidden>{initial}</span>
        <span className="hidden min-w-0 max-w-[11rem] text-left leading-tight md:block" aria-hidden>
          <span className="block truncate text-ui text-ink">{(name || email).split(" ").slice(0, 2).join(" ")}</span>
          <span className="block truncate text-caption text-muted">{papel} · {officeName}</span>
        </span>
      </summary>
      <div ref={panelRef} className="card absolute right-0 z-40 mt-2 max-h-[calc(100dvh-5rem)] w-72 overflow-y-auto p-2 shadow-raised">
        <div className="border-b border-line px-3 pb-2 pt-1">
          <p className="truncate text-ui text-ink">{name || email}</p>
          {name && <p className="truncate text-small text-muted">{email}</p>}
          <p className="mt-1.5 truncate text-caption text-muted"><span className="text-ink-2">{officeName}</span> · {papel}</p>
        </div>

        <fieldset className="px-3 pt-3">
          <legend className="eyebrow mb-1.5">Tema</legend>
          <div className="flex gap-1 rounded-xl border border-line p-1" role="radiogroup" aria-label="Tema">
            {([["auto", "Sistema", Monitor], ["light", "Claro", Sun], ["dark", "Escuro", Moon]] as const).map(([k, l, Icon]) => (
              <button key={k} type="button" role="radio" aria-checked={theme === k} className={seg(theme === k)}
                onClick={() => { setTheme(k); applyTheme(k); }}>
                <Icon size={13} aria-hidden />{l}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="px-3 pb-2 pt-3">
          <legend className="eyebrow mb-1.5">Densidade das listas</legend>
          <div className="flex gap-1 rounded-xl border border-line p-1" role="radiogroup" aria-label="Densidade">
            {([["conforto", "Confortável", Rows3], ["compacta", "Compacta", Rows4]] as const).map(([k, l, Icon]) => (
              <button key={k} type="button" role="radio" aria-checked={density === k} className={seg(density === k)}
                onClick={() => { setDens(k); applyDensity(k); setDensity(k).catch(() => {}); }}>
                <Icon size={13} aria-hidden />{l}
              </button>
            ))}
          </div>
        </fieldset>

        {offices.length > 1 && (
          <div className="border-t border-line px-1 pb-1 pt-2">
            <p className="eyebrow flex items-center gap-1.5 px-2 pb-1"><ArrowLeftRight size={12} aria-hidden />Trocar escritório</p>
            <ul aria-label="Seus escritórios">
              {offices.map((o) => {
                const atual = o.id === officeId;
                return (
                  <li key={o.id}>
                    <button type="button" className={item} disabled={atual || switching} aria-current={atual ? "true" : undefined}
                      onClick={() => {
                        setSwitchErr(null);
                        setAlvo(o.id);
                        startSwitch(async () => {
                          const r = await switchOffice(o.id).catch(() => ({ ok: false as const, error: "Não foi possível trocar agora." }));
                          if (!r.ok) { setSwitchErr(r.error); setAlvo(null); return; }
                          router.push("/app/hoje");
                          router.refresh();
                        });
                      }}>
                      <span className="min-w-0 flex-1 truncate">{o.name}</span>
                      {atual ? <Check size={14} className="text-brand" aria-hidden /> : switching && alvo === o.id ? <span className="text-xs text-muted">Abrindo…</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            {switchErr && <p role="alert" className="px-2 pb-1 text-xs text-danger">{switchErr}</p>}
          </div>
        )}

        <div className="mt-1 border-t border-line pt-1">
          <Link href="/app/notificacoes?aba=preferencias" onClick={close} className={item}><Bell size={15} strokeWidth={1.5} aria-hidden />Avisos e aparelhos</Link>
          {role !== "member" && <Link href="/app/escritorio?parte=plano" onClick={close} className={item}><CreditCard size={15} strokeWidth={1.5} aria-hidden />Plano e cobrança</Link>}
          <Link href="/app/escritorio?parte=preferencias" onClick={close} className={item}><SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden />Minhas preferências</Link>
          <Link href="/app/conta/senha" onClick={close} className={item}><KeyRound size={15} strokeWidth={1.5} aria-hidden />Senha e acesso</Link>
          <Link href="/app/escritorio?parte=indique" onClick={close} className={item}><Gift size={15} strokeWidth={1.5} aria-hidden />Indique um colega</Link>
          <Link href="/app/escritorio" onClick={close} className={item}><Building2 size={15} strokeWidth={1.5} aria-hidden />Escritório</Link>
          <form action="/auth/sair" method="post" onSubmit={limparDadosLocais}>
            <button type="submit" className={`${item} text-danger`}><LogOut size={15} strokeWidth={1.5} aria-hidden />Sair</button>
          </form>
        </div>
      </div>
    </details>
  );
}
