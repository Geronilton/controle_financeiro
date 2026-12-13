"use server";

import { prisma } from "@/app/lib/prisma";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import {
  criarSessao,
  encerrarSessao,
} from "@/app/lib/auth";
import { Prisma } from "@prisma/client";

type EstadoForm = {
  erro?: string;
  nome?: string;
  email?: string;
} | null;

const TAMANHO_MINIMO_SENHA = 6;
const TAMANHO_MAXIMO_SENHA_BYTES = 72; // o bcrypt ignora o que passa disso

export async function Login_usuario(
  _estado: EstadoForm,
  formData: FormData
): Promise<EstadoForm> {
  const email =
    formData.get("email")?.toString().trim().toLowerCase() ?? "";
  const senha = formData.get("senha")?.toString() ?? "";

  if (!email || !senha) {
    return { erro: "E-mail e senha são obrigatórios.", email };
  }

  const usuario = await prisma.usuario.findUnique({
    where: { email },
  });

  const senhaValida = usuario
    ? await bcrypt.compare(senha, usuario.senhaHash)
    : false;

  // Mesma mensagem para e-mail inexistente e senha errada
  if (!usuario || !senhaValida) {
    return { erro: "E-mail ou senha inválidos.", email };
  }

  await criarSessao(usuario.id);

  redirect("/");
}

export async function Cadastrar_usuario(
  _estado: EstadoForm,
  formData: FormData
): Promise<EstadoForm> {
  const nome = formData.get("nome")?.toString().trim() ?? "";
  // Mesmo tratamento do login: senão o login nunca acha o usuário
  const email =
    formData.get("email")?.toString().trim().toLowerCase() ?? "";
  const senha = formData.get("senha")?.toString() ?? "";

  if (!nome) return { erro: "Nome é obrigatório.", nome, email };
  if (!email) return { erro: "E-mail é obrigatório.", nome, email };
  if (!senha) return { erro: "Senha é obrigatória.", nome, email };

  if (senha.length < TAMANHO_MINIMO_SENHA) {
    return {
      erro: `A senha deve ter pelo menos ${TAMANHO_MINIMO_SENHA} caracteres.`,
      nome,
      email,
    };
  }

  if (Buffer.byteLength(senha, "utf8") > TAMANHO_MAXIMO_SENHA_BYTES) {
    return { erro: "A senha é longa demais (máximo de 72 caracteres).", nome, email };
  }

  const usuarioExistente = await prisma.usuario.findUnique({
    where: { email },
  });

  if (usuarioExistente) {
    return { erro: "E-mail já cadastrado.", nome, email };
  }

  const senhaHash = await bcrypt.hash(senha, 10);

  try {
    await prisma.usuario.create({
      data: {
        nome,
        email,
        senhaHash,

        participantes: {
          create: {
            nome: "Eu",
          },
        },
        contasFinanceiras: {
          create: {
            nome: "Carteira",
          },
        },
        categorias: {
          createMany: {
            data: [
              { nome: "Mercado", tipo: "SAIDA" },
              { nome: "Eletronicos", tipo: "SAIDA" },
              { nome: "Compras avulsas", tipo: "SAIDA" },
              { nome: "Shoppe", tipo: "SAIDA" },
              { nome: "Compras pela internet", tipo: "SAIDA" },
              { nome: "Venda", tipo: "ENTRADA" },
              { nome: "Emprestimo", tipo: "ENTRADA" },
              { nome: "Salario", tipo: "ENTRADA" },
              { nome: "Freelancer", tipo: "ENTRADA" },
            ],
          },
        },
      },
    });
  } catch (e) {
    // Dois cadastros ao mesmo tempo com o mesmo e-mail
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return { erro: "E-mail já cadastrado.", nome, email };
    }

    throw e;
  }

  redirect("/usuario/login");
}


export async function Logout_usuario() {
  await encerrarSessao();

  redirect("/usuario/login");
}







// await prisma.usuario.create({
//   data: {
//     nome,
//     email,
//     senhaHash,

//     participantes: {
//       create: {
//         nome: "Eu",
//       },
//     },

//     contasFinanceiras: {
//       create: {
//         nome: "Carteira",
//       },
//     },

//     categorias: {
//       createMany: {
//         data: [
//           { nome: "Alimentação", tipo: "SAIDA" },
//           { nome: "Transporte", tipo: "SAIDA" },
//           { nome: "Salário", tipo: "ENTRADA" },
//         ],
//       },
//     },
//   },
// });