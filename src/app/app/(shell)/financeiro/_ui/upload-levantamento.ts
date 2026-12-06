"use client";
import { createClient } from "@/lib/supabase/client";
import { MAX_COMPROVANTE } from "@/components/app/financeiro/upload";

async function erroDe(res: Response, padrao: string) {
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return j?.error ?? padrao;
}

/** Tipo pelos bytes iniciais (PDF, JPEG, PNG, WEBP, HEIC); null se não for nenhum. O servidor confere de novo. */
async function tipoPelosBytes(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const at = (i: number, ...xs: number[]) => b.length >= i + xs.length && xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(4, 0x66, 0x74, 0x79, 0x70) && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(String.fromCharCode(...b.slice(8, 12)))) return "image/heic";
  return null;
}

/**
 * Envia o comprovante de um levantamento direto ao Storage (URL assinada, até 10 MB) e pede ao servidor
 * para conferir o conteúdo e ligar ao levantamento. Devolve null se deu certo, ou a mensagem de erro.
 */
export async function enviarComprovanteLevantamento(levId: string, file: File): Promise<string | null> {
  if (!file.size) return "Arquivo vazio.";
  if (file.size > MAX_COMPROVANTE) return "Arquivo maior que 10 MB.";
  const url = `/api/financeiro/comprovante-levantamento?levantamento=${encodeURIComponent(levId)}`;
  try {
    const tipo = await tipoPelosBytes(file);
    if (!tipo) return "Envie PDF, JPG, PNG, WEBP ou HEIC.";
    const prep = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ etapa: "url", name: file.name, size: file.size, type: tipo }),
    });
    if (!prep.ok) return await erroDe(prep, "Não foi possível preparar o envio.");
    const { path, token, contentType } = (await prep.json()) as { path: string; token: string; contentType: string };
    const up = await createClient().storage.from("fin-comprovantes").uploadToSignedUrl(path, token, file, { contentType });
    if (up.error) return "Não foi possível enviar o arquivo. Tente de novo.";
    const conf = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ etapa: "confirmar", path, name: file.name }),
    });
    if (!conf.ok) return await erroDe(conf, "Não foi possível ligar o arquivo ao levantamento.");
    return null;
  } catch {
    return "Falha de conexão. Tente de novo.";
  }
}
