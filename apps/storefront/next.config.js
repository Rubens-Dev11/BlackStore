/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    // En dev, l'optimiseur next/image tourne dans le conteneur et ne peut pas
    // joindre localhost:9000 (= le conteneur lui-même). On désactive donc
    // l'optimisation en dev : le navigateur charge l'URL presigned directement.
    // En prod, le domaine public du stockage est joignable des deux côtés.
    unoptimized: process.env.NODE_ENV !== 'production',
    remotePatterns: [
      // MinIO (dev). En prod, ajouter le domaine public du stockage.
      { protocol: 'http', hostname: 'localhost', port: '9000', pathname: '/**' },
      { protocol: 'https', hostname: 'api.blackstore.pymail.cm', pathname: '/**' },
    ],
  },
  // Seules les pages du widget d'achat (/integrer/…) peuvent s'afficher dans le cadre d'un autre site. Les autres
  // pages (commande, téléchargement…) le refusent : personne ne peut les piéger sous un faux bouton.
  async headers() {
    return [
      {
        source: '/integrer/:path*',
        headers: [{ key: 'Content-Security-Policy', value: 'frame-ancestors *' }],
      },
      {
        source: '/:path((?!integrer/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
