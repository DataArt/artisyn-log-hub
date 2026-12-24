// Example answers of the model price routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { PublicModelPricingEntry } from './model-pricing.controller';

export const MODEL_PRICING_EXAMPLE: Record<string, PublicModelPricingEntry> = {
  'example-model-large': {
    priceIn: 4,
    priceOut: 20,
    priceCacheR: 0.4,
    priceCacheW5m: 5,
    priceCacheW1h: 8,
    priceWebSearch: 0.01,
    charsPerToken: 3.6,
    contextLength: 1000000,
    tiers: [
      {
        aboveTokens: 200000,
        priceIn: 8,
        priceOut: 30,
        priceCacheR: 0.8,
        priceCacheW5m: 10,
        priceCacheW1h: 16,
      },
    ],
  },
  'example-model-small': {
    priceIn: 1,
    priceOut: 5,
    priceCacheR: 0.1,
    priceCacheW5m: 1.25,
    priceCacheW1h: 2,
    priceWebSearch: 0.01,
    charsPerToken: null,
    contextLength: 200000,
  },
};
