"use server";

import { prisma } from "@/app/lib/prisma";
import {
  TipoLancamento,
  StatusLancamento,
  StatusParcela,
  TipoPagamento,
  OrigemLancamento,
  Periodicidade,
  Prisma,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirUsuarioId } from "../lib/auth";
import { ErroNegocio, type ResultadoAcao } from "../lib/erroNegocio";

// ============================================================================
// TIPOS
// ============================================================================

type Tx = Prisma.TransactionClient;

type DadosLancamento = {
  descricao: string;
  valor: number;
  valorPago: number;
  tipo: TipoLancamento;
  status: StatusLancamento;
  formaPagamento: TipoPagamento | null;
  periodicidade: Periodicidade | null;
  quantidadeParcelas: number;
  dataLancamento: Date;
  dataVencimento: Date | null;
  usuarioId: number;
  categoriaId: number | null;
  contaFinanceiraId: number | null;
  participanteId: number | null;
};

type EstadoLancamento = {
  tipo: TipoLancamento;
  valorPago: number;
  contaFinanceiraId: number | null;
};

type LancamentoComParcelas = Prisma.LancamentoGetPayload<{
  include: {
    parcelas: true;
  };
}>;

type ParcelaLancamento = LancamentoComParcelas["parcelas"][number];

type PagamentoLancamento = {
  tipo: "LANCAMENTO";
  lancamentoId: LancamentoComParcelas["id"];
  valorCentavos: number;
  valorFinalCentavos: number;
  valorPagoAnteriorCentavos: number;
};

type PagamentoParcela = {
  tipo: "PARCELA";
  lancamentoId: LancamentoComParcelas["id"];
  parcelaId: ParcelaLancamento["id"];
  valorCentavos: number;
};

type PagamentoFatura = PagamentoLancamento | PagamentoParcela;

// Só o necessário para identificar a conta (nome e saldo servem à mensagem de erro)
type ContaRef = { id: number; nome?: string; saldo?: unknown };

// Resultado das actions de formulário: erro ou pedido de confirmação do usuário
type ResultadoConfirmavel = ResultadoAcao & { confirmar?: string };

// Lançada para desfazer a transação e pedir confirmação antes de mexer no saldo
class ConfirmacaoNecessaria extends Error {}

export type ItemReceber = {
  id: string;
  tipo: "parcela" | "lancamento";
  registroId: number;
  descricao: string;
  valor: number;
  vencimento: string;
  numParcela: string | null;
  atrasada: boolean;
};

export type GrupoReceber = {
  conta: { id: number; nome: string };
  itens: ItemReceber[];
  total: number;
};

// ============================================================================
// UTILITÁRIOS COMPARTILHADOS
// ============================================================================

const emCentavos = (valor: number) => Math.round(valor * 100);
const deCentavos = (valor: number) => valor / 100;

const OPCOES_SERIALIZABLE = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};

const TELAS_FINANCEIRAS = [
  "/",
  "/lancamento",
  "/lancamento/listar",
  "/recorrencias",
  "/conta-financeira",
  "/fatura",
  "/receber",
];

function revalidarTelas() {
  for (const tela of TELAS_FINANCEIRAS) revalidatePath(tela);
}

async function usuarioAutenticado(): Promise<number> {
  const usuarioId = await exigirUsuarioId();
  if (usuarioId === null) {
    throw new Error("Usuário não autenticado.");
  }
  return usuarioId;
}

// Período do mês em UTC: [inicio, fim)
function periodoDoMes(mes: number, ano: number) {
  return {
    inicio: new Date(Date.UTC(ano, mes - 1, 1)),
    fim: new Date(Date.UTC(ano, mes, 1)),
  };
}

function somarDias(data: Date, dias: number): Date {
  const resultado = new Date(data);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado;
}

function contaDoSaldo(l: {
  contaPagamentoId: number | null;
  contaFinanceiraId: number | null;
}) {
  return l.contaPagamentoId ?? l.contaFinanceiraId;
}

// Soma meses mantendo o dia, limitado ao último dia do mês de destino
// (31/01 + 1 mês = 28/02, e não 03/03). Tudo em UTC.
function somarMeses(dataBase: Date, meses: number): Date {
  const diaOriginal = dataBase.getUTCDate();

  const resultado = new Date(dataBase);
  resultado.setUTCDate(1);
  resultado.setUTCMonth(resultado.getUTCMonth() + meses);

  const ultimoDia = new Date(
    Date.UTC(resultado.getUTCFullYear(), resultado.getUTCMonth() + 1, 0)
  ).getUTCDate();

  resultado.setUTCDate(Math.min(diaOriginal, ultimoDia));

  return resultado;
}

function idOpcional(formData: FormData, campo: string): number | null {
  const valor = formData.get(campo);
  return valor ? Number(valor) : null;
}

const moeda = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// O formulário reenvia a action com confirmado=1 depois que o usuário aceita
const confirmacaoDada = (formData: FormData) =>
  formData.get("confirmado") === "1";

// Antes de mexer no saldo: sem confirmação, desfaz a transação e pede ao usuário
function exigirConfirmacao(confirmado: boolean, mensagem: string) {
  if (!confirmado) throw new ConfirmacaoNecessaria(mensagem);
}

// "A receber": parcelas pendentes de entradas parceladas e entradas simples
// pendentes, de contas ativas. `ate` (exclusivo) limita pelo vencimento.
function filtroParcelasAReceber(usuarioId: number, ate?: Date) {
  return {
    status: StatusParcela.PENDENTE,
    ...(ate && { vencimento: { lt: ate } }),
    lancamento: {
      usuarioId,
      tipo: TipoLancamento.ENTRADA,
      quantidadeParcelas: { gt: 1 },
      status: { not: StatusLancamento.CANCELADO },
      contaFinanceira: { ativo: true },
    },
  };
}

function filtroEntradasAReceber(usuarioId: number, ate?: Date) {
  return {
    usuarioId,
    tipo: TipoLancamento.ENTRADA,
    status: StatusLancamento.PENDENTE,
    quantidadeParcelas: { lte: 1 },
    // Entrada simples sem vencimento não entra (cartão sempre tem vencimento)
    dataVencimento: ate ? { lt: ate } : { not: null },
    contaFinanceira: { ativo: true },
  };
}

// Conta do usuário (por padrão, só ativas)
async function obterConta(
  tx: Tx,
  usuarioId: number,
  contaId: number,
  apenasAtiva = true
) {
  const conta = await tx.contaFinanceira.findFirst({
    where: {
      id: contaId,
      usuarioId,
      ...(apenasAtiva && { ativo: true }),
    },
  });

  if (!conta) {
    throw new ErroNegocio("Conta financeira não encontrada.");
  }

  return conta;
}

// Categoria e participante precisam pertencer ao usuário da sessão
async function validarVinculos(
  tx: Tx,
  usuarioId: number,
  vinculos: { categoriaId: number | null; participanteId: number | null }
) {
  if (vinculos.categoriaId !== null) {
    const existe = await tx.categoria.count({
      where: { id: vinculos.categoriaId, usuarioId },
    });
    if (!existe) throw new ErroNegocio("Categoria não encontrada.");
  }

  if (vinculos.participanteId !== null) {
    const existe = await tx.participante.count({
      where: { id: vinculos.participanteId, usuarioId },
    });
    if (!existe) throw new ErroNegocio("Participante não encontrado.");
  }
}

// ----------------------------------------------------------------------------
// Saldo: único ponto de alteração
// ----------------------------------------------------------------------------

