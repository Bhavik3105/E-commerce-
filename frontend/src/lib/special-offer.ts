import { readJson, readStore, remember } from '@/lib/store-cache';

export interface SpecialOffer {
  label: string;
  heading: string;
  offerPercent: number;
  description: string;
  productIds: string[];
}

export const defaultSpecialOffer: SpecialOffer = {
  label: 'Limited Time Deals',
  heading: 'Up to 25% Off on Selected Styles',
  offerPercent: 25,
  description:
    'Upgrade your seasonal wardrobe with premium fabrics at unbeatable prices. Shop the sale before stocks run out.',
  productIds: [],
};

async function loadSpecialOffer(): Promise<SpecialOffer> {
  const body = await readJson<{ data?: SpecialOffer }>('/api/special-offer');
  return body?.data ?? defaultSpecialOffer;
}

const specialOfferCached = remember('jummip-special-offer', loadSpecialOffer);

export function fetchSpecialOffer(): Promise<SpecialOffer> {
  return readStore(specialOfferCached, defaultSpecialOffer);
}

/** Put the saved offer percent into the heading the admin wrote. */
export function offerHeading(offer: SpecialOffer): string {
  if (/\d+\s*%/.test(offer.heading)) {
    return offer.heading.replace(/\d+\s*%/, `${offer.offerPercent}%`);
  }
  return `Up to ${offer.offerPercent}% ${offer.heading}`;
}
