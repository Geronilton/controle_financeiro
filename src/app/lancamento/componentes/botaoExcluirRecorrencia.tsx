"use client";

import { useState, useTransition } from "react";
import { Excluir_recorrencia } from "@/app/actions/lancamento";

type Props = {
  recorrenciaId: number;
  descricao: string;
  className?: string;
};

export default function BotaoExcluirRecorrencia({
  recorrenciaId,
  descricao,
  className,
}: Props) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  function executar() {
    const confirmou = window.confirm(
      `Excluir a recorrência "${descricao}"?\n\n` +
        "Ela deixa de gerar novas cobranças. As cobranças já geradas serão mantidas."
    );

    if (!confirmou) return;

    setErro(null);

    startTransition(async () => {
      const resultado = await Excluir_recorrencia(recorrenciaId);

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
        {pendente ? "Excluindo..." : "Excluir"}
      </button>

      {erro && (
        <small role="alert" style={{ color: "var(--mireis-vermelho)" }}>
          {erro}
        </small>
      )}
    </>
  );
}