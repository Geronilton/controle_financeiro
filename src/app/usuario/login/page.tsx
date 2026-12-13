"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Login_usuario } from "@/app/actions/usuario";
import styles from "./page.module.css";

export default function LoginPage() {
  const [estado, formAction, pendente] = useActionState(Login_usuario, null);

  return (
    <main className={styles.container}>
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>
            CONTROLE FINANCEIRO
          </span>

          <h1>Entrar</h1>

          <p>
            Acesse sua conta para continuar.
          </p>
        </div>

        <form
          action={formAction}
          className={styles.formulario}
        >
          <div className={styles.campo}>
            <label htmlFor="email">
              E-mail
            </label>

            <input
              id="email"
              name="email"
              type="email"
              placeholder="seu@email.com"
              autoComplete="email"
              defaultValue={estado?.email}
              required
            />
          </div>

          <div className={styles.campo}>
            <label htmlFor="senha">
              Senha
            </label>

            <input
              id="senha"
              name="senha"
              type="password"
              placeholder="Sua senha"
              autoComplete="current-password"
              required
            />
          </div>

          {estado?.erro && (
            <p role="alert" className={styles.erro}>
              {estado.erro}
            </p>
          )}

          <button
            type="submit"
            className={styles.botao}
            disabled={pendente}
          >
            {pendente ? "Entrando..." : "Entrar"}
          </button>
        </form>

        <div className={styles.cadastro}>
          <span>Ainda não tem conta?</span>

          <Link
            href="/usuario/cadastro"
            className={styles.botaoSecundario}
          >
            Criar conta
          </Link>
        </div>
      </div>
    </main>
  );
}