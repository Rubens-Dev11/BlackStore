import { BlockList, isIP } from 'net';

/**
 * Robots qui ouvrent les pages comme un navigateur (moteurs de recherche, aperçus de liens) : ils ne sont pas des
 * visiteurs. « Cubot » est une marque de téléphones, pas un robot.
 */
const ROBOT_AGENT =
  /(?<!cu)bot\b|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-(external|webindex)|headlesschrome|lighthouse|pagespeed|claude/i;

/**
 * Réseaux de Meta (AS32934) : après chaque publication, Facebook ouvre le lien depuis ses serveurs avec un navigateur
 * ordinaire. Sans ce tri, ces contrôles passeraient pour des clients venus de Facebook.
 */
const META_NETWORKS = [
  '31.13.24.0/21', '31.13.64.0/18', '45.64.40.0/22', '57.141.0.0/16', '57.144.0.0/14', '66.220.144.0/20', '69.63.176.0/20',
  '69.171.224.0/19', '74.119.76.0/22', '102.132.96.0/20', '103.4.96.0/22', '129.134.0.0/16', '147.75.208.0/20', '157.240.0.0/16',
  '163.70.128.0/17', '173.252.64.0/18', '179.60.192.0/22', '185.60.216.0/22', '185.89.216.0/22', '204.15.20.0/22',
  '2a03:2880::/29', '2620:0:1c00::/40', '2620:10d:c090::/44',
];
const metaNetworks = new BlockList();
for (const network of META_NETWORKS) {
  const [address, prefix] = network.split('/');
  metaNetworks.addSubnet(address, Number(prefix), isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export function isRobot(userAgent: string | null | undefined, ip: string): boolean {
  if (!userAgent?.trim() || ROBOT_AGENT.test(userAgent)) return true;
  const family = isIP(ip);
  return family !== 0 && metaNetworks.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}
