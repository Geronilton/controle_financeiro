"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Cadastrar_usuario } from "@/app/actions/usuario";
import styles from "../login/page.module.css";

export default function Cadastro() {
  const [estado, formAction, pendente] = useActionState(
    Cadastrar_usuario,
    null
  );

  return (
    <main className={styles.container}>
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.eyebrow}>
            CONTROLE FINANCEIRO
          </span>

          <h1>Criar conta</h1>

          <p>
            Preencha os dados para começar.
          </p>
        </div>

        <form
          action={formAction}
          className={styles.formulario}
        >
          <div className={styles.campo}>
            <label htmlFor="nome">
              Nome
            </label>

            <input
              id="nome"
              name="nome"
              type="text"
              placeholder="Digite seu nome"
              autoComplete="name"
              defaultValue={estado?.nome}
              required
            />
          </div>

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
            <label htmlFor="password">
              Senha
            </label>

            <input
              id="password"
              name="senha"
              type="password"
              placeholder="Mínimo de 6 caracteres"
              autoComplete="new-password"
              minLength={6}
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
            {pendente ? "Cadastrando..." : "Cadastrar"}
          </button>
        </form>

        <div className={styles.cadastro}>
          <span>Já tem conta?</span>

          <Link
            href="/usuario/login"
            className={styles.botaoSecundario}
          >
            Entrar
          </Link>
        </div>
      </div>
    </main>
  );
}