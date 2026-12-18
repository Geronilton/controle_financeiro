import { Listar_recorrencias } from "@/app/actions/lancamento";
import Link from "next/link";
import styles from "@/app/styles/listagem.module.css";
import { formatarData } from "../lib/formatarData";
import BotaoPausarRecorrencia from "@/app/lancamento/componentes/botaoPausarRecorrencia";
import BotaoExcluirRecorrencia from "@/app/lancamento/componentes/botaoExcluirRecorrencia";

export default async function ListarRecorrencias() {
  const recorrencias = await Listar_recorrencias();

  return (
    <section className={styles.container}>
      <div className={styles.header}>
        <div>
          <h2>Recorrências</h2>
          <p>Veja suas despesas e receitas recorrentes</p>
        </div>
      </div>

      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Descrição</th>
              <th>Valor</th>
              <th>Periodicidade</th>
              <th>Vencimento</th>
              <th>Status</th>
              <th>Ações</th>
            </tr>
          </thead>

          <tbody>
            {recorrencias.length === 0 ? (
              <tr>
                <td colSpan={6} className={styles.empty}>
                  Nenhuma recorrência cadastrada.
                </td>
              </tr>
            ) : (
              recorrencias.map((recorrencia) => (
                <tr key={recorrencia.id}>
                  <td>
                    <strong>{recorrencia.descricao}</strong>
                  </td>

                  <td>R$ {Number(recorrencia.valor).toFixed(2)}</td>

                  <td>{recorrencia.periodicidade}</td>

                  <td>{formatarData(recorrencia.vencimento)}</td>

                  <td>{recorrencia.ativo ? "Ativa" : "Pausada"}</td>

                  <td>
                    <div className={styles.actions}>

                      <BotaoPausarRecorrencia
                        recorrenciaId={recorrencia.id}
                        acao={recorrencia.ativo ? "pausar" : "ativar"}
                        className={
                          recorrencia.ativo
                            ? styles.deleteButton
                            : styles.editButton
                        }
                      />

                    {recorrencia.lancamentoId !== null && (
                        <Link
                          href={`/lancamento/${recorrencia.lancamentoId}`}
                          className={styles.editButton}
                        >
                          Editar
                        </Link>
                      )}

                      <BotaoExcluirRecorrencia
                        recorrenciaId={recorrencia.id}
                        descricao={recorrencia.descricao}
                        className={styles.deleteButton}
                      />
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}