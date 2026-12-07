"use client";

import { useState, useTransition } from "react";
import { Confirmar_recebimento, type GrupoReceber } from "@/app/actions/lancamento";
import { formatarData } from "@/app/lib/formatarData";
import styles from "../../styles/receber.module.css";

const moeda = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function ListaReceber({ grupos }: { grupos: GrupoReceber[] }) {
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();
  const [emAndamento, setEmAndamento] = useState<string | null>(null);

  function receber(item: GrupoReceber["itens"][number]) {
    if (!window.confirm(`Confirmar recebimento de ${moeda(item.valor)}?`)) return;

    setErro(null);
    setEmAndamento(item.id);

    startTransition(async () => {
      const r = await Confirmar_recebimento(item.tipo, item.registroId);
      if ("erro" in r && r.erro) setErro(r.erro);
      setEmAndamento(null);
    });
  }

  if (grupos.length === 0) {
    return <p className={styles.vazio}>Nenhuma conta a receber neste período.</p>;
  }

  return (
    <>
      {erro && (
        <p role="alert" style={{ color: "var(--mireis-vermelho)" }}>{erro}</p>
      )}

      {grupos.map((grupo) => (
        <section key={grupo.conta.id} className={styles.grupo}>
          <div className={styles.grupoTopo}>
            <h2>{grupo.conta.nome}</h2>
            <strong>{moeda(grupo.total)}</strong>
          </div>

          <ul className={styles.lista}>
            {grupo.itens.map((item) => (
              <li key={item.id} className={styles.item}>
                <div>
                  <span>
                    {item.descricao}
                    {item.numParcela && ` · ${item.numParcela}`}
                  </span>
                  <small className={item.atrasada ? styles.atrasada : undefined}>
                    {item.atrasada ? "Atrasada · " : ""}
                    vence {formatarData(item.vencimento)}
                  </small>
                </div>

                <strong>{moeda(item.valor)}</strong>

                <button
                  type="button"
                  onClick={() => receber(item)}
                  disabled={pendente}
                >
                  {emAndamento === item.id ? "Confirmando..." : "Confirmar recebimento"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}