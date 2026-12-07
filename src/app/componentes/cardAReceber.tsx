import Link from "next/link";
import styles from "@/app/styles/cardAReceber.module.css";

type Props = {
  total: number;
};

// Fica ao lado do card de saldo no dashboard. Server component: sem estado.
export default function CardAReceber({ total }: Props) {
  return (
    <Link
      href="/lancamento/receber"
      className={styles.card}
      aria-label="Ver contas a receber"
    >
      <span className={styles.titulo}>A receber</span>

      <strong className={styles.valor}>
        {total.toLocaleString("pt-BR", {
          style: "currency",
          currency: "BRL",
        })}
      </strong>

      <span className={styles.acesso}>Ver contas →</span>
    </Link>
  );
}
