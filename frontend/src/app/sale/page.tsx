import { fetchProducts } from '@/lib/catalogue';
import { ProductGrid } from '@/components/product/ProductGrid';
import { Breadcrumb } from '@/components/ui/Breadcrumb';

export const revalidate = 30;

export const metadata = {
  title: 'Sale | Jummip Garments',
  description: 'Discounted Jummip styles. Only products on sale are shown here.',
};

export default async function SalePage() {
  const products = await fetchProducts();
  const saleProducts = products.filter(
    (product) => product.isActive && product.salePrice && product.salePrice < product.price
  );

  return (
    <div className="container space-y-8 py-6">
      <Breadcrumb items={[{ label: 'Sale' }]} />
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-neutral-900">Sale</h1>
        <p className="max-w-2xl text-sm text-neutral-500">
          Only discounted products are shown here. {saleProducts.length}{' '}
          {saleProducts.length === 1 ? 'product' : 'products'} on sale.
        </p>
      </div>
      <ProductGrid products={saleProducts} emptyMessage="No products are on sale right now." />
    </div>
  );
}