// deltaCentavos > 0 credita; < 0 debita (com checagem atômica de saldo).
async function ajustarSaldo(
  tx: Tx,
  usuarioId: number,
  conta: ContaRef,
  deltaCentavos: number,
  opcoes: {
    exigirAtiva?: boolean;
    mensagemSaldoInsuficiente?: (disponivel: string) => string;
  } = {}
) {
  if (deltaCentavos === 0) return;

  const { exigirAtiva = true, mensagemSaldoInsuficiente } = opcoes;
  const valor = Math.abs(deltaCentavos) / 100;
  const filtroConta = {
    id: conta.id,
    usuarioId,
    ...(exigirAtiva && { ativo: true }),
  };

  if (deltaCentavos > 0) {
    const { count } = await tx.contaFinanceira.updateMany({
      where: filtroConta,
      data: { saldo: { increment: valor } },
    });

    if (count === 0) {
      throw new ErroNegocio("Conta financeira não encontrada ou inativa.");
    }

    return;
  }

  const { count } = await tx.contaFinanceira.updateMany({
    where: { ...filtroConta, saldo: { gte: valor } },
    data: { saldo: { decrement: valor } },
  });

  if (count === 0) {
    const disponivel = Number(conta.saldo ?? 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });

    throw new ErroNegocio(
      mensagemSaldoInsuficiente
        ? mensagemSaldoInsuficiente(disponivel)
        : `Saldo insuficiente na conta "${conta.nome ?? ""}" (disponível: ${disponivel}).`
    );
  }
}

// Entrada soma, saída debita
async function movimentarSaldo(
  tx: Tx,
  usuarioId: number,
  conta: ContaRef,
  tipo: TipoLancamento,
  valor: number
) {
  if (valor <= 0) return;

  const centavos = emCentavos(valor);

  await ajustarSaldo(
    tx,
    usuarioId,
    conta,
    tipo === TipoLancamento.ENTRADA ? centavos : -centavos
  );
}

// Efeito real do lançamento no saldo
function efeitoNoSaldo(e: EstadoLancamento): number {
  if (e.contaFinanceiraId === null || e.valorPago <= 0) {
    return 0;
  }

  return e.tipo === TipoLancamento.ENTRADA ? e.valorPago : -e.valorPago;
}

// Diferença entre o efeito novo e o antigo
function calcularAjusteSaldoCentavos(
  efeitoAntigo: number,
  efeitoNovo: number
): number {
  return emCentavos(efeitoNovo) - emCentavos(efeitoAntigo);
}

// ----------------------------------------------------------------------------
// Parcelas
// ----------------------------------------------------------------------------

// Divide o valor total em parcelas sem perder centavos
function calcularValoresParcelas(valor: number, quantidade: number): number[] {
  const totalCentavos = emCentavos(valor);
  const valorBase = Math.floor(totalCentavos / quantidade);
  const resto = totalCentavos % quantidade;

  return Array.from({ length: quantidade }, (_, i) =>
    deCentavos(valorBase + (i < resto ? 1 : 0))
  );
}

function montarParcelas(
  lancamentoId: number,
  valor: number,
  quantidade: number,
  dataBase: Date
) {
  return calcularValoresParcelas(valor, quantidade).map(
    (valorParcela, i) => ({
      lancamentoId,
      numeroParcela: i + 1,
      valorParcela,
      vencimento: somarMeses(dataBase, i),
      status: StatusParcela.PENDENTE,
    })
  );
}

// Trava contra pagamento duplo: só marca se ainda estiver pendente
async function marcarParcelaPaga(
  tx: Tx,
  parcelaId: number,
  lancamentoId: number,
  dataPagamento: Date,
  contaPagamentoId?: number
): Promise<boolean> {
  const { count } = await tx.parcela.updateMany({
    where: {
      id: parcelaId,
      lancamentoId,
      status: StatusParcela.PENDENTE,
    },
    data: {
      status: StatusParcela.PAGO,
      dataPagamento,
      ...(contaPagamentoId !== undefined && { contaPagamentoId }),
    },
  });

  return count === 1;
}

// Recalcula o lançamento pai a partir das parcelas.
// contaFinanceiraId só é gravado quando informado.
async function atualizarLancamentoPai(tx: Tx, lancamentoId: number) {
  const [parcelasPendentes, parcelasPagas] = await Promise.all([
    tx.parcela.count({
      where: { lancamentoId, status: StatusParcela.PENDENTE },
    }),
    tx.parcela.aggregate({
      where: { lancamentoId, status: StatusParcela.PAGO },
      _sum: { valorParcela: true },
    }),
  ]);

  const quitado = parcelasPendentes === 0;

  await tx.lancamento.update({
    where: { id: lancamentoId },
    data: {
      valorPago: Number(parcelasPagas._sum.valorParcela ?? 0),
      status: quitado ? StatusLancamento.PAGO : StatusLancamento.PENDENTE,
      dataPagamento: quitado ? new Date() : null,
    },
  });
}

// ----------------------------------------------------------------------------
// Recorrência
// ----------------------------------------------------------------------------

function proximoVencimento(data: Date, periodicidade: Periodicidade): Date {
  switch (periodicidade) {
    case Periodicidade.DIARIA:
      return somarDias(data, 1);

    case Periodicidade.SEMANAL:
      return somarDias(data, 7);

    case Periodicidade.ANUAL: {
      const proximo = new Date(data);
      proximo.setUTCFullYear(proximo.getUTCFullYear() + 1);
      return proximo;
    }

    case Periodicidade.MENSAL:
    default:
      return somarMeses(data, 1);
  }
}

async function definirRecorrenciaAtiva(
  id: number,
  ativo: boolean
): Promise<ResultadoAcao> {
  const usuarioId = await usuarioAutenticado();

  const { count } = await prisma.recorrencia.updateMany({
    where: { id, usuarioId },
    data: { ativo },
  });

  if (count === 0) {
    return { erro: "Recorrência não encontrada." };
  }

  revalidarTelas();

  return {};
}

// ============================================================================
// DASHBOARD
// ============================================================================

export async function Dados_dashboard() {
  const usuarioId = await usuarioAutenticado();

  const agora = new Date();
  const { inicio: inicioMes, fim: fimMes } = periodoDoMes(
    agora.getUTCMonth() + 1,
    agora.getUTCFullYear()
  );

  const noMes = { gte: inicioMes, lt: fimMes };
  const parcelasPendentesDoMes = {
    status: StatusParcela.PENDENTE,
    vencimento: noMes,
  };

  const [
    contasFinanceiras,
    entradas,
    dividas,
    ultimosLancamentos,
    parcelasAReceber,
    entradasAReceber,
  ] = await Promise.all([
      // Contas financeiras ativas
      prisma.contaFinanceira.findMany({
        where: { usuarioId, ativo: true },
        select: { saldo: true },
      }),

      // Entradas pagas no mês atual, vinculadas a contas ativas
      prisma.lancamento.aggregate({
        where: {
          usuarioId,
          tipo: TipoLancamento.ENTRADA,
          status: StatusLancamento.PAGO,
          dataLancamento: noMes,
          contaFinanceira: { ativo: true },
        },
        _sum: { valorPago: true },
      }),

      // Dívidas pendentes com vencimento no mês atual (qualquer participante)
      prisma.lancamento.findMany({
        where: {
          usuarioId,
          tipo: TipoLancamento.SAIDA,
          OR: [
            // Lançamento normal: status e vencimento próprios
            {
              quantidadeParcelas: { lte: 1 },
              status: StatusLancamento.PENDENTE,
              dataVencimento: noMes,
            },
            // Lançamento parcelado: só as parcelas pendentes do mês,
            // independente do status do lançamento pai
            {
              quantidadeParcelas: { gt: 1 },
              parcelas: { some: parcelasPendentesDoMes },
            },
          ],
        },
        include: {
          parcelas: { where: parcelasPendentesDoMes },
        },
      }),

      // Últimos lançamentos
      prisma.lancamento.findMany({
        where: { usuarioId },
        orderBy: { dataLancamento: "desc" },
        take: 5,
      }),

      // A receber (todas as contas, de qualquer mês): parcelas pendentes
      prisma.parcela.aggregate({
        where: filtroParcelasAReceber(usuarioId),
        _sum: { valorParcela: true },
      }),

      // A receber: entradas simples pendentes (valor menos o já recebido)
      prisma.lancamento.aggregate({
        where: filtroEntradasAReceber(usuarioId),
        _sum: { valor: true, valorPago: true },
      }),
    ]);

  const saldo = contasFinanceiras.reduce(
    (total, conta) => total + Number(conta.saldo),
    0
  );

  const totalEntradas = Number(entradas._sum.valorPago ?? 0);

  const totalDividas = dividas.reduce((total, lancamento) => {
    if (lancamento.quantidadeParcelas > 1) {
      return (
        total +
        lancamento.parcelas.reduce(
          (subtotal, parcela) => subtotal + Number(parcela.valorParcela),
          0
        )
      );
    }

    const valorPendente =
      Number(lancamento.valor) - Number(lancamento.valorPago);

    return total + Math.max(valorPendente, 0);
  }, 0);

  const totalAReceber =
    (emCentavos(Number(parcelasAReceber._sum.valorParcela ?? 0)) +
      emCentavos(Number(entradasAReceber._sum.valor ?? 0)) -
      emCentavos(Number(entradasAReceber._sum.valorPago ?? 0))) /
    100;

  return {
    saldo,
    totalEntradas,
    totalDividas,
    totalAReceber,
    ultimosLancamentos,
  };
}

