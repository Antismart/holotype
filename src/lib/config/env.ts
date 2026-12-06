import type { DataSource, SolanaCluster } from '@/lib/record/types';

/**
 * Everything the application reads from the environment, resolved once and validated.
 *
 * Defaults are chosen so that a clone with no `.env.local` at all still runs end to end: fixture
 * data, file storage, no anchoring. That is what makes the project reviewable by someone who has
 * no CoinGecko key and no funded Solana keypair.
 */
export interface AppConfig {
  dataSource: DataSource;
  /**
   * Which synthetic fixture variant a fixture capture serves, or `null` for the default.
   *
   * Both the CoinGecko source and the mint reader read this, so market data and chain facts in a
   * fixture record always describe the same moment. Serving `day-11` market data beside `day-02`
   * chain facts would produce a record that never existed.
   */
  fixtureVariant: string | null;
  coingecko: { apiKey: string | null; baseUrl: string; apiKeyHeader: string };
  store: StoreKind;
  databaseUrl: string | null;
  /**
   * Where token mint accounts are read, which is a different question from where hashes are
   * anchored.
   *
   * Tokens live on mainnet; anchoring during development happens on devnet. Sharing one URL
   * between the two sent the mint read to the anchoring cluster, where a mainnet token has no
   * account, and every chain fact in the record came back null with a read error. Defaults to
   * mainnet for that reason, whatever cluster the anchor uses.
   */
  solanaReadRpcUrl: string;
  anchor: {
    mode: AnchorMode;
    cluster: SolanaCluster;
    rpcUrl: string;
    secretKeyBase58: string | null;
  };
  /** Public origin used to build citation and verify links. No trailing slash. */
  baseUrl: string;
}

/** A source of environment variables. Plain record so tests can pass a literal. */
export type EnvLike = Record<string, string | undefined>;

/**
 * The live environment, read in a way a bundler cannot snapshot.
 *
 * Next.js's production bundler statically replaces `process.env` references in server code with
 * the values present when `next build` ran. For a configuration object that is the wrong
 * behaviour: a built image would carry its build machine's settings for ever and silently ignore
 * the API key, store and anchor mode it was actually started with. Reaching the same object
 * through `globalThis` leaves nothing for the bundler to inline, so the values are read when a
 * capture runs. Verified against a production build, not assumed.
 */
function runtimeEnv(): EnvLike {
  const host = globalThis as { process?: { env?: EnvLike } };
  return host.process?.env ?? {};
}

export type StoreKind = 'memory' | 'file' | 'postgres';
export type AnchorMode = 'memo' | 'none';

/** Thrown when the environment asks for something it has not supplied the means to do. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const DEFAULT_COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
const DEFAULT_COINGECKO_KEY_HEADER = 'x-cg-pro-api-key';
const DEFAULT_BASE_URL = 'http://localhost:3000';

const CLUSTER_RPC_URLS: Record<SolanaCluster, string> = {
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
  devnet: 'https://api.devnet.solana.com',
  testnet: 'https://api.testnet.solana.com',
  localnet: 'http://127.0.0.1:8899',
};

function readOneOf<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  fallback: T,
  name: string,
): T {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim();
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new ConfigError(`${name} must be one of ${allowed.join(', ')} — got "${value}".`);
}

function readOptional(raw: string | undefined): string | null {
  const value = raw?.trim();
  return value === undefined || value === '' ? null : value;
}

/**
 * Resolve and validate configuration.
 *
 * Fails loudly on a combination that cannot work — `live` data with no API key, Postgres with no
 * DSN, memo anchoring with no signing key — rather than failing later inside a capture, where the
 * cause would be buried in a source-call error.
 */
export function loadConfig(env: EnvLike = runtimeEnv()): AppConfig {
  // Live is the default on purpose. Records are claims about a real token at a real moment, so
  // serving synthetic data must be something a person chose, never something they got by not
  // configuring anything. Running on fixtures is a one-word opt-in and the choice is recorded
  // inside every record's hash.
  const dataSource = readOneOf<DataSource>(
    env.HOLOTYPE_DATA_SOURCE,
    ['live', 'fixture'],
    'live',
    'HOLOTYPE_DATA_SOURCE',
  );
  const apiKey = readOptional(env.COINGECKO_API_KEY);
  if (dataSource === 'live' && apiKey === null) {
    throw new ConfigError(
      'No COINGECKO_API_KEY is set, so captures cannot reach the CoinGecko API.\n' +
        '  To capture real tokens: put COINGECKO_API_KEY=<your key> in .env.local.\n' +
        '  To explore without a key: set HOLOTYPE_DATA_SOURCE=fixture, which serves the\n' +
        '  checked-in synthetic specimen. Records captured that way are labelled\n' +
        '  dataSource: "fixture" and must never be presented as real market data.',
    );
  }

  const store = readOneOf<StoreKind>(
    env.HOLOTYPE_STORE,
    ['memory', 'file', 'postgres'],
    'file',
    'HOLOTYPE_STORE',
  );
  const databaseUrl = readOptional(env.DATABASE_URL);
  if (store === 'postgres' && databaseUrl === null) {
    throw new ConfigError('HOLOTYPE_STORE=postgres needs DATABASE_URL.');
  }

  const mode = readOneOf<AnchorMode>(
    env.HOLOTYPE_ANCHOR_MODE,
    ['memo', 'none'],
    'none',
    'HOLOTYPE_ANCHOR_MODE',
  );
  const cluster = readOneOf<SolanaCluster>(
    env.SOLANA_CLUSTER,
    ['mainnet-beta', 'devnet', 'testnet', 'localnet'],
    'devnet',
    'SOLANA_CLUSTER',
  );
  const secretKeyBase58 = readOptional(env.SOLANA_ANCHOR_SECRET_KEY);
  if (mode === 'memo' && secretKeyBase58 === null) {
    throw new ConfigError(
      'HOLOTYPE_ANCHOR_MODE=memo needs SOLANA_ANCHOR_SECRET_KEY to sign the anchor transaction.',
    );
  }

  return {
    solanaReadRpcUrl: readOptional(env.SOLANA_READ_RPC_URL) ?? CLUSTER_RPC_URLS['mainnet-beta'],
    dataSource,
    fixtureVariant: readOptional(env.HOLOTYPE_FIXTURE_VARIANT),
    coingecko: {
      apiKey,
      baseUrl: readOptional(env.COINGECKO_API_BASE_URL) ?? DEFAULT_COINGECKO_BASE_URL,
      apiKeyHeader: readOptional(env.COINGECKO_API_KEY_HEADER) ?? DEFAULT_COINGECKO_KEY_HEADER,
    },
    store,
    databaseUrl,
    anchor: {
      mode,
      cluster,
      rpcUrl: readOptional(env.SOLANA_RPC_URL) ?? CLUSTER_RPC_URLS[cluster],
      secretKeyBase58,
    },
    baseUrl: (readOptional(env.NEXT_PUBLIC_BASE_URL) ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
  };
}

let cached: AppConfig | null = null;

/** The process-wide configuration, resolved on first use. */
export function getConfig(): AppConfig {
  cached ??= loadConfig();
  return cached;
}

/** Drop the cached configuration. For tests only. */
export function resetConfigCache(): void {
  cached = null;
}
