import { Router } from 'express';
import { requireDb } from '../middleware/error';
import { SpecialOffer, toPublicSpecialOffer } from '../models/SpecialOffer';

export const specialOfferRouter = Router();

specialOfferRouter.get('/', requireDb, async (_req, res, next) => {
  try {
    const offer = await SpecialOffer.findOne().sort({ updatedAt: -1 });
    res.json({ data: toPublicSpecialOffer(offer) });
  } catch (err) {
    next(err);
  }
});
