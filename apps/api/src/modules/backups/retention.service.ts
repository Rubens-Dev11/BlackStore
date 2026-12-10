import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma';
import { DELIVERY_KEEP_DAYS } from '../integrations/integration-rules';

/**
 * Suppression des données au-delà des durées annoncées dans la politique de confidentialité :
 * messages de contact traités et signalements traités (2 ans), statistiques de visite (13 mois),
 * listes d'envoi des annonces de mises à jour et des e-mails automatiques (6 mois).
 */
@Injectable()
export class RetentionService {
  constructor(private readonly prisma: PrismaService) {}

  async purge(now = new Date()) {
    const monthsAgo = (months: number) => {
      const date = new Date(now);
      date.setMonth(date.getMonth() - months);
      return date;
    };
    const [messages, reports, pageViews, loginLinks, sessions, deliveries, automationDeliveries, integrationDeliveries] = await this.prisma.$transaction([
      this.prisma.supportRequest.deleteMany({ where: { status: { in: ['answered', 'closed'] }, updatedAt: { lt: monthsAgo(24) } } }),
      this.prisma.productReport.deleteMany({ where: { status: { not: 'open' }, resolvedAt: { lt: monthsAgo(24) } } }),
      this.prisma.pageView.deleteMany({ where: { createdAt: { lt: monthsAgo(13) } } }),
      // Espace client : liens de connexion et sessions expirés ne servent plus à rien.
      this.prisma.customerLoginToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      this.prisma.customerSession.deleteMany({ where: { expiresAt: { lt: now } } }),
      // Annonces de mises à jour : la liste d'envoi (adresses) n'est gardée que 6 mois ; les totaux restent.
      this.prisma.announcementDelivery.deleteMany({ where: { announcement: { createdAt: { lt: monthsAgo(6) } } } }),
      // E-mails automatiques : la trace de chaque envoi (adresse) n'est gardée que 6 mois.
      this.prisma.emailAutomationDelivery.deleteMany({ where: { createdAt: { lt: monthsAgo(6) } } }),
      // Intégrations : le journal des envois (il contient l'e-mail des acheteurs d'accord) n'est gardé que 30 jours.
      this.prisma.integrationDelivery.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DELIVERY_KEEP_DAYS * 24 * 3600_000) } } }),
    ]);
    return {
      messages: messages.count,
      reports: reports.count,
      pageViews: pageViews.count,
      clientAccess: loginLinks.count + sessions.count,
      announcementDeliveries: deliveries.count,
      automationDeliveries: automationDeliveries.count,
      integrationDeliveries: integrationDeliveries.count,
    };
  }
}
