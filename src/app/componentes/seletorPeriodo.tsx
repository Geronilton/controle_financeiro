"use client";
import { usePathname, useRouter } from "next/navigation";
import styles from "../styles/seletorFatura.module.css";

const meses = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

type Props = {
  mes: number;
  ano: number;
  rota?: string; 
  parametros?: Record<string, string>;
};

export default function SeletorPeriodo({ mes: mesProp, ano:anoProp, rota, parametros = {} }: Props) {
  const router = useRouter();
  const pathname = usePathname();

  // Garante número, mesmo que a página mande texto
  const mes = Number(mesProp);
  const ano = Number(anoProp);

  const destino = rota ? (rota.startsWith("/") ? rota : `/${rota}`) : pathname;

  function alterarMes(novoMes: number, novoAno: number) {
    const params = new URLSearchParams({
      ...parametros,
      mes: String(novoMes),
      ano: String(novoAno),
    });
    router.push(`${rota}?${params.toString()}`);
  }

  return (
    <div>
      <div className={styles.mesesContainer}>
        <button
          type="button"
          className={styles.navegar}
          aria-label="Mês anterior"
          onClick={() => (mes === 1 ? alterarMes(12, ano - 1) : alterarMes(mes - 1, ano))}
        >
          ←
        </button>

        <div className={styles.meses}>
          {meses.map((nome, i) => (
            <button
              key={nome}
              type="button"
              className={i + 1 === mes ? styles.mesAtivo : styles.mes}
              onClick={() => alterarMes(i + 1, ano)}
            >
              {nome}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={styles.navegar}
          aria-label="Próximo mês"
          onClick={() => (mes === 12 ? alterarMes(1, ano + 1) : alterarMes(mes + 1, ano))}
        >
          →
        </button>
      </div>

      <div className={styles.ano}>
        <span>{ano}</span>
      </div>
    </div>
  );
}