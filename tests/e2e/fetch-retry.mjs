// Chargé avant chaque série par run-regressions.sh (node --import ./fetch-retry.mjs).
// Quand une connexion gardée ouverte entre deux requêtes est coupée par le serveur
// au moment où la série la réutilise, fetch échoue avec « read ECONNRESET » sans
// qu'aucune réponse ne soit arrivée. Les navigateurs rejouent alors la requête une
// fois ; on fait de même, en le signalant dans le journal.
const originalFetch = globalThis.fetch;
const CODES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);

globalThis.fetch = async (input, init) => {
  try {
    return await originalFetch(input, init);
  } catch (error) {
    const code = error?.cause?.code;
    const replayable = !(init?.body instanceof ReadableStream) && !(input instanceof Request);
    if (!CODES.has(code) || !replayable) throw error;
    const url = typeof input === 'string' ? input : String(input);
    console.log(`  (connexion coupée [${code}] sur ${init?.method ?? 'GET'} ${url} : requête rejouée une fois)`);
    return originalFetch(input, init);
  }
};
