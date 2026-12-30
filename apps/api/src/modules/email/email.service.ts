import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { ConfigService } from '@nestjs/config';
import type { ThankYouView } from '../products/thank-you';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly fromAddress: string;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('SMTP_HOST', 'localhost');
    const port = this.configService.get<number>('SMTP_PORT', 1025);
    const user = this.configService.get<string>('SMTP_USER');
    const pass = this.configService.get<string>('SMTP_PASS');
    const hasAuth = Boolean(user && pass);

    this.fromAddress = this.configService.get<string>(
      'SMTP_FROM',
      'Kit Studio <noreply@blackstore.cm>',
    );

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: false,
      // MailHog (dev) n'a pas de TLS ; le vrai serveur SMTP (prod) l'exige.
      requireTLS: hasAuth,
      ...(hasAuth
        ? {
            auth: { user, pass },
            tls: {
              servername: this.configService.get<string>(
                'SMTP_TLS_SERVERNAME',
                'mail.pymail.cm',
              ),
            },
          }
        : {}),
    });
  }

  /**
   * Lien personnel de téléchargement : il ouvre la page du lien sur la boutique, où le client appuie sur
   * « Télécharger ». Les messageries qui ouvrent les liens pour les analyser ne consomment donc pas les
   * téléchargements (seul le bouton les compte).
   */
  private downloadUrl(token: string): string {
    return `${this.storefrontUrl()}/telechargement/${token}`;
  }

  private static formatExpiry(date: Date): string {
    return date.toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Africa/Douala',
    });
  }

  /** Page de remerciement du produit (message et bouton de la boutique), sous le lien du produit. */
  private static thankYouBlock(thankYou?: ThankYouView | null): string {
    if (!thankYou) return '';
    const message = thankYou.message
      ? `<p style="margin:4px 0;">${EmailService.escapeHtml(thankYou.message).replace(/\r?\n/g, '<br>')}</p>`
      : '';
    const button = thankYou.button
      ? `<p style="margin:8px 0 0;"><a href="${EmailService.escapeHtml(thankYou.button.url)}" style="display:inline-block;padding:8px 14px;background:#7A4DFF;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:bold;">${EmailService.escapeHtml(thankYou.button.label)}</a></p>`
      : '';
    return `<div style="margin:8px 0 4px;padding:8px 12px;border-left:3px solid #7A4DFF;">
                <span style="color:#999;">Message de ${EmailService.escapeHtml(thankYou.from)} :</span>${message}${button}
              </div>`;
  }

  /** Rappel du mot de passe d'un PDF protégé (le numéro de commande), sous le lien du produit. */
  private static pdfPasswordLine(password?: string | null): string {
    return password
      ? `<br><span style="color:#999;">PDF protégé : mot de passe à l'ouverture <strong style="color:#A88BFF;">${EmailService.escapeHtml(password)}</strong> (votre numéro de commande).</span>`
      : '';
  }

  async sendDownloadEmail(
    to: string,
    customerName: string,
    items: Array<{ name: string; token: string; expiresAt: Date; maxDownloads: number; pdfPassword?: string | null; thankYou?: ThankYouView | null }>,
  ): Promise<void> {
    try {
      const productList = items
        .map(
          (item) => `
            <li>
              <strong>${EmailService.escapeHtml(item.name)}</strong><br>
              <a href="${this.downloadUrl(item.token)}">Télécharger</a>
              (${item.maxDownloads} téléchargements, jusqu'au ${EmailService.formatExpiry(item.expiresAt)})
              ${EmailService.pdfPasswordLine(item.pdfPassword)}
              ${EmailService.thankYouBlock(item.thankYou)}
            </li>
          `,
        )
        .join('');

      const html = `
        <h2>Bonjour ${EmailService.escapeHtml(customerName)},</h2>
        <p>Merci pour votre achat ! Voici vos liens de téléchargement :</p>
        <ul>${productList}</ul>
        <p>Retrouvez tous vos achats à tout moment dans <a href="${this.storefrontUrl()}/mon-espace">votre espace client</a>.</p>
        <p>Un problème avec un fichier ? <a href="${this.storefrontUrl()}/contact?sujet=order">Écrivez-nous</a>.
          Produit inutilisable ou non conforme ? <a href="${this.storefrontUrl()}/remboursements/demande">Demandez un remboursement</a> dans les 7 jours.</p>
      `;

      await this.transporter.sendMail({
        from: this.fromAddress,
        to,
        subject: 'Vos liens de téléchargement - Kit Studio',
        html,
      });

      this.logger.log(`Email de téléchargement envoyé à ${to}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi email téléchargement à ${to}: ${message}`);
    }
  }

  async sendOrderConfirmation(data: {
    buyerName: string;
    buyerEmail: string;
    orderNumber: string;
    items: Array<{
      productName: string;
      token: string;
      expiresAt: Date;
      maxDownloads: number;
      pdfPassword?: string | null;
    }>;
    totalAmount: number;
    /** Code promo appliqué et réduction obtenue. */
    discount?: { code: string; amount: number } | null;
  }): Promise<void> {
    try {
      const discountLine = data.discount?.amount
        ? `<p>Code promo <strong>${EmailService.escapeHtml(data.discount.code)}</strong> : −${data.discount.amount.toLocaleString('fr-FR')} FCFA déduits.</p>`
        : '';
      const tokenLinks = data.items.map(item => `
        <tr>
          <td style="padding:8px;border:1px solid #333;">${EmailService.escapeHtml(item.productName)}${EmailService.pdfPasswordLine(item.pdfPassword)}</td>
          <td style="padding:8px;border:1px solid #333;">
            <a href="${this.downloadUrl(item.token)}" style="color:#A88BFF;">Télécharger</a>
          </td>
          <td style="padding:8px;border:1px solid #333;">
            ${item.maxDownloads} téléchargements
          </td>
          <td style="padding:8px;border:1px solid #333;">
            ${EmailService.formatExpiry(new Date(item.expiresAt))}
          </td>
        </tr>
      `).join('');

      await this.transporter.sendMail({
        from: this.fromAddress,
        to: data.buyerEmail,
        subject: `✅ Commande ${data.orderNumber} confirmée — Kit Studio`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;
            background:#0B0913;color:#fff;padding:32px;border-radius:8px;">
            <h1 style="color:#A88BFF;">Kit Studio</h1>
            <h2>Merci ${EmailService.escapeHtml(data.buyerName)} !</h2>
            <p>Votre commande <strong>${data.orderNumber}</strong> a été confirmée.</p>
            <p>Montant total : <strong>${data.totalAmount.toLocaleString('fr-FR')} FCFA</strong></p>
            ${discountLine}
            <h3>Vos téléchargements :</h3>
            <table style="width:100%;border-collapse:collapse;">
              <thead>
                <tr style="background:#1a1a1a;">
                  <th style="padding:8px;border:1px solid #333;text-align:left;">Produit</th>
                  <th style="padding:8px;border:1px solid #333;text-align:left;">Lien</th>
                  <th style="padding:8px;border:1px solid #333;text-align:left;">Téléchargements</th>
                  <th style="padding:8px;border:1px solid #333;text-align:left;">Expire le</th>
                </tr>
              </thead>
              <tbody>${tokenLinks}</tbody>
            </table>
            <p style="margin-top:24px;color:#999;font-size:12px;">
              Ces liens sont personnels : ne les partagez pas. Retrouvez tous vos achats dans
              <a href="${this.storefrontUrl()}/mon-espace" style="color:#A88BFF;">votre espace client</a>.
            </p>
            <p style="color:#999;font-size:12px;">
              Un problème avec votre commande ?
              <a href="${this.storefrontUrl()}/contact?sujet=order&amp;commande=${encodeURIComponent(data.orderNumber)}" style="color:#A88BFF;">Écrivez-nous</a>.
              Produit inutilisable ou non conforme ?
              <a href="${this.storefrontUrl()}/remboursements/demande?commande=${encodeURIComponent(data.orderNumber)}" style="color:#A88BFF;">Demandez un remboursement</a>
              dans les 7 jours (voir la <a href="${this.storefrontUrl()}/remboursements" style="color:#A88BFF;">politique de remboursement</a>).
            </p>
            <p style="color:#999;font-size:12px;">© 2026 Kit Studio — Produits Numériques</p>
          </div>
        `,
      });

      this.logger.log(`Email confirmation envoyé à ${data.buyerEmail} — commande ${data.orderNumber}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi confirmation à ${data.buyerEmail}: ${message}`);
    }
  }

  // ─────────────────────────────────────────────
  // E-mails des vendeurs
  // ─────────────────────────────────────────────

  private static escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Mise en page commune : message + bouton d'action + note de bas de page. */
  private static sellerLayout(parts: { lines: string[]; button?: { label: string; url: string }; note?: string }): string {
    const paragraphs = parts.lines.map((line) => `<p>${line}</p>`).join('');
    const button = parts.button
      ? `<p style="margin:24px 0;"><a href="${parts.button.url}" style="background:#7A4DFF;color:#fff;
          padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold;">${parts.button.label}</a></p>`
      : '';
    const note = parts.note ? `<p style="color:#999;font-size:12px;">${parts.note}</p>` : '';
    return `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;
        background:#0B0913;color:#fff;padding:32px;border-radius:8px;">
        <h1 style="color:#A88BFF;">Kit Studio</h1>
        ${paragraphs}${button}${note}
        <p style="color:#999;font-size:12px;">© 2026 Kit Studio — Produits Numériques</p>
      </div>`;
  }

  private async sendSellerMail(to: string, subject: string, html: string): Promise<void> {
    try {
      await this.transporter.sendMail({ from: this.fromAddress, to, subject, html });
      this.logger.log(`E-mail vendeur « ${subject} » envoyé à ${to}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi e-mail vendeur à ${to}: ${message}`);
    }
  }

  async sendSellerVerification(to: string, firstName: string, link: string): Promise<void> {
    await this.sendSellerMail(
      to,
      'Confirmez votre adresse e-mail — Kit Studio Vendeurs',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          'Merci pour votre inscription comme vendeur sur Kit Studio. Confirmez votre adresse e-mail pour activer votre compte : ce lien est valable 48 heures.',
        ],
        button: { label: 'Confirmer mon adresse', url: link },
        note: "Si vous n'êtes pas à l'origine de cette inscription, ignorez cet e-mail.",
      }),
    );
  }

  async sendSellerPasswordReset(to: string, firstName: string, link: string): Promise<void> {
    await this.sendSellerMail(
      to,
      'Réinitialisation de votre mot de passe — Kit Studio Vendeurs',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          'Vous avez demandé à changer le mot de passe de votre compte vendeur. Ce lien est valable 1 heure.',
        ],
        button: { label: 'Choisir un nouveau mot de passe', url: link },
        note: "Si vous n'avez rien demandé, ignorez cet e-mail : votre mot de passe reste inchangé.",
      }),
    );
  }

  /** Avis de sécurité : code PIN créé, changé ou remplacé après un oubli. */
  async sendSellerPinChanged(to: string, firstName: string, kind: 'created' | 'changed' | 'reset'): Promise<void> {
    const what = { created: 'a été créé', changed: 'a été changé', reset: 'a été remplacé (code PIN oublié)' }[kind];
    await this.sendSellerMail(
      to,
      'Votre code PIN — Kit Studio Vendeurs',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Le code PIN de votre compte vendeur ${what}. Il vous sera demandé pour retirer vos gains et pour créer une clé d'API.`,
          "Si ce n'est pas vous, changez tout de suite votre mot de passe puis votre code PIN, et prévenez l'équipe Kit Studio.",
        ],
        note: "Kit Studio ne vous demandera jamais votre code PIN, ni par téléphone, ni par e-mail, ni sur WhatsApp.",
      }),
    );
  }

  async sendSellerPinLocked(to: string, firstName: string, until: Date, attempts: number): Promise<void> {
    const time = until.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
    await this.sendSellerMail(
      to,
      'Code PIN bloqué — Kit Studio Vendeurs',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Un code PIN faux a été saisi ${attempts} fois de suite sur votre compte vendeur : il est bloqué jusqu'à ${time} (heure du Cameroun).`,
          "Si ce n'est pas vous, quelqu'un utilise peut-être votre session : changez tout de suite votre mot de passe (cela ferme toutes les sessions ouvertes) et prévenez l'équipe Kit Studio.",
        ],
        note: 'Code oublié ? Dans « Mon compte », le lien « Code PIN oublié » vous permet d’en choisir un nouveau.',
      }),
    );
  }

  async sendSellerPinReset(to: string, firstName: string, link: string): Promise<void> {
    await this.sendSellerMail(
      to,
      'Choisir un nouveau code PIN — Kit Studio Vendeurs',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          'Vous avez demandé à remplacer le code PIN de votre compte vendeur. Ce lien est valable 1 heure ; votre mot de passe vous sera demandé.',
        ],
        button: { label: 'Choisir un nouveau code PIN', url: link },
        note: "Si vous n'avez rien demandé, ignorez cet e-mail : votre code PIN reste inchangé.",
      }),
    );
  }

  async sendSellerStatus(to: string, firstName: string, status: 'approved' | 'suspended'): Promise<void> {
    const appUrl = this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
    const hello = `Bonjour ${EmailService.escapeHtml(firstName)},`;
    if (status === 'approved') {
      await this.sendSellerMail(
        to,
        'Votre compte vendeur est validé — Kit Studio',
        EmailService.sellerLayout({
          lines: [hello, 'Bonne nouvelle : votre compte vendeur Kit Studio est validé. Vous pouvez préparer votre boutique.'],
          button: { label: 'Accéder à mon espace vendeur', url: `${appUrl}/vendeur` },
        }),
      );
      return;
    }
    await this.sendSellerMail(
      to,
      'Votre compte vendeur est suspendu — Kit Studio',
      EmailService.sellerLayout({
        lines: [hello, 'Votre compte vendeur Kit Studio a été suspendu. Contactez le support Kit Studio pour en savoir plus.'],
      }),
    );
  }

  /** Accompagnement d'un vendeur validé qui n'a pas encore de produit en vente (agent « Mentor »), une seule fois par étape. */
  async sendSellerStep(to: string, firstName: string, step: 'sans_boutique' | 'sans_produit' | 'produit_a_finir'): Promise<void> {
    const appUrl = this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
    const content = {
      sans_boutique: {
        subject: 'Il ne manque que votre boutique — Kit Studio',
        line: 'Votre compte vendeur est validé, mais votre boutique n’est pas encore créée. Il suffit d’un nom et d’une courte description ; le logo peut attendre.',
        button: { label: 'Créer ma boutique', url: `${appUrl}/vendeur/boutique` },
      },
      sans_produit: {
        subject: 'Votre boutique attend son premier produit — Kit Studio',
        line: 'Votre boutique est prête, il lui manque un produit. Commencez par un seul : un fichier que vous avez créé vous-même, une image de couverture, un prix et quelques phrases sur ce qu’il apporte.',
        button: { label: 'Ajouter un produit', url: `${appUrl}/vendeur/produits` },
      },
      produit_a_finir: {
        subject: 'Votre produit n’est pas encore en vente — Kit Studio',
        line: 'Vous avez un produit commencé ou à corriger, qui n’a pas encore été envoyé pour validation. Ouvrez-le : ce qu’il reste à compléter y est indiqué.',
        button: { label: 'Terminer mon produit', url: `${appUrl}/vendeur/produits` },
      },
    }[step];
    await this.sendSellerMail(
      to,
      content.subject,
      EmailService.sellerLayout({
        lines: [`Bonjour ${EmailService.escapeHtml(firstName)},`, content.line, 'Une question ? Écrivez-nous depuis la page Contact de Kit Studio : nous répondons.'],
        button: content.button,
        note: 'Vous recevez ce message une seule fois, parce que vous avez un compte vendeur sur Kit Studio.',
      }),
    );
  }

  /** Décision de l'administrateur sur un produit soumis par un vendeur. */
  async sendSellerProductReview(
    to: string,
    firstName: string,
    productName: string,
    decision: 'approved' | 'rejected',
    note?: string | null,
  ): Promise<void> {
    const appUrl = this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
    const hello = `Bonjour ${EmailService.escapeHtml(firstName)},`;
    const product = `« ${EmailService.escapeHtml(productName)} »`;
    if (decision === 'approved') {
      await this.sendSellerMail(
        to,
        'Votre produit est validé — Kit Studio',
        EmailService.sellerLayout({
          lines: [
            hello,
            `Bonne nouvelle : votre produit ${product} est validé. Il est visible dans votre boutique dès que votre compte vendeur est validé.`,
            'Vos prochains produits seront publiés directement, sans attendre de validation.',
          ],
          button: { label: 'Voir mes produits', url: `${appUrl}/vendeur/produits` },
        }),
      );
      return;
    }
    await this.sendSellerMail(
      to,
      'Votre produit doit être modifié — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          hello,
          `Votre produit ${product} n'a pas été validé. Motif :`,
          `<em>${EmailService.escapeHtml(note ?? '')}</em>`,
          'Corrigez-le depuis votre espace vendeur, puis soumettez-le à nouveau.',
        ],
        button: { label: 'Modifier mon produit', url: `${appUrl}/vendeur/produits` },
      }),
    );
  }

  /** Fichier refusé par l'antivirus (il a déjà été supprimé). */
  async sendSellerFileInfected(to: string, firstName: string, productName: string, threat: string): Promise<void> {
    const appUrl = this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
    await this.sendSellerMail(
      to,
      'Fichier refusé par l’antivirus — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `L'antivirus a détecté une menace (${EmailService.escapeHtml(threat)}) dans le fichier de votre produit « ${EmailService.escapeHtml(productName)} ». Le fichier a été supprimé et le produit n'est pas visible.`,
          'Vérifiez votre fichier avec un antivirus à jour, puis envoyez une version saine depuis votre espace vendeur.',
        ],
        button: { label: 'Mes produits', url: `${appUrl}/vendeur/produits` },
      }),
    );
  }

  /** Résultat de la vérification d'identité d'un vendeur. */
  async sendSellerIdentityReview(to: string, firstName: string, decision: 'approved' | 'rejected', note?: string | null): Promise<void> {
    const appUrl = this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
    const hello = `Bonjour ${EmailService.escapeHtml(firstName)},`;
    if (decision === 'approved') {
      await this.sendSellerMail(
        to,
        'Votre identité est vérifiée — Kit Studio',
        EmailService.sellerLayout({
          lines: [hello, 'Votre identité est vérifiée : vous pourrez retirer vos gains vers Mobile Money.'],
          button: { label: 'Accéder à mon espace vendeur', url: `${appUrl}/vendeur` },
        }),
      );
      return;
    }
    await this.sendSellerMail(
      to,
      'Vérification d’identité à refaire — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          hello,
          'Nous n’avons pas pu vérifier votre identité. Motif :',
          `<em>${EmailService.escapeHtml(note ?? '')}</em>`,
          'Vos photos ont été effacées. Envoyez de nouvelles photos depuis votre espace vendeur.',
        ],
        button: { label: 'Refaire ma vérification', url: `${appUrl}/vendeur/identite` },
      }),
    );
  }

  // ── Portefeuille des vendeurs ───────────────────────────────────────

  private static fcfa(amount: number): string {
    return `${amount.toLocaleString('fr-FR')} FCFA`;
  }

  private storefrontUrl(): string {
    return this.configService.get<string>('STOREFRONT_URL', 'http://localhost:3001').replace(/\/+$/, '');
  }

  private sellerAppUrl(): string {
    return this.configService.get<string>('SELLER_APP_URL', 'http://localhost:3002').replace(/\/+$/, '');
  }

  /** Nouvelle vente : montant crédité (commission déduite) et date à laquelle il devient retirable. */
  async sendSellerSale(to: string, firstName: string, productName: string, amount: number, availableAt: Date): Promise<void> {
    const date = availableAt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Douala' });
    await this.sendSellerMail(
      to,
      `Nouvelle vente : ${productName} — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Bonne nouvelle : « ${EmailService.escapeHtml(productName)} » vient d'être acheté.`,
          `<strong>${EmailService.fcfa(amount)}</strong> ont été ajoutés à votre solde (commission Kit Studio déduite). Ils seront retirables à partir du ${date}.`,
        ],
        button: { label: 'Voir mes gains', url: `${this.sellerAppUrl()}/vendeur/gains` },
      }),
    );
  }

  /** Reçu d'un retrait payé (avec les frais d'envoi quand il est parti par SasPay). */
  async sendSellerWithdrawalPaid(
    to: string,
    firstName: string,
    withdrawal: {
      id: string;
      amount: number;
      operator: string;
      phone: string;
      accountName: string;
      transferReference: string | null;
      processedAt: Date | null;
      fee?: number | null;
      netAmount?: number | null;
    },
  ): Promise<void> {
    const operator = withdrawal.operator === 'orange' ? 'Orange Money' : 'MTN Mobile Money';
    const date = (withdrawal.processedAt ?? new Date()).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Douala' });
    const fees =
      withdrawal.fee != null && withdrawal.netAmount != null
        ? `Frais d'envoi (SasPay) : ${EmailService.fcfa(withdrawal.fee)}<br>Montant reçu : <strong>${EmailService.fcfa(withdrawal.netAmount)}</strong><br>`
        : '';
    await this.sendSellerMail(
      to,
      `Retrait de ${EmailService.fcfa(withdrawal.amount)} envoyé — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Votre retrait de <strong>${EmailService.fcfa(withdrawal.amount)}</strong> a été envoyé sur votre compte ${operator}.`,
          `Numéro : ${EmailService.escapeHtml(withdrawal.phone)} (${EmailService.escapeHtml(withdrawal.accountName)})<br>` +
            fees +
            `Référence de la transaction : ${EmailService.escapeHtml(withdrawal.transferReference ?? '')}<br>` +
            `Date : ${date}<br>Reçu n° ${withdrawal.id.slice(0, 8).toUpperCase()}`,
          'Gardez cet e-mail comme reçu. Vous pouvez aussi l’imprimer depuis votre espace vendeur.',
        ],
        button: { label: 'Voir le reçu', url: `${this.sellerAppUrl()}/vendeur/gains/recus/${withdrawal.id}` },
      }),
    );
  }

  /**
   * Demande de retrait enregistrée : quand l'argent part, et quoi faire si ce n'est pas le vendeur qui
   * l'a demandée (une demande frauduleuse se voit ainsi tout de suite).
   */
  async sendSellerWithdrawalRequested(
    to: string,
    firstName: string,
    withdrawal: { amount: number; operator: string; phone: string; sendAfter: Date | null; waitReason: string | null; automatic: boolean },
  ): Promise<void> {
    const operator = withdrawal.operator === 'orange' ? 'Orange Money' : 'MTN Mobile Money';
    const when = !withdrawal.automatic
      ? "L'équipe Kit Studio vous envoie l'argent sous 72 heures et vous écrit avec la référence de l'envoi."
      : withdrawal.sendAfter === null
        ? `${EmailService.escapeHtml(withdrawal.waitReason ?? "L'équipe Kit Studio valide l'envoi.")} Vous recevrez un e-mail dès l'envoi.`
        : withdrawal.sendAfter.getTime() <= Date.now() + 60_000
          ? "L'argent part tout de suite par notre prestataire de paiement SasPay : vous recevez en général un SMS de votre opérateur dans les minutes qui suivent, puis votre reçu par e-mail."
          : `${EmailService.escapeHtml(withdrawal.waitReason ?? '')} Envoi prévu le ${EmailService.frenchDateTime(withdrawal.sendAfter)} ; vous pouvez l'annuler d'ici là depuis « Mes gains ».`;
    await this.sendSellerMail(
      to,
      `Demande de retrait de ${EmailService.fcfa(withdrawal.amount)} reçue — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Nous avons bien reçu votre demande de retrait de <strong>${EmailService.fcfa(withdrawal.amount)}</strong> vers ${operator} (${EmailService.escapeHtml(withdrawal.phone)}).`,
          when,
          "<strong>Ce n'est pas vous ?</strong> Annulez cette demande tout de suite depuis « Mes gains », puis changez votre mot de passe et votre code PIN, et écrivez-nous depuis la page Contact.",
        ],
        button: { label: 'Voir mes gains', url: `${this.sellerAppUrl()}/vendeur/gains` },
      }),
    );
  }

  /** Envoi SasPay échoué : rien n'est parti, le retrait attend l'équipe ou une annulation du vendeur. */
  async sendSellerWithdrawalSendFailed(to: string, firstName: string, withdrawal: { amount: number; operator: string; phone: string; reason: string }): Promise<void> {
    const operator = withdrawal.operator === 'orange' ? 'Orange Money' : 'MTN Mobile Money';
    await this.sendSellerMail(
      to,
      "Votre retrait n'a pas pu être envoyé — Kit Studio",
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `L'envoi de votre retrait de <strong>${EmailService.fcfa(withdrawal.amount)}</strong> vers ${operator} (${EmailService.escapeHtml(withdrawal.phone)}) n'a pas abouti : ${EmailService.escapeHtml(withdrawal.reason)}. Aucun argent n'est parti.`,
          "L'équipe Kit Studio a été prévenue et va s'en occuper. Si le numéro est faux, annulez la demande depuis « Mes gains » (le montant revient dans votre solde) et refaites-la avec le bon numéro.",
        ],
        button: { label: 'Voir mes gains', url: `${this.sellerAppUrl()}/vendeur/gains` },
      }),
    );
  }

  /** Alerte de l'équipe Kit Studio sur un envoi d'argent (échec, pause, envoi bloqué). Renvoie false si l'e-mail n'est pas parti. */
  async sendAdminPayoutAlert(to: string, subject: string, lines: string[], page: '/retraits' | '/litiges' | '/paiement-en-ligne'): Promise<boolean> {
    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to,
        subject: `${subject} — Kit Studio Admin`,
        html: EmailService.sellerLayout({
          lines: ['Bonjour,', ...lines.map((line) => EmailService.escapeHtml(line))],
          button: { label: "Ouvrir l'admin", url: `${this.sellerAppUrl()}${page}` },
        }),
      });
      this.logger.log(`E-mail admin « ${subject} » envoyé à ${to}`);
      return true;
    } catch (error: unknown) {
      this.logger.error(`Échec envoi de l'alerte admin à ${to}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** Retrait refusé : l'argent est revenu dans le solde. */
  async sendSellerWithdrawalRejected(to: string, firstName: string, amount: number, note: string): Promise<void> {
    await this.sendSellerMail(
      to,
      'Retrait refusé — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Votre demande de retrait de ${EmailService.fcfa(amount)} n'a pas pu être payée. Motif :`,
          `<em>${EmailService.escapeHtml(note)}</em>`,
          'Le montant est revenu dans votre solde : vous pouvez faire une nouvelle demande.',
        ],
        button: { label: 'Voir mes gains', url: `${this.sellerAppUrl()}/vendeur/gains` },
      }),
    );
  }

  // ─────────────────────────────────────────────
  // Administration
  // ─────────────────────────────────────────────

  /**
   * Code de sécurité demandé avant de remplacer un mot de passe admin à changer.
   * Renvoie false si l'e-mail n'a pas pu partir : sans ce code, l'admin ne peut pas se connecter.
   */
  async sendAdminPasswordCode(to: string, code: string, minutes: number, reason: 'replace' | 'forgot' = 'replace'): Promise<boolean> {
    const subject = 'Votre code de sécurité — Kit Studio Admin';
    const intro =
      reason === 'forgot'
        ? "Vous avez demandé un nouveau mot de passe pour l'admin Kit Studio (« Mot de passe oublié »). Saisissez ce code sur la page de connexion, puis choisissez votre nouveau mot de passe."
        : "Quelqu'un vient de se connecter à l'admin Kit Studio avec le bon mot de passe. Par sécurité, ce mot de passe doit être remplacé : saisissez ce code sur la page de connexion, puis choisissez votre nouveau mot de passe.";
    const warning =
      reason === 'forgot'
        ? "Si ce n'est pas vous qui l'avez demandé, ignorez cet e-mail : sans ce code, personne ne peut changer votre mot de passe. Ne le transmettez à personne."
        : "Si ce n'est pas vous qui venez de vous connecter, quelqu'un connaît votre ancien mot de passe : ne transmettez ce code à personne, sans lui il ne peut pas entrer.";
    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to,
        subject,
        html: EmailService.sellerLayout({
          lines: ['Bonjour,', intro, `<span style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#A88BFF;">${code}</span>`],
          note: `Ce code est valable ${minutes} minutes. ${warning}`,
        }),
      });
      this.logger.log(`E-mail admin « ${subject} » envoyé à ${to}`);
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi du code de sécurité admin à ${to}: ${message}`);
      return false;
    }
  }

  // ─────────────────────────────────────────────
  // Annonces de mises à jour
  // ─────────────────────────────────────────────

  /**
   * Annonce d'une mise à jour de produit. Un client qui a déjà le produit reçoit un nouveau lien de
   * téléchargement ; les autres, le lien de la fiche. Chaque e-mail porte un lien de désinscription,
   * aussi dans les en-têtes List-Unsubscribe (désinscription en un clic dans Gmail).
   * Renvoie false si l'e-mail n'a pas pu partir.
   */
  async sendProductUpdate(
    to: string,
    data: {
      productName: string;
      version: string | null;
      message: string | null;
      productUrl: string;
      download: { url: string; hours: number; maxDownloads: number } | null;
      unsubscribeUrl: string;
      oneClickUnsubscribeUrl: string;
    },
  ): Promise<boolean> {
    const name = EmailService.escapeHtml(data.productName);
    const subject = `Mise à jour disponible : ${data.productName}`;
    const version = data.version?.trim() ? ` (version ${EmailService.escapeHtml(data.version.trim())})` : '';
    const lines = ['Bonjour,', `Une nouvelle version de <strong>${name}</strong>${version} est disponible sur Kit Studio.`];
    if (data.message) {
      lines.push(
        `<span style="display:block;border-left:3px solid #7A4DFF;padding-left:12px;color:#ddd;">${EmailService.multiline(data.message)}</span>`,
      );
    }
    lines.push(
      data.download
        ? `Vous avez déjà ce produit : téléchargez la nouvelle version avec le bouton ci-dessous (lien personnel valable ${data.download.hours} heures, ${data.download.maxDownloads} téléchargements).`
        : 'Découvrez-la sur Kit Studio.',
    );
    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to,
        subject,
        // Nodemailer ignore un en-tête List-Unsubscribe écrit à la main : il passe par l'option « list ».
        list: { unsubscribe: data.oneClickUnsubscribeUrl },
        headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        html: EmailService.sellerLayout({
          lines,
          button: data.download
            ? { label: 'Télécharger la nouvelle version', url: data.download.url }
            : { label: `Voir ${name}`, url: data.productUrl },
          note: `Vous recevez cet e-mail parce que vous avez déjà commandé sur Kit Studio. <a href="${data.unsubscribeUrl}" style="color:#999;">Ne plus recevoir ces annonces</a>.`,
        }),
      });
      this.logger.log(`Annonce « ${subject} » envoyée à ${to}`);
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi de l'annonce à ${to}: ${message}`);
      return false;
    }
  }

  /**
   * E-mail automatique d'une boutique (ou de Kit Studio) : après un achat, ou relance d'une commande non
   * payée. Le texte du vendeur est envoyé comme du texte (échappé), paragraphe par paragraphe. Expéditeur
   * affiché : « Boutique via Kit Studio », toujours depuis l'adresse de Kit Studio.
   */
  async sendAutomation(
    to: string,
    data: {
      senderName: string | null;
      subject: string;
      message: string;
      button: { label: string; url: string };
      reason: string;
      unsubscribeUrl: string | null;
      oneClickUnsubscribeUrl: string | null;
      test?: boolean;
    },
  ): Promise<boolean> {
    const address = /<([^>]+)>/.exec(this.fromAddress)?.[1] ?? this.fromAddress;
    const name = data.senderName ? `${data.senderName.replace(/["\r\n<>]/g, '').slice(0, 60)} via Kit Studio` : 'Kit Studio';
    const lines = data.message
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .map((paragraph) => EmailService.multiline(paragraph));
    if (data.test) {
      lines.unshift(
        '<span style="display:block;border:1px dashed #7A4DFF;padding:8px 12px;color:#C3B0FF;">Essai : vos clients recevront ce même e-mail, avec leur prénom et le produit commandé.</span>',
      );
    }
    const unsubscribe = data.unsubscribeUrl
      ? ` <a href="${data.unsubscribeUrl}" style="color:#999;">Ne plus recevoir ces e-mails</a>.`
      : '';
    try {
      await this.transporter.sendMail({
        from: { name, address },
        to,
        subject: data.test ? `[Essai] ${data.subject}` : data.subject,
        // Nodemailer ignore un en-tête List-Unsubscribe écrit à la main : il passe par l'option « list ».
        ...(data.oneClickUnsubscribeUrl
          ? { list: { unsubscribe: data.oneClickUnsubscribeUrl }, headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
          : {}),
        html: EmailService.sellerLayout({
          lines,
          button: { label: EmailService.escapeHtml(data.button.label), url: data.button.url },
          note: `${EmailService.escapeHtml(data.reason)}${unsubscribe}`,
        }),
      });
      this.logger.log(`E-mail automatique « ${data.subject} » envoyé à ${to}`);
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi de l'e-mail automatique à ${to}: ${message}`);
      return false;
    }
  }

  // ─────────────────────────────────────────────
  // Espace client
  // ─────────────────────────────────────────────

  /** Lien de connexion à l'espace client (sans mot de passe). */
  async sendClientLoginLink(to: string, link: string, minutes: number): Promise<void> {
    await this.sendBuyerMail(
      to,
      'Votre lien de connexion à votre espace — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          'Bonjour,',
          'Voici votre lien pour ouvrir votre espace client : vous y retrouvez tous vos achats, vos liens de téléchargement et vos demandes de remboursement.',
        ],
        button: { label: 'Ouvrir mon espace', url: link },
        note: `Ce lien est valable ${minutes} minutes et ne sert qu'une fois. Vous n'avez rien demandé ? Ignorez cet e-mail : personne ne peut ouvrir votre espace sans ce lien.`,
      }),
    );
  }

  // ─────────────────────────────────────────────
  // Litiges (demandes de remboursement)
  // ─────────────────────────────────────────────

  private async sendBuyerMail(to: string, subject: string, html: string): Promise<void> {
    try {
      await this.transporter.sendMail({ from: this.fromAddress, to, subject, html });
      this.logger.log(`E-mail client « ${subject} » envoyé à ${to}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi e-mail client à ${to}: ${message}`);
    }
  }

  private static multiline(value: string): string {
    return EmailService.escapeHtml(value).replace(/\n/g, '<br>');
  }

  private static frenchDateTime(date: Date): string {
    return date.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Douala' });
  }

  private static frenchDate(date: Date): string {
    return date.toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
  }

  /** « +237699001234 » → « +2376•••••234 ». */
  private static maskPhone(phone: string): string {
    return phone.length > 8 ? `${phone.slice(0, 5)}•••••${phone.slice(-3)}` : phone;
  }

  /** Accusé de réception d'une demande de remboursement, avec sa référence. */
  async sendDisputeReceived(
    to: string,
    name: string,
    dispute: { reference: string; productName: string; reasonLabel: string; sellerDeadline: Date | null },
  ): Promise<void> {
    await this.sendBuyerMail(
      to,
      `Demande de remboursement ${dispute.reference} enregistrée — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(name)},`,
          `Nous avons bien reçu votre demande de remboursement pour « ${EmailService.escapeHtml(dispute.productName)} » (${EmailService.escapeHtml(dispute.reasonLabel)}).`,
          `Référence : <strong>${dispute.reference}</strong>`,
          dispute.sellerDeadline
            ? `Le vendeur a jusqu'au ${EmailService.frenchDate(dispute.sellerDeadline)} pour vous répondre ou corriger son produit. Notre équipe prend ensuite la décision et vous écrit, en général sous 5 jours ouvrés.`
            : 'Notre équipe examine votre demande et vous répond par e-mail, en général sous 5 jours ouvrés.',
          'Si la demande est acceptée, le montant vous est renvoyé par Mobile Money sous 10 jours ouvrés.',
        ],
        note: `Gardez cette référence : indiquez-la si vous nous écrivez (${this.storefrontUrl()}/contact).`,
      }),
    );
  }

  /** Le vendeur est prévenu d'un litige sur son produit et du délai pour répondre. */
  async sendSellerDisputeOpened(
    to: string,
    firstName: string,
    dispute: { reference: string; productName: string; reasonLabel: string; description: string; deadline: Date },
  ): Promise<void> {
    await this.sendSellerMail(
      to,
      `Litige ${dispute.reference} sur « ${dispute.productName} » : répondez sous 5 jours — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(firstName)},`,
          `Un acheteur demande le remboursement de « ${EmailService.escapeHtml(dispute.productName)} ». Motif : ${EmailService.escapeHtml(dispute.reasonLabel)}.`,
          `<em>${EmailService.multiline(dispute.description)}</em>`,
          `Répondez avant le <strong>${EmailService.frenchDate(dispute.deadline)}</strong> : expliquez la situation, corrigez votre produit si besoin (le nouveau fichier est analysé puis livré), ou acceptez le remboursement. Sans réponse, notre équipe décidera seule.`,
          'Pendant le litige, le montant de cette vente reste bloqué dans votre solde.',
        ],
        button: { label: 'Répondre au litige', url: `${this.sellerAppUrl()}/vendeur/litiges` },
      }),
    );
  }

  /** Décision sur la demande : remboursement accordé (montant, compte) ou refus (motif). */
  async sendDisputeDecision(
    to: string,
    name: string,
    decision: {
      reference: string;
      productName: string;
      accepted: boolean;
      amount: number;
      operatorLabel: string;
      phone: string;
      note: string | null;
    },
  ): Promise<void> {
    const product = `« ${EmailService.escapeHtml(decision.productName)} »`;
    const note = decision.note ? [`<em>${EmailService.multiline(decision.note)}</em>`] : [];
    const html = decision.accepted
      ? EmailService.sellerLayout({
          lines: [
            `Bonjour ${EmailService.escapeHtml(name)},`,
            `Votre demande ${decision.reference} concernant ${product} est <strong>acceptée</strong>.`,
            ...note,
            `Nous vous renvoyons <strong>${EmailService.fcfa(decision.amount)}</strong> sur votre compte ${EmailService.escapeHtml(decision.operatorLabel)} (${EmailService.maskPhone(decision.phone)}) sous 10 jours ouvrés. Vous recevrez un e-mail avec la référence de l'envoi.`,
            'Les liens de téléchargement de ce produit ne fonctionnent plus.',
          ],
        })
      : EmailService.sellerLayout({
          lines: [
            `Bonjour ${EmailService.escapeHtml(name)},`,
            `Après examen, votre demande ${decision.reference} concernant ${product} n'est pas acceptée. Motif :`,
            ...note,
            "Vos liens de téléchargement restent valables jusqu'à leur date d'expiration.",
          ],
          note: `Une question ? Écrivez-nous en indiquant la référence ${decision.reference} : ${this.storefrontUrl()}/contact`,
        });
    await this.sendBuyerMail(
      to,
      decision.accepted ? `Remboursement accordé (${decision.reference}) — Kit Studio` : `Demande de remboursement ${decision.reference} refusée — Kit Studio`,
      html,
    );
  }

  /** Issue du litige pour le vendeur : vente retirée de son solde, ou montant débloqué. */
  async sendSellerDisputeDecision(
    to: string,
    firstName: string,
    decision: { reference: string; productName: string; accepted: boolean; sellerAmount: number | null; note: string | null },
  ): Promise<void> {
    const product = `« ${EmailService.escapeHtml(decision.productName)} »`;
    const amount = decision.sellerAmount !== null ? ` (${EmailService.fcfa(decision.sellerAmount)})` : '';
    const note = decision.note ? [`<em>${EmailService.multiline(decision.note)}</em>`] : [];
    await this.sendSellerMail(
      to,
      decision.accepted ? `Litige ${decision.reference} : acheteur remboursé — Kit Studio` : `Litige ${decision.reference} clos sans remboursement — Kit Studio`,
      EmailService.sellerLayout({
        lines: decision.accepted
          ? [
              `Bonjour ${EmailService.escapeHtml(firstName)},`,
              `Le litige ${decision.reference} sur ${product} s'est conclu par le remboursement de l'acheteur.`,
              ...note,
              `La vente${amount} est retirée de votre solde, comme le prévoient les conditions vendeurs.`,
            ]
          : [
              `Bonjour ${EmailService.escapeHtml(firstName)},`,
              `Le litige ${decision.reference} sur ${product} est clos : l'acheteur n'est pas remboursé.`,
              ...note,
              `Le montant de la vente${amount} n'est plus bloqué : il devient retirable selon le délai de sécurité habituel.`,
            ],
        button: { label: 'Voir mes litiges', url: `${this.sellerAppUrl()}/vendeur/litiges` },
      }),
    );
  }

  /** Reçu : l'argent du remboursement a été envoyé. */
  async sendDisputeRefunded(
    to: string,
    name: string,
    refund: { reference: string; productName: string; amount: number; operatorLabel: string; phone: string; transferReference: string },
  ): Promise<void> {
    await this.sendBuyerMail(
      to,
      `Remboursement envoyé (${refund.reference}) — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          `Bonjour ${EmailService.escapeHtml(name)},`,
          `Nous vous avons renvoyé <strong>${EmailService.fcfa(refund.amount)}</strong> pour « ${EmailService.escapeHtml(refund.productName)} » (demande ${refund.reference}).`,
          `Compte : ${EmailService.escapeHtml(refund.operatorLabel)} (${EmailService.maskPhone(refund.phone)})<br>` +
            `Référence de l'envoi : <strong>${EmailService.escapeHtml(refund.transferReference)}</strong>`,
          "Vous ne voyez pas l'argent sous 48 heures ? Écrivez-nous en indiquant ces références.",
        ],
        note: `${this.storefrontUrl()}/contact`,
      }),
    );
  }

  // ─────────────────────────────────────────────
  // Sauvegardes
  // ─────────────────────────────────────────────

  /** Alerte : une sauvegarde automatique a échoué. */
  async sendBackupAlert(to: string, what: string, reason: string, adminUrl: string): Promise<void> {
    await this.sendSellerMail(
      to,
      'Sauvegarde en échec — Kit Studio',
      EmailService.sellerLayout({
        lines: [
          `La sauvegarde automatique de cette nuit n'a pas fonctionné : échec de ${EmailService.escapeHtml(what)}.`,
          `Motif : <em>${EmailService.escapeHtml(reason)}</em>`,
          'Le site continue de fonctionner, mais les données ne sont plus copiées tant que le problème dure.',
        ],
        button: { label: 'Voir les sauvegardes', url: adminUrl },
      }),
    );
  }

  /** Intégration (webhook, Brevo, Mailchimp) mise en pause parce que l'outil ne répond plus. */
  async sendIntegrationPaused(to: string, firstName: string | null, name: string, reason: string, url: string): Promise<void> {
    await this.sendSellerMail(
      to,
      `Intégration en pause : ${name} — Kit Studio`,
      EmailService.sellerLayout({
        lines: [
          firstName ? `Bonjour ${EmailService.escapeHtml(firstName)},` : 'Bonjour,',
          `Votre intégration « ${EmailService.escapeHtml(name)} » ne fonctionne plus : nous l'avons mise en pause pour ne pas envoyer vos ventes dans le vide.`,
          `Dernière erreur : <em>${EmailService.escapeHtml(reason)}</em>`,
          "Vérifiez l'adresse ou la clé dans votre outil (Zapier, Make, n8n, Brevo, Mailchimp…), puis réactivez l'intégration : les ventes suivantes lui seront de nouveau envoyées.",
        ],
        button: { label: 'Voir mes intégrations', url },
      }),
    );
  }

  // ─────────────────────────────────────────────
  // Formulaire de contact
  // ─────────────────────────────────────────────

  /**
   * Réponse de l'équipe à un message du formulaire de contact, avec le message d'origine en rappel.
   * Renvoie false si l'envoi échoue, pour que l'administrateur le sache.
   */
  async sendSupportReply(params: {
    to: string;
    name: string;
    topicLabel: string;
    message: string;
    reply: string;
    replyTo: string | null;
    contactUrl: string;
  }): Promise<boolean> {
    const text = (value: string) => EmailService.escapeHtml(value).replace(/\n/g, '<br>');
    const html = EmailService.sellerLayout({
      lines: [
        `Bonjour ${EmailService.escapeHtml(params.name)},`,
        text(params.reply),
        `<span style="color:#999;">Votre message (${EmailService.escapeHtml(params.topicLabel)}) :</span><br>` +
          `<span style="color:#bbb;">${text(params.message)}</span>`,
      ],
      note: params.replyTo
        ? 'Vous pouvez répondre directement à cet e-mail.'
        : `Pour nous écrire à nouveau, utilisez le formulaire de contact : ${EmailService.escapeHtml(params.contactUrl)}`,
    });
    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: params.to,
        subject: 'Réponse à votre message — Kit Studio',
        html,
        ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      });
      this.logger.log(`Réponse au message de contact envoyée à ${params.to}`);
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Échec envoi de la réponse de contact à ${params.to}: ${message}`);
      return false;
    }
  }
}
