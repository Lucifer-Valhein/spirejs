import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface ConfigOptions {
  envFile?: string;
  overrides?: Record<string, string>;
}

function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/**
 * Zero-dependency typed configuration service replacing @nestjs/config + dotenv.
 * Precedence: overrides > process.env > .env file.
 */
export class ConfigService {
  private readonly values: Record<string, string>;

  constructor(options: ConfigOptions = {}) {
    const envPath = resolve(process.cwd(), options.envFile ?? '.env');
    const fromFile = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
    const fromProcess: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) fromProcess[k] = v;
    }
    this.values = { ...fromFile, ...fromProcess, ...(options.overrides ?? {}) };
  }

  get(key: string): string | undefined;
  get(key: string, defaultValue: string): string;
  get(key: string, defaultValue?: string): string | undefined {
    const v = this.values[key];
    return v !== undefined && v !== '' ? v : defaultValue;
  }

  getOrThrow(key: string): string {
    const v = this.values[key];
    if (v === undefined || v === '') {
      throw new Error(`[SpireJS Config] Missing required environment variable "${key}"`);
    }
    return v;
  }

  getNumber(key: string, defaultValue?: number): number {
    const raw = this.values[key];
    if (raw === undefined || raw === '') {
      if (defaultValue !== undefined) return defaultValue;
      throw new Error(`[SpireJS Config] Missing required numeric variable "${key}"`);
    }
    const num = Number(raw);
    if (Number.isNaN(num)) {
      throw new Error(`[SpireJS Config] Variable "${key}" is not a valid number (got "${raw}")`);
    }
    return num;
  }

  getBoolean(key: string, defaultValue = false): boolean {
    const raw = this.values[key];
    if (raw === undefined || raw === '') return defaultValue;
    return raw === 'true' || raw === '1' || raw === 'yes';
  }
}
