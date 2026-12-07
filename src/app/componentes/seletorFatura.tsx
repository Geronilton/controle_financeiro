"use client";

import { useRouter } from "next/navigation";
import SeletorPeriodo from "./seletorPeriodo";
import styles from "../styles/seletorFatura.module.css";

type Participante = {
  id: number;
  nome: string;
};

type Conta = {
  id: number;
  nome: string;
};

type Props = {
  participantes: Participante[];
  participanteSelecionado: string;
  contas: Conta[];
  contaSelecionada: string;
  mes: number;
  ano: number;
};

export default function SeletorFatura({
  participantes,
  participanteSelecionado,
  contas,
  contaSelecionada,
  mes,
  ano,
}: Props) {
  const router = useRouter();

  // Navegação de conta e participante: mantém mês e ano na URL
  function navegar(novos: Partial<{ participante: string; conta: string }>) {
    const params = new URLSearchParams({
      participante: participanteSelecionado,
      conta: contaSelecionada,
      mes: String(mes),
      ano: String(ano),
    });

    for (const [chave, valor] of Object.entries(novos)) {
      params.set(chave, String(valor));
    }

    router.push(`/fatura?${params.toString()}`);
  }

  return (
    <div className={styles.seletor}>
      {/* CONTAS (clicar na conta ativa volta para todas) */}

      <div className={styles.participantes}>
        {contas.map((conta) => (
          <button
            key={conta.id}
            type="button"
            onClick={() =>
              navegar({
                conta:
                  contaSelecionada === conta.id.toString()
                    ? "todas"
                    : conta.id.toString(),
              })
            }
            className={
              contaSelecionada === conta.id.toString()
                ? styles.participanteAtivo
                : styles.participante
            }
          >
            {conta.nome}
          </button>
        ))}
      </div>

      {/* PARTICIPANTES */}

      <div className={styles.participantes}>
        <button
          type="button"
          onClick={() => navegar({ participante: "todos" })}
          className={
            participanteSelecionado === "todos"
              ? styles.participanteAtivo
              : styles.participante
          }
        >
          Todos
        </button>

        {participantes.map((participante) => (
          <button
            key={participante.id}
            type="button"
            onClick={() =>
              navegar({ participante: participante.id.toString() })
            }
            className={
              participanteSelecionado === participante.id.toString()
                ? styles.participanteAtivo
                : styles.participante
            }
          >
            {participante.nome}
          </button>
        ))}
      </div>

      {/* MESES E ANO */}

      <SeletorPeriodo
        mes={mes}
        ano={ano}
        rota="/fatura"
        parametros={{
          participante: participanteSelecionado,
          conta: contaSelecionada,
        }}
      />
    </div>
  );
}