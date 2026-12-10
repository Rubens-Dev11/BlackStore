import * as http from 'http';
import * as https from 'https';
import { lookup as dnsLookup, LookupAddress } from 'dns';
import { isIP } from 'net';
import { isPrivateAddress } from './integration-rules';

export interface HttpResult {
  status: number;
  body: string;
}

const TIMEOUT_MS = 10_000;
const MAX_BODY = 2000;

/**
 * Requête vers un outil extérieur (webhook, Brevo, Mailchimp) : adresse résolue puis vérifiée à chaque
 * appel (jamais le serveur lui-même ni un réseau interne, même si le nom de domaine change d'adresse entre
 * deux appels), pas de redirection suivie, 10 secondes au plus, réponse lue sur 2 000 caractères.
 */
export function safeRequest(
  method: 'GET' | 'POST' | 'PUT',
  rawUrl: string,
  options: { headers?: Record<string, string>; body?: string; allowPrivate?: boolean } = {},
): Promise<HttpResult> {
  const url = new URL(rawUrl);
  const allowPrivate = options.allowPrivate ?? false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && isIP(host) && isPrivateAddress(host)) {
    return Promise.reject(new Error('Adresse interne refusée'));
  }
  const lib = url.protocol === 'https:' ? https : http;
  const lookup = (
    hostname: string,
    lookupOptions: { all?: boolean; family?: number },
    callback: (error: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void,
  ) => {
    dnsLookup(hostname, { family: lookupOptions.family, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const list = addresses as LookupAddress[];
      if (list.length === 0 || (!allowPrivate && list.some((a) => isPrivateAddress(a.address)))) {
        return callback(Object.assign(new Error('Adresse interne refusée'), { code: 'EPRIVATE' }));
      }
      if (lookupOptions.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
  return new Promise((resolve, reject) => {
    const request = lib.request(
      url,
      { method, headers: options.headers, lookup: lookup as never, timeout: TIMEOUT_MS },
      (response) => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          if (data.length < MAX_BODY) data += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: data.slice(0, MAX_BODY) }));
        response.on('error', reject);
      },
    );
    const timer = setTimeout(() => request.destroy(new Error('Pas de réponse en 10 secondes')), TIMEOUT_MS);
    request.on('close', () => clearTimeout(timer));
    request.on('timeout', () => request.destroy(new Error('Pas de réponse en 10 secondes')));
    request.on('error', reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

/** Message d'erreur lisible pour le vendeur (sans détail technique inutile). */
export function requestErrorMessage(error: unknown): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Adresse introuvable (nom de domaine inconnu).';
  if (code === 'ECONNREFUSED') return 'Connexion refusée par le serveur distant.';
  if (code === 'EPRIVATE') return 'Adresse interne refusée : utilisez une adresse publique.';
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 200);
}
