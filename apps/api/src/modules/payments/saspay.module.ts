import { Module } from '@nestjs/common';
import { SaspayClient } from './saspay.client';

/** Client SasPay partagé : encaissements (paiements) et envois d'argent (retraits, remboursements). */
@Module({
  providers: [SaspayClient],
  exports: [SaspayClient],
})
export class SaspayModule {}