// ============================================================================
// LANÇAMENTOS: CRIAR, LISTAR, EXCLUIR, EDITAR
// ============================================================================

export async function Novo_lancamento(
  formData: FormData
): Promise<ResultadoConfirmavel> {
  const usuarioId = await usuarioAutenticado();
  const jaConfirmado = confirmacaoDada(formData);

  try {
    const dados = obterDadosLancamento(formData, usuarioId);

    await prisma.$transaction(async (tx) => {
      if (!dados.contaFinanceiraId) {
        throw new ErroNegocio(
          "Todo lançamento deve estar vinculado a uma conta financeira."
        );
      }

      const conta = await obterConta(tx, usuarioId, dados.contaFinanceiraId);
      await validarVinculos(tx, usuarioId, dados);

      const ehRecorrente = dados.periodicidade !== null;

      // Recorrência: só a entrada paga mexe no saldo (como em criarRecorrencia)
      const movimentaAgora = ehRecorrente
        ? dados.tipo === TipoLancamento.ENTRADA &&
          dados.status === StatusLancamento.PAGO
        : dados.status === StatusLancamento.PAGO &&
          dados.quantidadeParcelas === 1 &&
          dados.formaPagamento !== TipoPagamento.CARTAO;

      if (movimentaAgora) {
        exigirConfirmacao(
          jaConfirmado,
          `${
            dados.tipo === TipoLancamento.ENTRADA
              ? "Esta entrada será somada ao saldo"
              : "Esta saída será debitada do saldo"
          } da conta "${conta.nome}" (${moeda(dados.valorPago)}). Confirmar?`
        );
      }

      if (ehRecorrente) {
        await criarRecorrencia(tx, dados);
        return;
      }

      const lancamento = await criarLancamento(tx, dados);
      await criarParcelas(tx, lancamento.id, dados);

      if (movimentaAgora) {
        await movimentarSaldo(
          tx,
          usuarioId,
          conta,
          dados.tipo,
          dados.valorPago
        );
      }
    });
  } catch (e) {
    if (e instanceof ConfirmacaoNecessaria) return { confirmar: e.message };
    if (e instanceof ErroNegocio) return { erro: e.message };
    throw e;
  }

  revalidarTelas();

  redirect("/lancamento/listar");
}

function filtroTipo(tipo?: string) {
  return tipo === TipoLancamento.ENTRADA || tipo === TipoLancamento.SAIDA
    ? { tipo }
    : {};
}

export async function Listar_lancamento(limite?: number, tipo?: string) {
  const usuarioId = await usuarioAutenticado();

  return await prisma.lancamento.findMany({
    where: { usuarioId, ...filtroTipo(tipo) },
    // O id desempata lançamentos do mesmo dia: sem ele a ordem fica instável
    // e, com `take`, itens podem repetir ou sumir entre as páginas.
    orderBy: [{ dataLancamento: "desc" }, { id: "desc" }],
    ...(limite && { take: limite }),
  });
}

export async function Listar_recorrencias(limite?: number, tipo?: string) {
  const usuarioId = await exigirUsuarioId();

  const recorrencias = await prisma.recorrencia.findMany({
    where: { usuarioId, ...filtroTipo(tipo) },
    include: {
      categoria: true,
      contaFinanceira: true,
    },
    // Mais recentes primeiro
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
    ...(limite && { take: limite }),
  });

  // Cobrança mais recente de cada recorrência (mesmo critério do
  // Processar_recorrencias): é a que a edição altera e sincroniza com o modelo
  const ocorrencias = await prisma.lancamento.findMany({
    where: {
      usuarioId,
      origem: OrigemLancamento.RECORRENCIA,
      recorrenciaId: { in: recorrencias.map((r) => r.id) },
    },
    orderBy: [{ dataVencimento: "desc" }, { id: "desc" }],
    distinct: ["recorrenciaId"],
    select: { id: true, recorrenciaId: true },
  });

  const maisRecente = new Map(
    ocorrencias.map((o) => [o.recorrenciaId, o.id])
  );

  return recorrencias.map((recorrencia) => ({
    ...recorrencia,
    lancamentoId: maisRecente.get(recorrencia.id) ?? null,
  }));
}

export async function Excluir_lancamento(id: number): Promise<ResultadoAcao> {
  const usuarioId = await usuarioAutenticado();

  try {
    await prisma.$transaction(async (tx) => {
      const lancamento = await tx.lancamento.findFirst({
        where: { id, usuarioId },
      });

      if (!lancamento) {
        throw new ErroNegocio("Lançamento não encontrado.");
      }

      const quantidadeParcelas = await tx.parcela.count({
        where: { lancamentoId: lancamento.id },
      });

      // Conta que teve o saldo movimentado (a de pagamento, se houver)
      const contaSaldoId = contaDoSaldo(lancamento);

      // mesma condição usada ao criar (movimentaAgora)
      const movimentouSaldo =
        lancamento.status === StatusLancamento.PAGO &&
        contaSaldoId !== null &&
        (lancamento.tipo === TipoLancamento.ENTRADA || quantidadeParcelas <= 1);

      if (movimentouSaldo) {
        const centavos = emCentavos(Number(lancamento.valorPago));
        const ehEntrada = lancamento.tipo === TipoLancamento.ENTRADA;

        // entrada: retira do saldo sem deixar a conta negativa
        // saída: devolve ao saldo
        await ajustarSaldo(
          tx,
          usuarioId,
          { id: contaSaldoId! },
          ehEntrada ? -centavos : centavos,
          {
            exigirAtiva: false,
            mensagemSaldoInsuficiente: () =>
              "Não é possível excluir: o saldo atual da conta é menor que o valor desta entrada.",
          }
        );
      }

      await tx.parcela.deleteMany({
        where: { lancamentoId: lancamento.id },
      });

      await tx.lancamento.delete({
        where: { id: lancamento.id },
      });
    });
  } catch (e) {
    if (e instanceof ErroNegocio) return { erro: e.message };
    throw e;
  }

  revalidarTelas();

  return {};
}

