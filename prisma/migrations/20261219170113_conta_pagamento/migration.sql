-- AlterTable
ALTER TABLE "lancamento" ADD COLUMN     "contaPagamentoId" INTEGER;

-- AlterTable
ALTER TABLE "parcela" ADD COLUMN     "contaPagamentoId" INTEGER;

-- CreateIndex
CREATE INDEX "lancamento_contaPagamentoId_idx" ON "lancamento"("contaPagamentoId");

-- CreateIndex
CREATE INDEX "parcela_contaPagamentoId_idx" ON "parcela"("contaPagamentoId");

-- AddForeignKey
ALTER TABLE "lancamento" ADD CONSTRAINT "lancamento_contaPagamentoId_fkey" FOREIGN KEY ("contaPagamentoId") REFERENCES "conta_financeira"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcela" ADD CONSTRAINT "parcela_contaPagamentoId_fkey" FOREIGN KEY ("contaPagamentoId") REFERENCES "conta_financeira"("id") ON DELETE SET NULL ON UPDATE CASCADE;
