import fs from 'node:fs/promises';
import path from 'node:path';
import type express from 'express';
import YAML from 'yaml';

export interface ServerConfig {
  host: string;
  port: number;
  expected_domain: string;
  allow_loopback: boolean;
  allowed_origins: string[];
  public_url: string;
  trust_proxy: boolean;
  max_request_body_mb: number;
}

export const DEFAULT_SERVER_YAML = `# Stagecraft Server Configuration
# Stored outside distribution in the projects folder (or override via STAGECRAFT_SERVER_CONFIG).
# Changes to port, host, or limits take effect after restarting the Stagecraft server.

# Network bind address ("0.0.0.0" for all interfaces / container, "127.0.0.1" for local only).
host: "0.0.0.0"

# Listening HTTP port (defaults to 3000; overridable via STAGECRAFT_PORT).
port: 3000

# Optional canonical domain or host:port (e.g. "writing.example.com" or "localhost:3000").
# Leave empty ("") to accept any Host header (recommended behind dynamic preview URLs).
# When set, enforces Host header checks (DNS-rebinding protection) and enables matching CORS origins.
expected_domain: ""

# Allow localhost / 127.0.0.1 / ::1 Host headers even when expected_domain is set.
allow_loopback: true

# Additional explicit CORS origins permitted to call /api/* (e.g. ["https://studio.example.com"]).
allowed_origins: []

# Optional public base URL shown in startup logs (defaults to APP_URL or local bind address).
public_url: ""

# Trust X-Forwarded-* headers from a reverse proxy (Cloud Run, Nginx, Caddy).
trust_proxy: true

# Maximum JSON request body size in megabytes (1..50).
max_request_body_mb: 5
`;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]?.split(',')[0]?.trim();
  if (typeof value === 'string') return value.split(',')[0]?.trim();
  return undefined;
}

export function normalizeExpectedDomain(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (/[\r\n\s]/.test(trimmed)) {
    throw new Error(`Invalid expected_domain "${trimmed}": must not contain whitespace.`);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid expected_domain URL "${trimmed}".`);
    }
    return parsed.host.toLowerCase();
  }
  const withoutTrailingSlash = trimmed.replace(/\/+$/, '');
  if (withoutTrailingSlash.includes('/')) {
    throw new Error(`Invalid expected_domain "${trimmed}": must be a domain or host:port without paths.`);
  }
  return withoutTrailingSlash.toLowerCase();
}

export function normalizeOrigin(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid allowed_origins entry "${trimmed}": must be a valid http(s) origin.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid allowed_origins entry "${trimmed}": only http and https are supported.`);
  }
  return parsed.origin.toLowerCase();
}

export function parseHostHeader(rawHost: string | undefined): {
  hostWithPort: string;
  hostname: string;
} | null {
  const trimmed = rawHost?.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.startsWith('[')) {
    const closeBracket = trimmed.indexOf(']');
    if (closeBracket === -1) return null;
    const hostname = trimmed.slice(0, closeBracket + 1);
    return { hostWithPort: trimmed, hostname };
  }

  const colonIdx = trimmed.indexOf(':');
  const hostname = colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed;
  return { hostWithPort: trimmed, hostname };
}

export function isHostAllowed(
  rawHostHeader: string | undefined,
  config: ServerConfig
): { allowed: boolean; reason?: string } {
  if (!config.expected_domain) {
    return { allowed: true };
  }
  const parsed = parseHostHeader(rawHostHeader);
  if (!parsed) {
    return { allowed: false, reason: 'Missing or malformed Host header.' };
  }
  if (config.allow_loopback && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return { allowed: true };
  }

  const expectedHasPort =
    config.expected_domain.startsWith('[')
      ? config.expected_domain.includes(']:')
      : config.expected_domain.includes(':');

  const matches = expectedHasPort
    ? parsed.hostWithPort === config.expected_domain
    : parsed.hostname === config.expected_domain;

  if (!matches) {
    return {
      allowed: false,
      reason: `Host "${parsed.hostWithPort}" does not match configured expected_domain "${config.expected_domain}".`,
    };
  }
  return { allowed: true };
}

export function isOriginAllowed(
  rawOriginHeader: string | undefined,
  config: ServerConfig
): boolean {
  if (!rawOriginHeader) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawOriginHeader.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const origin = parsed.origin.toLowerCase();
  if (config.allowed_origins.includes(origin)) {
    return true;
  }
  if (config.public_url) {
    try {
      if (new URL(config.public_url).origin.toLowerCase() === origin) {
        return true;
      }
    } catch {
      // Ignore malformed public_url
    }
  }
  if (config.expected_domain) {
    const expectedHasPort =
      config.expected_domain.startsWith('[')
        ? config.expected_domain.includes(']:')
        : config.expected_domain.includes(':');
    if (expectedHasPort) {
      return parsed.host.toLowerCase() === config.expected_domain;
    }
    return parsed.hostname.toLowerCase() === config.expected_domain;
  }
  return false;
}