export async function Editar_lancamento(
  id: number,
  formData: FormData
): Promise<ResultadoConfirmavel> {
  const usuarioId = await usuarioAutenticado();
  const jaConfirmado = confirmacaoDada(formData);

  try {
    // Mesma leitura e validação da criação
    const dados = obterDadosLancamento(formData, usuarioId);

    await prisma.$transaction(async (tx) => {
      const lancamento = await tx.lancamento.findFirst({
        where: { id, usuarioId },
        include: {
          parcelas: { orderBy: { numeroParcela: "asc" } },
        },
      });

      if (!lancamento) {
        throw new ErroNegocio("Lançamento não encontrado.");
      }

      // Entrada no cartão: o recebimento só muda pela tela "A receber".
      // Aqui status e valor pago permanecem como estão.
      if (
        dados.tipo === TipoLancamento.ENTRADA &&
        dados.formaPagamento === TipoPagamento.CARTAO
      ) {
        dados.status = lancamento.status;
        dados.valorPago = Number(lancamento.valorPago);
      }

      const ehRecorrencia = lancamento.recorrenciaId !== null;

      // A conta não muda depois de vinculada: vale a do banco, e o valor do
      // formulário (campo oculto, editável no navegador) é ignorado.
      // Exceção: lançamento de recorrência, em que a conta é configuração.
      if (lancamento.contaFinanceiraId !== null && !ehRecorrencia) {
        dados.contaFinanceiraId = lancamento.contaFinanceiraId;
      }

      // Trocar a conta de uma cobrança que já movimentou saldo deixaria a conta
      // antiga sem estorno; só vale para cobranças ainda sem valor pago.
      if (
        ehRecorrencia &&
        lancamento.contaFinanceiraId !== null &&
        dados.contaFinanceiraId !== lancamento.contaFinanceiraId &&
        Number(lancamento.valorPago) > 0
      ) {
        throw new ErroNegocio(
          "Esta cobrança já movimentou o saldo da conta atual. A conta só pode ser trocada em cobranças ainda não pagas."
        );
      }

      if (
        dados.tipo === TipoLancamento.SAIDA &&
        dados.contaFinanceiraId === null
      ) {
        throw new ErroNegocio(
          "Toda saída deve estar vinculada a uma conta financeira."
        );
      }

      // Conta que recebe o ajuste de saldo: a que pagou (fatura), se houver;
      // senão a conta da cobrança
      const contaSaldoId =
        lancamento.contaPagamentoId ?? dados.contaFinanceiraId;

      const conta =
        contaSaldoId !== null
          ? await obterConta(tx, usuarioId, contaSaldoId, false)
          : null;

      await validarVinculos(tx, usuarioId, dados);

      // 1. Efeito financeiro antigo
      const efeitoAntigo = efeitoNoSaldo({
        tipo: lancamento.tipo,
        valorPago: Number(lancamento.valorPago),
        contaFinanceiraId: contaDoSaldo(lancamento),
      });

      // 2. Sincroniza as parcelas e obtém o valor realmente pago
      const resultadoParcelas = await sincronizarParcelas(
        tx,
        lancamento,
        dados
      );

      // 3. Efeito financeiro novo
      const efeitoNovo = efeitoNoSaldo({
        tipo: dados.tipo,
        valorPago: resultadoParcelas.valorPago,
        contaFinanceiraId: contaSaldoId,
      });

      // 4. Diferença em centavos
      const ajusteCentavos = calcularAjusteSaldoCentavos(
        efeitoAntigo,
        efeitoNovo
      );

      // Mexe no saldo: pede confirmação antes de gravar
      if (ajusteCentavos !== 0 && conta) {
        exigirConfirmacao(
          jaConfirmado,
          `${
            ajusteCentavos > 0
              ? "O saldo da conta aumentará em"
              : "O saldo da conta diminuirá em"
          } ${moeda(Math.abs(ajusteCentavos) / 100)} ("${conta.nome}"). Confirmar?`
        );
      }

      // 5. Atualiza o lançamento (trava contra edição concorrente)
      const { count } = await tx.lancamento.updateMany({
        where: {
          id: lancamento.id,
          usuarioId,
          tipo: lancamento.tipo,
          status: lancamento.status,
          valorPago: lancamento.valorPago,
          contaFinanceiraId: lancamento.contaFinanceiraId,
        },
        data: {
          descricao: dados.descricao,
          valor: dados.valor,
          valorPago: resultadoParcelas.valorPago,
          tipo: dados.tipo,
          status: resultadoParcelas.status,
          quantidadeParcelas: dados.quantidadeParcelas,
          formaPagamento: dados.formaPagamento,
          dataLancamento: dados.dataLancamento,
          dataVencimento: dados.dataVencimento,
          categoriaId: dados.categoriaId,
          contaFinanceiraId: dados.contaFinanceiraId,
          participanteId: dados.participanteId,
        },
      });

      if (count === 0) {
        throw new ErroNegocio(
          "Este lançamento foi alterado por outra operação. Recarregue a página e tente novamente."
        );
      }

      // Lançamento de uma recorrência: a tabela recorrencia dita as próximas
      // cobranças, então ela acompanha a edição. Só a ocorrência mais recente
      // atualiza o modelo; editar uma antiga não reescreve as cobranças futuras.
      if (lancamento.recorrenciaId !== null) {
        const maisRecente = await tx.lancamento.findFirst({
          where: { recorrenciaId: lancamento.recorrenciaId, usuarioId },
          orderBy: { dataVencimento: "desc" },
          select: { id: true },
        });

        if (maisRecente?.id === lancamento.id) {
          await tx.recorrencia.updateMany({
            where: { id: lancamento.recorrenciaId, usuarioId },
            data: {
              descricao: dados.descricao,
              valor: dados.valor,
              formaPagamento: dados.formaPagamento,
              categoriaId: dados.categoriaId,
              contaFinanceiraId: dados.contaFinanceiraId,
              ...(dados.periodicidade && {
                periodicidade: dados.periodicidade,
              }),
            },
          });
        }
      }

      // 6. Ajusta o saldo (não usa conta.cartaoCredito como bloqueio)
      if (ajusteCentavos !== 0 && conta) {
        await ajustarSaldo(tx, usuarioId, conta, ajusteCentavos, {
          exigirAtiva: false,
          mensagemSaldoInsuficiente: (disponivel) =>
            `Saldo insuficiente na conta "${conta.nome}" para aplicar esta alteração (disponível: ${disponivel}).`,
        });
      }
    });
  } catch (e) {
    if (e instanceof ConfirmacaoNecessaria) return { confirmar: e.message };
    if (e instanceof ErroNegocio) {
      return { erro: e.message };
    }

    // Constraint única [recorrenciaId, dataVencimento]: já existe cobrança nessa data
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return {
        erro: "Já existe uma cobrança desta recorrência com esse vencimento.",
      };
    }

    throw e;
  }

  revalidarTelas();

  redirect("/lancamento/listar");
}

// ============================================================================
// RECORRÊNCIAS
// ============================================================================

export async function Pausar_recorrencia(id: number): Promise<ResultadoAcao> {
  return definirRecorrenciaAtiva(id, false);
}

