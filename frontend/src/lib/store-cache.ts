import { unstable_cache, unstable_noStore as noStore } from 'next/cache';
import { apiBase } from '@/lib/api';

const freshFor = 30;

/**
 * Read a public store endpoint. A cold API is given two more chances before
 * this throws, so the page does not give up on the first failed connection.
 * A 404 is a real empty result. Server errors are not cached.
 */
export async function readJson<T>(path: string): Promise<T | null> {
  if (process.env.VERCEL && !process.env.BACKEND_URL && !process.env.NEXT_PUBLIC_API_URL) {
    throw new Error('backend-unavailable');
  }

  let lastStatus = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${apiBase()}${path}`, { cache: 'no-store' });
      if (response.status === 404) return null;
      if (response.ok) return (await response.json()) as T;
      lastStatus = response.status;
      if (response.status < 500) break;
    } catch {
      lastStatus = 0;
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }

  throw new Error(lastStatus ? `store-${lastStatus}` : 'store-unavailable');
}

export function remember<T>(key: string, load: () => Promise<T>): () => Promise<T> {
  const cached = unstable_cache(load, [key], { revalidate: freshFor });
  return () => (process.env.NODE_ENV === 'development' ? load() : cached());
}

export async function readStore<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch {
    if (process.env.NODE_ENV !== 'development') noStore();
    return fallback;
  }
}