function parseBooleanSetting(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const norm = raw.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
  }
  return fallback;
}

export function resolveProjectsDir(
  baseCwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): string {
  const configured = env.STAGECRAFT_PROJECTS_DIR?.trim();
  if (!configured) {
    return path.resolve(baseCwd, 'projects');
  }
  return path.isAbsolute(configured)
    ? path.resolve(configured)
    : path.resolve(baseCwd, configured);
}

export async function ensureServerConfigYaml(
  projectsDir: string,
  options?: { configPath?: string; env?: NodeJS.ProcessEnv }
): Promise<{ config: ServerConfig; configPath: string }> {
  const env = options?.env ?? process.env;
  const configPath = path.resolve(
    options?.configPath?.trim() ||
      env.STAGECRAFT_SERVER_CONFIG?.trim() ||
      path.join(projectsDir, 'server.yaml')
  );

  await fs.mkdir(path.dirname(configPath), { recursive: true });
  try {
    await fs.access(configPath);
  } catch {
    await fs.writeFile(configPath, DEFAULT_SERVER_YAML, 'utf8');
  }

  const raw = await fs.readFile(configPath, 'utf8');
  const parsed = (YAML.parse(raw) ?? {}) as Record<string, unknown>;

  const rawHost = env.STAGECRAFT_HOST?.trim() || String(parsed.host ?? '0.0.0.0').trim();
  if (!rawHost || /[\r\n]/.test(rawHost)) {
    throw new Error(`Invalid server host "${rawHost}" in server configuration.`);
  }

  const rawPortVal =
    env.STAGECRAFT_PORT?.trim() !== undefined && env.STAGECRAFT_PORT?.trim() !== ''
      ? env.STAGECRAFT_PORT.trim()
      : parsed.port ?? 3000;
  const portNum = Number(rawPortVal);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error(
      `Invalid server port "${String(rawPortVal)}": expected an integer between 1 and 65535.`
    );
  }

  const expectedDomain = normalizeExpectedDomain(
    env.STAGECRAFT_EXPECTED_DOMAIN !== undefined
      ? env.STAGECRAFT_EXPECTED_DOMAIN
      : parsed.expected_domain
  );

  const allowLoopback = parseBooleanSetting(parsed.allow_loopback, true);

  const rawOrigins = Array.isArray(parsed.allowed_origins) ? parsed.allowed_origins : [];
  const allowedOrigins = rawOrigins
    .map((item) => normalizeOrigin(item))
    .filter((item) => item.length > 0);

  const rawPublicUrl =
    env.STAGECRAFT_PUBLIC_URL?.trim() ||
    String(parsed.public_url ?? '').trim() ||
    env.APP_URL?.trim() ||
    '';

  let publicUrl = '';
  if (rawPublicUrl) {
    try {
      const u = new URL(rawPublicUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        publicUrl = u.toString().replace(/\/+$/, '');
      }
    } catch {
      throw new Error(`Invalid public_url "${rawPublicUrl}" in server configuration.`);
    }
  }

  const trustProxy = parseBooleanSetting(
    env.STAGECRAFT_TRUST_PROXY !== undefined ? env.STAGECRAFT_TRUST_PROXY : parsed.trust_proxy,
    true
  );

  const rawBodyMb = Number(parsed.max_request_body_mb ?? 5);
  const maxBodyMb = Number.isFinite(rawBodyMb)
    ? Math.max(1, Math.min(50, Math.round(rawBodyMb)))
    : 5;

  return {
    configPath,
    config: {
      host: rawHost,
      port: portNum,
      expected_domain: expectedDomain,
      allow_loopback: allowLoopback,
      allowed_origins: allowedOrigins,
      public_url: publicUrl,
      trust_proxy: trustProxy,
      max_request_body_mb: maxBodyMb,
    },
  };
}

export function createDomainAndCorsMiddleware(
  config: ServerConfig
): express.RequestHandler {
  return (req, res, next) => {
    if (config.expected_domain) {
      const candidateHost = config.trust_proxy
        ? firstHeaderValue(req.headers['x-forwarded-host']) ||
          firstHeaderValue(req.headers.host)
        : firstHeaderValue(req.headers.host);
      const check = isHostAllowed(candidateHost, config);
      if (!check.allowed) {
        res.status(403).json({ error: check.reason || 'Host header rejected.' });
        return;
      }
    }

    const originHeader = firstHeaderValue(req.headers.origin);
    if (originHeader && isOriginAllowed(originHeader, config)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