export async function Ativar_recorrencia(id: number): Promise<ResultadoAcao> {
  return definirRecorrenciaAtiva(id, true);
}
export async function Excluir_recorrencia(id: number): Promise<ResultadoAcao> {
  const usuarioId = await exigirUsuarioId();

  try {
    await prisma.$transaction(async (tx) => {
      // Mantém o histórico: as cobranças já geradas ficam sem vínculo
      await tx.lancamento.updateMany({
        where: { recorrenciaId: id, usuarioId },
        data: { recorrenciaId: null },
      });

      const { count } = await tx.recorrencia.deleteMany({
        where: { id, usuarioId },
      });

      // Lança dentro da transação: desfaz o desvínculo acima
      if (count === 0) {
        throw new ErroNegocio("Recorrência não encontrada.");
      }
    });
  } catch (e) {
    if (e instanceof ErroNegocio) return { erro: e.message };
    throw e;
  }

  revalidarTelas();

  return {};
}

export async function Processar_recorrencias() {
  const usuarioId = await usuarioAutenticado();

  const limiteAntecipacao = somarDias(new Date(), 10);

  const recorrencias = await prisma.recorrencia.findMany({
    where: { ativo: true, usuarioId },
  });

  for (const recorrencia of recorrencias) {
    await prisma.$transaction(
      async (tx) => {
        const ultimoLancamento = await tx.lancamento.findFirst({
          where: {
            recorrenciaId: recorrencia.id,
            origem: OrigemLancamento.RECORRENCIA,
          },
          orderBy: { dataVencimento: "desc" },
        });

        let vencimento = ultimoLancamento
          ? proximoVencimento(
              ultimoLancamento.dataVencimento!,
              recorrencia.periodicidade
            )
          : new Date(recorrencia.vencimento);

        while (vencimento <= limiteAntecipacao) {
          // skipDuplicates: se já existe lançamento para esse vencimento
          // (constraint única), segue o loop sem abortar a transação.
          await tx.lancamento.createMany({
            data: [
              {
                descricao: recorrencia.descricao,
                valor: recorrencia.valor,
                valorPago: 0,

                tipo: recorrencia.tipo,
                status: StatusLancamento.PENDENTE,
                formaPagamento: recorrencia.formaPagamento,

                dataLancamento: new Date(),
                dataVencimento: vencimento,

                origem: OrigemLancamento.RECORRENCIA,
                periodicidade: recorrencia.periodicidade,
                quantidadeParcelas: 1,

                usuarioId: recorrencia.usuarioId,
                categoriaId: recorrencia.categoriaId,
                contaFinanceiraId: recorrencia.contaFinanceiraId,
                participanteId: ultimoLancamento?.participanteId ?? null,

                recorrenciaId: recorrencia.id,
              },
            ],
            skipDuplicates: true,
          });

          vencimento = proximoVencimento(vencimento, recorrencia.periodicidade);
        }
      },
      { timeout: 30000 }
    );
  }
}

// ============================================================================
// PAGAMENTO DE FATURA
// ============================================================================

export type RespostaPagamento =
  | ReturnType<typeof concluirPagamentoFatura>
  | { erro: string }
  | { confirmar: string };

// Converte erros de regra em mensagem e pede confirmação quando o saldo vai mudar
async function responderPagamento(
  executar: () => Promise<ReturnType<typeof concluirPagamentoFatura>>
): Promise<RespostaPagamento> {
  try {
    return await executar();
  } catch (e) {
    if (e instanceof ConfirmacaoNecessaria) return { confirmar: e.message };
    if (e instanceof ErroNegocio) return { erro: e.message };

    // Dois pagamentos ao mesmo tempo na transação Serializable
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2034"
    ) {
      return {
        erro: "Outra operação estava em andamento. Tente novamente em instantes.",
      };
    }

    throw e;
  }
}

export async function Pagar_fatura(
  participanteId: number,
  formData: FormData
): Promise<RespostaPagamento> {
  return responderPagamento(() =>
    pagarFatura(participanteId, formData, confirmacaoDada(formData))
  );
}

export async function Pagar_itens_fatura(
  participanteId: number,
  formData: FormData
): Promise<RespostaPagamento> {
  return responderPagamento(() =>
    pagarItensFatura(participanteId, formData, confirmacaoDada(formData))
  );
}

async function pagarFatura(
  participanteId: number,
  formData: FormData,
  jaConfirmado: boolean
) {
  const usuarioId = await usuarioAutenticado();

  const contaFinanceiraId = Number(formData.get("contaFinanceiraId"));
  const mes = Number(formData.get("mes"));
  const ano = Number(formData.get("ano"));

  validarParticipanteEConta(participanteId, contaFinanceiraId);

  if (!Number.isInteger(mes) || mes < 1 || mes > 12) {
    throw new ErroNegocio("Mês inválido.");
  }

  if (!Number.isInteger(ano) || ano < 1) {
    throw new ErroNegocio("Ano inválido.");
  }

  const resultado = await prisma.$transaction(async (tx) => {
    const conta = await carregarContaDoPagamento(
      tx,
      usuarioId,
      participanteId,
      contaFinanceiraId
    );

    // Período em UTC, igual ao usado para exibir a fatura
    const { inicio, fim } = periodoDoMes(mes, ano);
    const dentroDoMes = (data: Date) => data >= inicio && data < fim;

    const lancamentos = await tx.lancamento.findMany({
      where: {
        participanteId,
        usuarioId,
        tipo: TipoLancamento.SAIDA,
      },
      include: {
        parcelas: { orderBy: { numeroParcela: "asc" } },
      },
    });

    const pagamentos: PagamentoFatura[] = [];

    for (const lancamento of lancamentos) {
      // Lançamentos sem parcelamento
      if (lancamento.quantidadeParcelas <= 1) {
        if (!lancamento.dataVencimento) continue;
        if (!dentroDoMes(new Date(lancamento.dataVencimento))) continue;

        const pagamento = pagamentoDeLancamento(lancamento);
        if (pagamento) pagamentos.push(pagamento);

        continue;
      }

      // Parcelas pendentes com vencimento no mês selecionado
      for (const parcela of lancamento.parcelas) {
        if (
          parcela.status !== StatusParcela.PENDENTE ||
          !dentroDoMes(new Date(parcela.vencimento))
        ) {
          continue;
        }

        pagamentos.push(pagamentoDeParcela(parcela, lancamento.descricao));
      }
    }

    if (pagamentos.length === 0) {
      throw new ErroNegocio("Nenhum gasto pendente encontrado nesta fatura.");
    }

    return executarPagamentosFatura(
      tx,
      usuarioId,
      conta,
      pagamentos,
      jaConfirmado
    );
  }, OPCOES_SERIALIZABLE);

  return concluirPagamentoFatura(
    resultado,
    "Fatura paga com sucesso!",
    (n) => `Fatura paga com sucesso! ${n} cobranças foram pagas.`
  );
}

