"use client";

import { useState, useTransition } from "react";
import {
  Ativar_recorrencia,
  Pausar_recorrencia,
} from "@/app/actions/lancamento";

type Props = {
  recorrenciaId: number;
  acao: "pausar" | "ativar";
  className?: string;
};

export default function BotaoPausarRecorrencia({
  recorrenciaId,
  acao,
  className,
}: Props) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  function executar() {
    setErro(null);

    startTransition(async () => {
      const resultado =
        acao === "pausar"
          ? await Pausar_recorrencia(recorrenciaId)
          : await Ativar_recorrencia(recorrenciaId);

      if (resultado?.erro) setErro(resultado.erro);
    });
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={executar}
        disabled={pendente}
      >
        {pendente ? "Aguarde..." : acao === "pausar" ? "Pausar" : "Ativar"}
      </button>

      {erro && (
        <small role="alert" style={{ color: "var(--mireis-vermelho)" }}>
          {erro}
        </small>
      )}
    </>
  );
}
