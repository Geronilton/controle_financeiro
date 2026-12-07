import { Listar_a_receber } from "@/app/actions/lancamento";
import ListaReceber from "@/app/lancamento/componentes/listarReceber";
import SeletorPeriodo from "@/app/componentes/seletorPeriodo";
import styles from "@/app/styles/receber.module.css";

type Props = {
  searchParams: Promise<{ mes?: string; ano?: string }>;
};

export default async function Receber({ searchParams }: Props) {
  const params = await searchParams;
  const hoje = new Date();

  const mes = Number(params.mes) || hoje.getUTCMonth() + 1;
  const ano = Number(params.ano) || hoje.getUTCFullYear();

  const grupos = await Listar_a_receber(mes, ano);

  return (
    <main className={styles.container}>
      <header>
        <h1>Contas a receber</h1>
        <p>Entradas pendentes até o fim do mês selecionado, por conta.</p>
      </header>

      <SeletorPeriodo mes={mes} ano={ano} rota="/lancamento/receber"/>

      <ListaReceber grupos={grupos} />
    </main>
  );
}