async function pagarItensFatura(
  participanteId: number,
  formData: FormData,
  jaConfirmado: boolean
) {
  const usuarioId = await usuarioAutenticado();

  const contaFinanceiraId = Number(formData.get("contaFinanceiraId"));

  const idsDoFormulario = (campo: string) => [
    ...new Set(
      formData
        .getAll(campo)
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ];

  const parcelaIds = idsDoFormulario("parcelaIds");
  const lancamentoIds = idsDoFormulario("lancamentoIds");

  validarParticipanteEConta(participanteId, contaFinanceiraId);

  if (parcelaIds.length === 0 && lancamentoIds.length === 0) {
    throw new ErroNegocio("Nenhum item foi selecionado para pagamento.");
  }

  const resultado = await prisma.$transaction(async (tx) => {
    const conta = await carregarContaDoPagamento(
      tx,
      usuarioId,
      participanteId,
      contaFinanceiraId
    );

    const pagamentos: PagamentoFatura[] = [];

    // Parcelas selecionadas
    if (parcelaIds.length > 0) {
      const parcelas = await tx.parcela.findMany({
        where: {
          id: { in: parcelaIds },
          status: StatusParcela.PENDENTE,
          lancamento: {
            usuarioId,
            participanteId,
            tipo: TipoLancamento.SAIDA,
          },
        },
      });

      if (parcelas.length !== parcelaIds.length) {
        throw new ErroNegocio(
          "Uma ou mais parcelas não pertencem a esta fatura ou já foram pagas."
        );
      }

      for (const parcela of parcelas) {
        pagamentos.push(pagamentoDeParcela(parcela));
      }
    }

    // Lançamentos sem parcelamento
    if (lancamentoIds.length > 0) {
      const lancamentos = await tx.lancamento.findMany({
        where: {
          id: { in: lancamentoIds },
          usuarioId,
          participanteId,
          tipo: TipoLancamento.SAIDA,
          quantidadeParcelas: { lte: 1 },
        },
      });

      if (lancamentos.length !== lancamentoIds.length) {
        throw new ErroNegocio(
          "Um ou mais lançamentos não pertencem a esta fatura ou possuem parcelas."
        );
      }

      for (const lancamento of lancamentos) {
        const pagamento = pagamentoDeLancamento(lancamento);

        if (!pagamento) {
          throw new ErroNegocio(
            `O lançamento "${lancamento.descricao}" já está totalmente pago.`
          );
        }

        pagamentos.push(pagamento);
      }
    }

    if (pagamentos.length === 0) {
      throw new ErroNegocio("Nenhum item pendente foi encontrado.");
    }

    return executarPagamentosFatura(
      tx,
      usuarioId,
      conta,
      pagamentos,
      jaConfirmado
    );
  }, OPCOES_SERIALIZABLE);

  return concluirPagamentoFatura(
    resultado,
    "Item pago com sucesso!",
    (n) => `${n} itens foram pagos com sucesso.`
  );
}

// ============================================================================
// CONTAS A RECEBER
// ============================================================================

export async function Listar_a_receber(mes: number, ano: number) {
  const usuarioId = await usuarioAutenticado();

  const { inicio, fim } = periodoDoMes(mes, ano);

  const conta = { select: { id: true, nome: true } };

  const [parcelas, simples] = await Promise.all([
    prisma.parcela.findMany({
      where: filtroParcelasAReceber(usuarioId, fim),
      include: { lancamento: { include: { contaFinanceira: conta } } },
      orderBy: { vencimento: "asc" },
    }),
    prisma.lancamento.findMany({
      where: filtroEntradasAReceber(usuarioId, fim),
      include: { contaFinanceira: conta },
      orderBy: { dataVencimento: "asc" },
    }),
  ]);

  const grupos = new Map<number, GrupoReceber>();

  function adicionar(c: { id: number; nome: string }, item: ItemReceber) {
    const grupo = grupos.get(c.id) ?? { conta: c, itens: [], total: 0 };
    grupo.itens.push(item);
    grupo.total += item.valor;
    grupos.set(c.id, grupo);
  }

  for (const p of parcelas) {
    const c = p.lancamento.contaFinanceira;
    if (!c) continue;

    adicionar(c, {
      id: `parcela-${p.id}`,
      tipo: "parcela",
      registroId: p.id,
      descricao: p.lancamento.descricao,
      valor: Number(p.valorParcela),
      vencimento: p.vencimento.toISOString(),
      numParcela: `${p.numeroParcela}/${p.lancamento.quantidadeParcelas}`,
      atrasada: p.vencimento < inicio,
    });
  }

  for (const l of simples) {
    const c = l.contaFinanceira;
    if (!c || !l.dataVencimento) continue;

    adicionar(c, {
      id: `lancamento-${l.id}`,
      tipo: "lancamento",
      registroId: l.id,
      descricao: l.descricao,
      valor: Math.max(Number(l.valor) - Number(l.valorPago), 0),
      vencimento: l.dataVencimento.toISOString(),
      numParcela: null,
      atrasada: l.dataVencimento < inicio,
    });
  }

  const resultado = [...grupos.values()].sort((a, b) =>
    a.conta.nome.localeCompare(b.conta.nome, "pt-BR")
  );

  for (const grupo of resultado) {
    grupo.itens.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  }

  return resultado;
}

export async function Confirmar_recebimento(
  tipo: "parcela" | "lancamento",
  id: number
) {
  const usuarioId = await usuarioAutenticado();
  const agora = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      let contaId: number;
      let valorReceber: number;

      if (tipo === "parcela") {
        const parcela = await tx.parcela.findFirst({
          where: {
            id,
            lancamento: { usuarioId, tipo: TipoLancamento.ENTRADA },
          },
          include: { lancamento: true },
        });

        if (!parcela) throw new ErroNegocio("Parcela não encontrada.");

        if (!parcela.lancamento.contaFinanceiraId) {
          throw new ErroNegocio("Lançamento sem conta financeira.");
        }

        contaId = parcela.lancamento.contaFinanceiraId;
        valorReceber = Number(parcela.valorParcela);

        // Trava contra recebimento duplo
        if (!(await marcarParcelaPaga(tx, id, parcela.lancamentoId, agora))) {
          throw new ErroNegocio("Esta parcela já foi recebida.");
        }

        // Recalcula o lançamento pai a partir das parcelas
        await atualizarLancamentoPai(tx, parcela.lancamentoId);
      } else {
        const lancamento = await tx.lancamento.findFirst({
          where: {
            id,
            usuarioId,
            tipo: TipoLancamento.ENTRADA,
            quantidadeParcelas: { lte: 1 },
          },
        });

        if (!lancamento) throw new ErroNegocio("Entrada não encontrada.");

        if (!lancamento.contaFinanceiraId) {
          throw new ErroNegocio("Lançamento sem conta financeira.");
        }

        contaId = lancamento.contaFinanceiraId;
        valorReceber = Math.max(
          Number(lancamento.valor) - Number(lancamento.valorPago),
          0
        );

        // Trava contra recebimento duplo
        const { count } = await tx.lancamento.updateMany({
          where: { id, status: StatusLancamento.PENDENTE },
          data: {
            status: StatusLancamento.PAGO,
            valorPago: lancamento.valor,
            dataPagamento: agora,
          },
        });

        if (count === 0) {
          throw new ErroNegocio("Esta entrada já foi recebida.");
        }
      }

      await ajustarSaldo(
        tx,
        usuarioId,
        { id: contaId },
        emCentavos(valorReceber)
      );
    });
  } catch (e) {
    if (e instanceof ErroNegocio) return { erro: e.message };
    throw e;
  }

  revalidarTelas();

  return { sucesso: true, mensagem: "Recebimento confirmado." };
}

// ============================================================================
// FUNÇÕES AUXILIARES: NOVO LANÇAMENTO
// ============================================================================

