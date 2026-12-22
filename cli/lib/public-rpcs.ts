/**
 * Keyless public endpoints for chain 97, from chainid.network, chainlist and ADR-012 (22 Dec 2026). They hold no key, so
 * the web app may contain them. Reports use the names. What each one allows a web page to do is in reports/p4-web.json.
 */
export const PUBLIC_RPCS = {
  sentio: "https://bsc-testnet.rpc.sentio.xyz",
  thirdweb: "https://97.rpc.thirdweb.com",
  publicnode: "https://bsc-testnet-rpc.publicnode.com",
  drpc: "https://bsc-testnet.drpc.org",
  onfinality: "https://bnb-testnet.api.onfinality.io/public",
  chainpulse: "https://bsc-rpc-public.chainpulse.cc/testnet",
  routemesh: "https://lb.routeme.sh/rpc/evm/97",
  terminet: "https://bsctestapi.terminet.io/rpc",
  blastapi: "https://bsc-testnet.public.blastapi.io",
  zan: "https://api.zan.top/bsc-testnet",
  omnia: "https://endpoints.omniatech.io/v1/bsc/testnet/public",
  "bnbchain seed 1": "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "bnbchain seed 2": "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  bnbchain: "https://bsc-testnet.bnbchain.org",
} as const;
export type PublicRpc = keyof typeof PUBLIC_RPCS;

const plain = (u: string) => u.trim().toLowerCase().replace(/\/$/, "");
const known = new Set(Object.values(PUBLIC_RPCS).map(plain));
/** Exactly one of the endpoints above: the same host with a path, a query or a login is somebody's private URL. */
export const isPublicRpc = (url: string) => known.has(plain(url));
