import { Skeleton } from "@/components/app/bits";

/** Esqueleto genérico enquanto a tela carrega. O leitor de tela ouve só "Carregando…". */
export function PageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Carregando…</span>
      <div className="mb-6 space-y-3" aria-hidden>
        <div className="h-9 w-56 animate-pulse rounded-lg bg-sunken" />
        <div className="h-3 w-80 max-w-full animate-pulse rounded bg-sunken" />
      </div>
      <div className="grid gap-4 md:grid-cols-2" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-5">
            <div className="mb-4 h-4 w-32 animate-pulse rounded bg-sunken" />
            <Skeleton lines={3} />
          </div>
        ))}
      </div>
    </div>
  );
}
