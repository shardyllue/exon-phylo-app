import axios, { type AxiosInstance } from 'axios';

export const NCBI_EINFO_ENDPOINT =
  'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi';

export interface NcbiConnectivityOptions {
  endpoint?: string;
  database?: string;
  timeoutMs?: number;
  client?: AxiosInstance;
}

export interface NcbiConnectivityResult {
  status: 'connected' | 'unavailable';
  endpoint: string;
  database: string;
  checkedAt: string;
  databases?: string[];
  error?: string;
}

interface EInfoResponse {
  einforesult?: {
    dbs?: string[];
  };
}

/** Checks connectivity to NCBI E-utilities using the EInfo endpoint. */
export async function checkNcbiConnectivity(
  options: NcbiConnectivityOptions = {},
): Promise<NcbiConnectivityResult> {
  const endpoint = options.endpoint ?? NCBI_EINFO_ENDPOINT;
  const database = options.database ?? 'nuccore';
  const client = options.client ?? axios;

  try {
    const response = await client.get<EInfoResponse>(endpoint, {
      params: { db: database, retmode: 'json' },
      timeout: options.timeoutMs ?? 10_000,
    });
    const databases = response.data.einforesult?.dbs;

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
        ? `NCBI returned HTTP ${error.response.status}: ${error.message}`
        : error instanceof Error
          ? error.message
          : 'Unknown request error';

    return {
      status: 'unavailable',
      endpoint,
      database,
      checkedAt: new Date().toISOString(),
      error: message,
    };
  }
}
