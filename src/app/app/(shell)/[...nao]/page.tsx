import { notFound } from "next/navigation";

/** Qualquer endereço inexistente sob /app responde 404 (renderiza src/app/app/not-found.tsx). */
export default function NaoEncontrado() {
  notFound();
}
