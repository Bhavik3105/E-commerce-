'use client';

import { useEffect, useState } from 'react';
import type { Product } from '@/types';
import { apiBase } from '@/lib/api';
import { defaultSpecialOffer, type SpecialOffer } from '@/lib/special-offer';
import { formatPrice } from '@/lib/utils';

export function SpecialOfferDesk({ token, products }: { token: string; products: Product[] }) {
  const [draft, setDraft] = useState<SpecialOffer>(defaultSpecialOffer);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`${apiBase()}/api/admin/special-offer`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { data?: SpecialOffer; message?: string };
        if (!response.ok) throw new Error(body.message || 'Could not load the special offer');
        return body.data ?? defaultSpecialOffer;
      })
      .then((data) => {
        if (!active) return;
        setDraft(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setMessage(err instanceof Error ? err.message : 'Could not load the special offer');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  function toggleProduct(id: string) {
    setDraft((current) => {
      if (current.productIds.includes(id)) {
        return { ...current, productIds: current.productIds.filter((item) => item !== id) };
      }
      if (current.productIds.length >= 2) return current;
      return { ...current, productIds: [...current.productIds, id] };
    });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    const response = await fetch(`${apiBase()}/api/admin/special-offer`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        label: draft.label,
        heading: draft.heading,
        offerPercent: Number(draft.offerPercent),
        description: draft.description,
        productIds: draft.productIds,
      }),
    });
    const body = (await response.json().catch(() => ({}))) as { data?: SpecialOffer; message?: string };
    setSaving(false);
    if (!response.ok || !body.data) {
      setMessage(body.message || 'Could not save the special offer');
      return;
    }
    setDraft(body.data);
    setMessage('Saved. The homepage banner uses this text, offer, and the products on the right.');
  }

  if (loading) return <p className="mt-6 text-sm text-neutral-500">Loading special offer…</p>;

  const choices = products.filter((product) => product.isActive);

  return (
    <form onSubmit={(event) => void save(event)} className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-5">
        {message && <p className="text-sm text-neutral-700">{message}</p>}
        <label className="block text-sm font-medium text-neutral-700">
          Small label
          <input
            required
            minLength={2}
            maxLength={40}
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal"
          />
        </label>
        <label className="block text-sm font-medium text-neutral-700">
          Heading
          <input
            required
            minLength={4}
            maxLength={80}
            value={draft.heading}
            onChange={(event) => setDraft({ ...draft, heading: event.target.value })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal"
          />
        </label>
        <label className="block text-sm font-medium text-neutral-700">
          Offer %
          <input
            required
            type="number"
            min={1}
            max={90}
            value={draft.offerPercent}
            onChange={(event) => setDraft({ ...draft, offerPercent: Number(event.target.value) })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal"
          />
        </label>
        <p className="text-sm text-neutral-500">The offer % replaces the percentage written in the heading.</p>
        <label className="block text-sm font-medium text-neutral-700">
          Description
          <textarea
            required
            minLength={10}
            maxLength={240}
            rows={3}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal"
          />
        </label>
        <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white">
          {saving ? 'Saving…' : 'Save special offer'}
        </button>
      </div>

      <div className="rounded-2xl border border-neutral-200 bg-white p-5">
        <h2 className="text-lg font-semibold text-neutral-900">Products on the right</h2>
        <p className="mt-1 text-sm text-neutral-500">Choose up to 2 products to show on the banner. {draft.productIds.length} of 2 selected.</p>
        <ul className="mt-4 max-h-[32rem] space-y-2 overflow-y-auto">
          {choices.map((product) => {
            const checked = draft.productIds.includes(product.id);
            const blocked = !checked && draft.productIds.length >= 2;
            return (
              <li key={product.id}>
                <label className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 ${checked ? 'border-primary-300 bg-primary-50' : 'border-neutral-200'} ${blocked ? 'opacity-50' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={blocked}
                    onChange={() => toggleProduct(product.id)}
                    className="mt-1"
                  />
                  <span>
                    <span className="block text-sm font-medium text-neutral-900">{product.name}</span>
                    <span className="block text-xs text-neutral-500">
                      {product.salePrice ? `Sale ${formatPrice(product.salePrice)}` : formatPrice(product.price)}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </form>
  );
}