function obterDadosLancamento(
  formData: FormData,
  usuarioId: number
): DadosLancamento {
  const descricao = formData.get("descricao")?.toString().trim() ?? "";

  const valor = Number(formData.get("valor"));

  const tipo = formData.get("tipo") as TipoLancamento;

  const statusInformado = formData.get("status") as StatusLancamento;

  const formaPagamentoRaw = formData.get("formaPagamento")?.toString();

  const formaPagamento = formaPagamentoRaw
    ? (formaPagamentoRaw as TipoPagamento)
    : null;

  // Entrada no cartão nunca nasce recebida: o recebimento é confirmado
  // na tela "A receber", que soma o valor ao saldo.
  const entradaNoCartao =
    tipo === TipoLancamento.ENTRADA && formaPagamento === TipoPagamento.CARTAO;

  const status = entradaNoCartao ? StatusLancamento.PENDENTE : statusInformado;

  const valorPagoInformado = Number(formData.get("valorPago") ?? 0);

  const valorPago = entradaNoCartao
    ? 0
    : status === StatusLancamento.PAGO
      ? valor
      : valorPagoInformado;

  const periodicidadeRaw = formData.get("periodicidade")?.toString();

  const periodicidade = periodicidadeRaw
    ? (periodicidadeRaw as Periodicidade)
    : null;

  const quantidadeParcelas = Number(formData.get("quantidadeParcelas") ?? 1);

  const dataLancamento = new Date(
    formData.get("dataLancamento")?.toString() ?? new Date()
  );

  const dataVencimento = formData.get("dataVencimento")
    ? new Date(formData.get("dataVencimento")!.toString())
    : null;

  const categoriaId = idOpcional(formData, "categoriaId");
  const contaFinanceiraId = idOpcional(formData, "contaFinanceiraId");
  const participanteId = idOpcional(formData, "participanteId");

  const FORMAS_QUE_EXIGEM_VENCIMENTO: TipoPagamento[] = [TipoPagamento.CARTAO];

  if (!descricao) {
    throw new ErroNegocio("Descrição é obrigatória.");
  }

  if (!valor || valor <= 0) {
    throw new ErroNegocio("Valor é obrigatório e deve ser maior que zero.");
  }

  // O valor pago nunca pode ser negativo nem maior que o valor do lançamento
  if (!(valorPago >= 0 && valorPago <= valor)) {
    throw new ErroNegocio(
      "O valor pago deve estar entre zero e o valor do lançamento."
    );
  }

  if (!periodicidade) {
    if (!quantidadeParcelas || quantidadeParcelas <= 0) {
      throw new ErroNegocio("Quantidade de parcelas deve ser maior que zero.");
    }

    if (quantidadeParcelas > 1 && !dataVencimento) {
      throw new ErroNegocio("Informe o vencimento para lançamentos parcelados.");
    }

    if (
      formaPagamento &&
      FORMAS_QUE_EXIGEM_VENCIMENTO.includes(formaPagamento) &&
      !dataVencimento
    ) {
      throw new ErroNegocio("Informe o vencimento para pagamentos no cartão.");
    }
  }

  if (periodicidade && !dataVencimento) {
    throw new ErroNegocio("Informe o vencimento para lançamentos recorrentes.");
  }

  return {
    descricao,
    valor,
    valorPago,
    tipo,
    status,
    formaPagamento,
    periodicidade,
    quantidadeParcelas,
    dataLancamento,
    dataVencimento,
    usuarioId,
    categoriaId,
    contaFinanceiraId,
    participanteId,
  };
}

// Cria o lançamento. `extras` sobrescreve campos (usado pela recorrência).
async function criarLancamento(
  tx: Tx,
  dados: DadosLancamento,
  extras: {
    origem?: OrigemLancamento;
    periodicidade?: Periodicidade;
    quantidadeParcelas?: number;
    recorrenciaId?: number;
  } = {}
) {
  return await tx.lancamento.create({
    data: {
      descricao: dados.descricao,
      valor: dados.valor,
      valorPago: dados.valorPago,
      tipo: dados.tipo,
      status: dados.status,
      origem: OrigemLancamento.MANUAL,
      quantidadeParcelas: dados.quantidadeParcelas,
      formaPagamento: dados.formaPagamento,
      dataLancamento: dados.dataLancamento,
      dataVencimento: dados.dataVencimento,
      usuarioId: dados.usuarioId,
      categoriaId: dados.categoriaId,
      contaFinanceiraId: dados.contaFinanceiraId,
      participanteId: dados.participanteId,
      ...extras,
    },
  });
}

async function criarParcelas(
  tx: Tx,
  lancamentoId: number,
  dados: DadosLancamento
) {
  if (dados.quantidadeParcelas <= 1 || !dados.dataVencimento) {
    return;
  }

  await tx.parcela.createMany({
    data: montarParcelas(
      lancamentoId,
      dados.valor,
      dados.quantidadeParcelas,
      dados.dataVencimento
    ),
  });
}

// A conta já foi validada por Novo_lancamento antes desta chamada
async function criarRecorrencia(tx: Tx, dados: DadosLancamento) {
  if (!dados.periodicidade || !dados.dataVencimento) {
    throw new ErroNegocio("Dados insuficientes para criar recorrência.");
  }

  const recorrencia = await tx.recorrencia.create({
    data: {
      descricao: dados.descricao,
      valor: dados.valor,
      tipo: dados.tipo,
      status: StatusLancamento.PENDENTE,
      formaPagamento: dados.formaPagamento,
      periodicidade: dados.periodicidade,
      vencimento: dados.dataVencimento,
      ativo: true,
      usuarioId: dados.usuarioId,
      categoriaId: dados.categoriaId,
      contaFinanceiraId: dados.contaFinanceiraId,
    },
  });

  // Primeiro lançamento da recorrência
  await criarLancamento(tx, dados, {
    origem: OrigemLancamento.RECORRENCIA,
    periodicidade: dados.periodicidade,
    quantidadeParcelas: 1,
    recorrenciaId: recorrencia.id,
  });

  // Entrada paga: soma ao saldo
  if (
    dados.tipo === TipoLancamento.ENTRADA &&
    dados.status === StatusLancamento.PAGO
  ) {
    await movimentarSaldo(
      tx,
      dados.usuarioId,
      { id: dados.contaFinanceiraId! },
      TipoLancamento.ENTRADA,
      dados.valorPago
    );
  }
}

// ============================================================================
// FUNÇÕES AUXILIARES: EDIÇÃO
// ============================================================================

async function sincronizarParcelas(
  tx: Tx,
  lancamento: {
    id: number;
    valor: unknown;
    quantidadeParcelas: number;
    dataVencimento: Date | null;
    dataLancamento: Date;
    parcelas: {
      id: number;
      numeroParcela: number;
      valorParcela: unknown;
      vencimento: Date;
      status: StatusParcela;
      dataPagamento: Date | null;
    }[];
  },
  dados: DadosLancamento
): Promise<{
  valorPago: number;
  status: StatusLancamento;
}> {
  const parcelasExistentes = lancamento.parcelas;

  const existeParcelaPaga = parcelasExistentes.some(
    (parcela) => parcela.status === StatusParcela.PAGO
  );

  const dataBaseNova = dados.dataVencimento ?? dados.dataLancamento;
  const dataBaseAntiga =
    lancamento.dataVencimento ?? lancamento.dataLancamento;

  const estruturaAlterada =
    dados.quantidadeParcelas !== lancamento.quantidadeParcelas ||
    emCentavos(dados.valor) !== emCentavos(Number(lancamento.valor)) ||
    dataBaseNova.getTime() !== dataBaseAntiga.getTime();

  // Preserva o histórico de parcelas já pagas
  if (existeParcelaPaga && estruturaAlterada) {
    throw new ErroNegocio(
      "Não é possível alterar o valor, a quantidade ou os vencimentos porque existem parcelas pagas."
    );
  }

  // Lançamento sem parcelamento
  if (dados.quantidadeParcelas === 1) {
    if (parcelasExistentes.length > 0) {
      await tx.parcela.deleteMany({
        where: { lancamentoId: lancamento.id },
      });
    }

    return {
      valorPago: dados.valorPago,
      status: dados.status,
    };
  }

  // Se já existem parcelas pagas, preserva todas
  if (existeParcelaPaga) {
    const parcelasPagas = parcelasExistentes.filter(
      (parcela) => parcela.status === StatusParcela.PAGO
    );

    const valorPagoCentavos = parcelasPagas.reduce(
      (total, parcela) => total + emCentavos(Number(parcela.valorParcela)),
      0
    );

    return {
      valorPago: deCentavos(valorPagoCentavos),
      status:
        parcelasPagas.length === dados.quantidadeParcelas
          ? StatusLancamento.PAGO
          : StatusLancamento.PENDENTE,
    };
  }

  // Sem parcelas pagas: recria a estrutura
  await tx.parcela.deleteMany({
    where: { lancamentoId: lancamento.id },
  });

  await tx.parcela.createMany({
    data: montarParcelas(
      lancamento.id,
      dados.valor,
      dados.quantidadeParcelas,
      dataBaseNova
    ),
  });

  return {
    valorPago: 0,
    status: StatusLancamento.PENDENTE,
  };
}

