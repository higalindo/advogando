"use client";
import { useState } from "react";
import { Demo } from "./demo";
import { montarDados } from "./dados";
import { hojeEmBrasilia } from "./formato";

/** Demonstração com os dados fictícios montados no próprio navegador (usada pela página inicial, carregada sob demanda). */
export default function DemoLocal() {
  const [dados] = useState(() => montarDados(hojeEmBrasilia()));
  return <Demo dados={dados} />;
}
