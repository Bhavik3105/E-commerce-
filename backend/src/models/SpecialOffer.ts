import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const specialOfferSchema = new Schema(
  {
    label: { type: String, required: true, trim: true },
    heading: { type: String, required: true, trim: true },
    offerPercent: { type: Number, required: true, min: 1, max: 90 },
    description: { type: String, required: true, trim: true },
    productIds: { type: [String], default: [] },
  },
  { timestamps: true }
);

export type SpecialOfferDoc = InferSchemaType<typeof specialOfferSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const SpecialOffer = mongoose.model('SpecialOffer', specialOfferSchema);

export const defaultSpecialOffer = {
  label: 'Limited Time Deals',
  heading: 'Up to 25% Off on Selected Styles',
  offerPercent: 25,
  description:
    'Upgrade your seasonal wardrobe with premium fabrics at unbeatable prices. Shop the sale before stocks run out.',
  productIds: [] as string[],
};

export function toPublicSpecialOffer(doc: SpecialOfferDoc | null) {
  if (!doc) return defaultSpecialOffer;
  return {
    label: doc.label,
    heading: doc.heading,
    offerPercent: doc.offerPercent,
    description: doc.description,
    productIds: doc.productIds ?? [],
  };
}
