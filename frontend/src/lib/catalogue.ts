import { unstable_cache } from 'next/cache';
import type { Category, Product } from '@/types';
import { readJson, readStore, remember } from '@/lib/store-cache';

async function loadProducts(): Promise<Product[]> {
  const body = await readJson<{ data?: Product[] }>('/api/products');
  return (body?.data ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function loadCategories(): Promise<Category[]> {
  const body = await readJson<{ data?: Category[] }>('/api/categories');
  return body?.data ?? [];
}

async function loadProduct(slug: string): Promise<Product | null> {
  const body = await readJson<{ data?: Product }>(`/api/products/${slug}`);
  return body?.data ?? null;
}

const productsCached = remember('jummip-products', loadProducts);
const categoriesCached = remember('jummip-categories', loadCategories);
const productBySlug = unstable_cache(loadProduct, ['jummip-product'], { revalidate: 30 });

export function fetchProducts(): Promise<Product[]> {
  return readStore(productsCached, []);
}

export function fetchCategories(): Promise<Category[]> {
  return readStore(categoriesCached, []);
}

export function fetchProduct(slug: string): Promise<Product | null> {
  const load = process.env.NODE_ENV === 'development' ? () => loadProduct(slug) : () => productBySlug(slug);
  return readStore(load, null);
}

export function productsForCategory(products: Product[], slug: string): Product[] {
  return products.filter((product) => product.categorySlug === slug && product.isActive);
}

export function homeProducts(products: Product[], slug: string): Product[] {
  const marked = products.filter(
    (product) => product.categorySlug === slug && product.isActive && product.showOnHome
  );
  const source = marked.length > 0 ? marked : productsForCategory(products, slug);
  return source.slice(0, 4);
}
