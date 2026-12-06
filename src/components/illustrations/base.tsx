import { useId, type ReactNode, type SVGProps } from "react";

/**
 * Base das ilustrações de traço do Advogando (componentes de servidor, sem JS no cliente).
 * Estilo: traço fino de 1.4px em `currentColor` (defina a cor com `text-*`, ex. `text-ink-2` ou `text-muted`),
 * folhas em papel claro, sombra de chão discreta e UM único destaque na cor da marca.
 * Decorativas por padrão (`aria-hidden`); passe `title` quando a imagem carregar sentido próprio.
 * Tudo usa variáveis do tema, então acompanha o modo escuro sem ajustes.
 */
export type IlustracaoProps = Omit<SVGProps<SVGSVGElement>, "children" | "width" | "height"> & {
  /** Largura/altura em px (ou qualquer valor CSS). Padrão: 160. */
  size?: number | string;
  /** Texto acessível. Sem ele, a ilustração fica oculta para leitores de tela. */
  title?: string;
  className?: string;
};

/** Paleta comum — fallbacks garantem bom resultado mesmo fora do tema. */
export const PAPEL = "var(--color-sheet, #fffdf9)";
export const PAPEL_FUNDO = "var(--color-sunken, #efe9df)";
export const ACENTO = "var(--color-brand-400, #0e9f8e)";
export const ACENTO_SUAVE = "var(--color-brand-50, #e8f4f1)";
/** Opacidade das linhas de texto/detalhe, para o desenho respirar. */
export const DETALHE = 0.42;

export function Ilustracao({
  size = 160,
  title,
  className,
  children,
  ...rest
}: IlustracaoProps & { children: ReactNode }) {
  const id = useId();
  const titleId = `${id}-t`;
  return (
    <svg
      viewBox="0 0 160 160"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-labelledby={title ? titleId : undefined}
      focusable="false"
      {...rest}
    >
      {title ? <title id={titleId}>{title}</title> : null}
      {children}
    </svg>
  );
}

/** Sombra de chão: elipse suave que assenta o objeto no papel. */
export function Chao({ cx = 80, cy = 136, rx = 50 }: { cx?: number; cy?: number; rx?: number }) {
  return <ellipse cx={cx} cy={cy} rx={rx} ry={4.5} fill={PAPEL_FUNDO} stroke="none" />;
}
