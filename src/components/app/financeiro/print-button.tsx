"use client";
import { Printer } from "lucide-react";

export function PrintButton({ label = "Imprimir ou salvar em PDF" }: { label?: string }) {
  return (
    <button type="button" className="btn-primary print:hidden" onClick={() => window.print()}>
      <Printer size={14} aria-hidden className="mr-1 inline" />{label}
    </button>
  );
}
