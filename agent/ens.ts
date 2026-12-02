// ENS lookups for the Token Radar agent.
//
// The agent resolves ENS names through the free ENSIdeas API (no key):
//   GET https://api.ensideas.com/ens/resolve/<name>.eth
// A name that is not registered answers 200 with address null; a registered
// name answers with its address and avatar. The official ENS subgraph on The
// Graph's hosted service is dead (it redirects), and ENSData redirects too,
// so ENSIdeas is the free path that actually responds.
//
// The agent's own identity is an ENS name it claims: grand-filament.eth.
// It is not registered (resolution returns address null), so the feed says
// so honestly instead of pretending the name is owned.

const ENSIDEAS = 'https://api.ensideas.com/ens/resolve';

/** The agent's identity: a name and the ENS name it presents itself under. */
export const AGENT_IDENTITY = {
  name: 'Grand Filament',
  ens: 'grand-filament.eth',
};

/** What one ENS lookup found. */
export interface EnsLookup {
  name: string;
  address: string | null;
  avatar: string | null;
  registered: boolean;
}

/** Resolve one ENS name. Never throws: a failed lookup is an unregistered name. */
export async function resolveEns(name: string): Promise<EnsLookup> {
  const out: EnsLookup = { name, address: null, avatar: null, registered: false };
  try {
    const res = await fetch(`${ENSIDEAS}/${encodeURIComponent(name)}`, {
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return out;
    const data = (await res.json()) as { address?: unknown; avatar?: unknown };
    if (typeof data.address === 'string' && data.address.length > 0) {
      out.address = data.address;
      out.registered = true;
    }
    if (typeof data.avatar === 'string' && data.avatar.length > 0) out.avatar = data.avatar;
  } catch {
    // Network or timeout: treat as unregistered, the feed says so.
  }
  return out;
}

/** Resolve several names at once. Each lookup is independent. */
export async function resolveMany(names: string[]): Promise<EnsLookup[]> {
  return Promise.all(names.map((n) => resolveEns(n)));
}
