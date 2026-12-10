/** Hosts that must never serve visual explorations (the official production domain). */
const OFFICIAL_HOSTS = new Set(["bloomtool.com.br", "www.bloomtool.com.br"]);

export function isExploreBlockedHost(hostname: string): boolean {
  return OFFICIAL_HOSTS.has(hostname.trim().toLowerCase().replace(/\.$/, ""));
}
