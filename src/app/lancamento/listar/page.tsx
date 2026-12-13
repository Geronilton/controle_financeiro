import Link from "next/link";
import { Listar_lancamento } from "@/app/actions/lancamento";
import styles from "@/app/styles/listarLancamento.module.css";
import { exigirUsuarioId } from "@/app/lib/auth";
import { formatarData } from "@/app/lib/formatarData";
import BotaoExcluirLancamento from "../componentes/botãoExcluirLancamento";
import BotaoPausarRecorrencia from "../componentes/botaoPausarRecorrencia";

type Props = {
  searchParams: Promise<{
    tipo?: string;
  }>;
};

const ABAS = [
  { tipo: "SAIDA", rotulo: "Saídas" },
  { tipo: "ENTRADA", rotulo: "Entradas" },
] as const;

export default async function ListarLancamento({
  searchParams,
}: Props) {

  const usuarioId = await exigirUsuarioId();
  const { tipo } = await searchParams;

  // "Saídas" é a aba padrão; qualquer valor diferente de ENTRADA cai nela
const tipoAtivo =
  tipo === "ENTRADA" || tipo === "SAIDA" ? tipo : undefined;

const lancamentosExibidos = await Listar_lancamento(undefined, tipoAtivo);

  return (
    <section className={styles.container}>
      <div className={styles.header}>
        <div>
          <h2>Lançamentos</h2>

          <p>Movimentações financeiras</p>
        </div>

        <span className={styles.total}>
          {lancamentosExibidos.length} lançamento(s)
        </span>
      </div>

    <nav className={styles.abas} aria-label="Tipo de lançamento">
      {ABAS.map((aba) => {
        const ativa = tipoAtivo === aba.tipo;

        return (
          <Link
            key={aba.tipo}
            href={ativa ? "/lancamento/listar" : `/lancamento/listar?tipo=${aba.tipo}`}
            className={ativa ? styles.abaAtiva : styles.aba}
            aria-current={ativa ? "page" : undefined}
          >
            {aba.rotulo}
          </Link>
        );
      })}
    </nav>

    {lancamentosExibidos.length === 0 && (
      <p className={styles.vazio}>
        {tipoAtivo ? "Nenhum lançamento nesta aba." : "Nenhum lançamento."}
      </p>
    )}
    
      <div className={styles.lista}>
        {lancamentosExibidos.map((lancamento) => {
          const recorrente = !!lancamento.recorrenciaId;

          return (
            <article
              key={lancamento.id}
              className={`${styles.card} ${
                lancamento.tipo === "ENTRADA"
                  ? styles.entrada
                  : styles.saida
              }`}
            >
              <div className={styles.cardPrincipal}>
                <div className={styles.info}>
                  <span className={styles.tipo}>
                    {lancamento.tipo}
                  </span>

                  <h3>{lancamento.descricao}</h3>
                </div>

                <strong
                  className={`${styles.valor} ${
                    lancamento.tipo === "ENTRADA"
                      ? styles.valorEntrada
                      : styles.valorSaida
                  }`}
                >
                  {lancamento.tipo === "ENTRADA"
                    ? "+"
                    : "-"}{" "}
                  R${" "}
                  {Number(lancamento.valor).toFixed(2)}
                </strong>
              </div>

              <div className={styles.detalhes}>
                <div>
                  <span>Data</span>

                  <strong>
                   {formatarData(lancamento.dataLancamento)}
                  </strong>
                </div>

                <div>
                  <span>Status</span>

                  <strong className={styles.status}>
                    {lancamento.status}
                  </strong>
                </div>

                <div>
                  <span>Pagamento</span>

                  <strong>
                    {lancamento.formaPagamento ??
                      "Não informado"}
                  </strong>
                </div>

                {lancamento.dataVencimento && (
                  <div>
                    <span>Vencimento</span>

                    <strong>
                      {formatarData(lancamento.dataVencimento)}
                    </strong>
                  </div>
                )}

                <div>
                  <span>Valor pago</span>

                  <strong>
                    R${" "}
                    {Number(
                      lancamento.valorPago
                    ).toFixed(2)}
                  </strong>
                </div>
              </div>

              <div className={styles.acoes}>
                {/* Toda edição, inclusive de recorrência, é feita no lançamento */}
                <Link
                  href={`/lancamento/${lancamento.id}`}
                  className={styles.editar}
                >
                  Editar
                </Link>

                {recorrente ? (
                  <BotaoPausarRecorrencia
                    recorrenciaId={lancamento.recorrenciaId!}
                    acao="pausar"
                    className={styles.apagar}
                  />
                ) : (
                 <BotaoExcluirLancamento
                  id={lancamento.id}
                  descricao={lancamento.descricao}
                  tipo={lancamento.tipo}
                  afetaSaldo={lancamento.status === "PAGO" && lancamento.contaFinanceiraId != null}
                />
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}