// ============================================================================
// FUNÇÕES AUXILIARES: PAGAMENTO DE FATURA
// ============================================================================

function validarParticipanteEConta(
  participanteId: number,
  contaFinanceiraId: number
) {
  if (!Number.isInteger(participanteId) || participanteId <= 0) {
    throw new ErroNegocio("Participante não informado.");
  }

  if (!Number.isInteger(contaFinanceiraId) || contaFinanceiraId <= 0) {
    throw new ErroNegocio("Selecione a conta financeira.");
  }
}

async function carregarContaDoPagamento(
  tx: Tx,
  usuarioId: number,
  participanteId: number,
  contaFinanceiraId: number
) {
  const participante = await tx.participante.findFirst({
    where: { id: participanteId, usuarioId, ativo: true },
    select: { id: true },
  });

  if (!participante) {
    throw new ErroNegocio("Participante não encontrado.");
  }

  return obterConta(tx, usuarioId, contaFinanceiraId);
}

// Valida os valores e devolve o pagamento do que falta pagar.
// Retorna null quando o lançamento já está totalmente pago.
function pagamentoDeLancamento(lancamento: {
  id: number;
  descricao: string;
  valor: unknown;
  valorPago: unknown;
  status: StatusLancamento;
}): PagamentoLancamento | null {
  const valorTotalCentavos = emCentavos(Number(lancamento.valor));
  const valorPagoAnteriorCentavos = emCentavos(Number(lancamento.valorPago));

  if (
    valorTotalCentavos <= 0 ||
    valorPagoAnteriorCentavos < 0 ||
    valorPagoAnteriorCentavos > valorTotalCentavos
  ) {
    throw new ErroNegocio(
      `O lançamento "${lancamento.descricao}" possui valores inválidos.`
    );
  }

  if (
    lancamento.status === StatusLancamento.PAGO &&
    valorPagoAnteriorCentavos !== valorTotalCentavos
  ) {
    throw new ErroNegocio(
      `O lançamento "${lancamento.descricao}" possui status incompatível com o valor pago.`
    );
  }

  const valorPendenteCentavos = valorTotalCentavos - valorPagoAnteriorCentavos;

  if (valorPendenteCentavos <= 0) return null;

  return {
    tipo: "LANCAMENTO",
    lancamentoId: lancamento.id,
    valorCentavos: valorPendenteCentavos,
    valorFinalCentavos: valorTotalCentavos,
    valorPagoAnteriorCentavos,
  };
}

function pagamentoDeParcela(
  parcela: {
    id: number;
    lancamentoId: number;
    numeroParcela: number;
    valorParcela: unknown;
  },
  descricaoLancamento?: string
): PagamentoParcela {
  const valorCentavos = emCentavos(Number(parcela.valorParcela));

  if (valorCentavos <= 0) {
    throw new ErroNegocio(
      descricaoLancamento
        ? `A parcela ${parcela.numeroParcela} do lançamento "${descricaoLancamento}" possui valor inválido.`
        : "Uma parcela possui valor inválido."
    );
  }

  return {
    tipo: "PARCELA",
    lancamentoId: parcela.lancamentoId,
    parcelaId: parcela.id,
    valorCentavos,
  };
}

function concluirPagamentoFatura(
  resultado: Awaited<ReturnType<typeof executarPagamentosFatura>>,
  mensagemUnica: string,
  mensagemVarios: (quantidade: number) => string
) {
  revalidarTelas();

  return {
    sucesso: true,
    mensagem:
      resultado.quantidadePagamentos === 1
        ? mensagemUnica
        : mensagemVarios(resultado.quantidadePagamentos),
    quantidadePagamentos: resultado.quantidadePagamentos,
    valorTotalPago: resultado.valorTotalPago,
    saldoRestante: resultado.saldoRestante,
  };
}

async function executarPagamentosFatura(
  tx: Tx,
  usuarioId: number,
  conta: { id: number; nome: string; saldo: unknown },
  pagamentos: PagamentoFatura[],
  jaConfirmado: boolean
) {
  const totalCentavos = pagamentos.reduce(
    (total, pagamento) => total + pagamento.valorCentavos,
    0
  );

  if (totalCentavos <= 0) {
    throw new ErroNegocio("O valor total do pagamento é inválido.");
  }

  const valorTotal = deCentavos(totalCentavos);

  // Débito protegido contra saldo insuficiente e concorrência.
  // Se algum pagamento falhar depois, a transação desfaz o débito.
  await movimentarSaldo(tx, usuarioId, conta, TipoLancamento.SAIDA, valorTotal);

  // Saldo suficiente: pede a confirmação antes de gravar
  exigirConfirmacao(
    jaConfirmado,
    `Será debitado ${moeda(valorTotal)} da conta "${conta.nome}" para pagar ${
      pagamentos.length === 1 ? "1 item" : `${pagamentos.length} itens`
    }. Confirmar?`
  );

  const lancamentosParceladosAtualizar = new Set<number>();
  const agora = new Date();

  for (const pagamento of pagamentos) {
    if (pagamento.tipo === "LANCAMENTO") {
      const valorFinal = deCentavos(pagamento.valorFinalCentavos);
      const valorAnterior = deCentavos(pagamento.valorPagoAnteriorCentavos);

      const atualizacao = await tx.lancamento.updateMany({
        where: {
          id: pagamento.lancamentoId,
          usuarioId,
          tipo: TipoLancamento.SAIDA,
          AND: [
            { valorPago: valorAnterior },
            { valorPago: { lt: valorFinal } },
          ],
        },
        data: {
          valorPago: valorFinal,
          status: StatusLancamento.PAGO,
          dataPagamento: agora,
          // A conta de origem (cartão) permanece; aqui entra quem pagou
          contaPagamentoId: conta.id,
        },
      });

      if (atualizacao.count !== 1) {
        throw new ErroNegocio(
          "O lançamento foi alterado ou já foi pago. Atualize a fatura e tente novamente."
        );
      }

      continue;
    }

    // Só permite pagar uma parcela que ainda esteja pendente
    const marcada = await marcarParcelaPaga(
      tx,
      pagamento.parcelaId,
      pagamento.lancamentoId,
      agora,
      conta.id
    );

    if (!marcada) {
      throw new ErroNegocio(
        "Uma das parcelas já foi paga ou foi alterada. Atualize a fatura e tente novamente."
      );
    }

    lancamentosParceladosAtualizar.add(pagamento.lancamentoId);
  }

  // Recalcula cada lançamento pai uma única vez
  for (const lancamentoId of lancamentosParceladosAtualizar) {
    await atualizarLancamentoPai(tx, lancamentoId);
  }

  // Saldo atualizado direto do banco, não de uma leitura antiga
  const contaAtualizada = await tx.contaFinanceira.findFirst({
    where: { id: conta.id, usuarioId, ativo: true },
    select: { saldo: true },
  });

  if (!contaAtualizada) {
    throw new ErroNegocio("Conta financeira não encontrada.");
  }

  return {
    valorTotalPago: valorTotal,
    saldoRestante: Number(contaAtualizada.saldo),
    quantidadePagamentos: pagamentos.length,
  };
}