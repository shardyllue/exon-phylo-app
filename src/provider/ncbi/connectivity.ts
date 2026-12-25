import axios from 'axios';
import type { AxiosInstance } from 'axios';
import { z } from 'zod';
import type {
  NcbiConnectivityOptions,
  NcbiConnectivityResult,
} from '../../types/index.js';
import {
  defaultNcbiRateLimiter,
} from './rate-limiter.js';

export const NCBI_EINFO_ENDPOINT =
  'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi';

const eInfoSchema = z.object({
  einforesult: z.object({ dbs: z.array(z.string()).optional() }),
});

/** Checks connectivity to NCBI E-utilities using the EInfo endpoint. */
export async function checkNcbiConnectivity(
  options: NcbiConnectivityOptions = {},
): Promise<NcbiConnectivityResult> {
  const endpoint = options.endpoint ?? NCBI_EINFO_ENDPOINT;
  const database = options.database ?? 'nuccore';
  const client: AxiosInstance = options.client ?? axios;

  try {
    const limiter = options.limiter ?? defaultNcbiRateLimiter;
    await limiter.acquire();
    const response = await client.get<unknown>(endpoint, {
      params: { db: database, retmode: 'json' },
      timeout: options.timeoutMs ?? 10_000,
    });
    const parsed = eInfoSchema.safeParse(response.data);
    if (!parsed.success) {
      return {
        status: 'unavailable',
        endpoint,
        database,
        checkedAt: new Date().toISOString(),
        error: 'NCBI EInfo returned an invalid response payload.',
      };
    }

    const databases = parsed.data.einforesult.dbs;
    return {
      status: 'connected',
      endpoint,
      database,
      checkedAt: new Date().toISOString(),
      ...(databases ? { databases } : {}),
    };
  } catch (error: unknown) {
    const message =
      axios.isAxiosError(error) && error.response
        ? `NCBI returned HTTP ${error.response.status}.`
        : axios.isAxiosError(error) &&
            (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
          ? `NCBI request timed out after ${options.timeoutMs ?? 10_000} ms.`
          : 'NCBI request failed due to a network error.';

    return {
      status: 'unavailable',
      endpoint,
      database,
      checkedAt: new Date().toISOString(),
      error: message,
    };
  }
}

export type { NcbiConnectivityOptions, NcbiConnectivityResult };
