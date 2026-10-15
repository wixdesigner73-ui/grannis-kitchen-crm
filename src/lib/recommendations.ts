// Rule-based product recommendations (spec §11). AI recommendations are
// explicitly a later phase — these rules encode the exact examples in the
// spec plus a generic category cross-sell fallback.

export type PurchaseHistory = Map<string, number>; // product name -> times purchased

export type Recommendation = { product: string; reason: string };

type Rule = {
  matches: (purchases: PurchaseHistory) => boolean;
  product: string;
  reason: string;
};

const RULES: Rule[] = [
  {
    matches: (p) => (p.get("Weight Loss Oats") ?? 0) >= 2 && !p.has("Weight Loss Bundle"),
    product: "Weight Loss Bundle",
    reason: "Purchased Weight Loss Oats multiple times but has not purchased the Weight Loss Bundle.",
  },
  {
    matches: (p) => p.has("Chia Seeds") && p.has("Flax Seeds") && !p.has("Healthy Diet Bundle"),
    product: "Healthy Diet Bundle",
    reason: "Purchased Chia Seeds and Flax Seeds — a natural fit for the Healthy Diet Bundle.",
  },
  {
    matches: (p) => (p.has("Almonds") || p.has("Walnuts")) && !p.has("Protein Bundle"),
    product: "Protein Bundle",
    reason: "Buys nuts regularly; the Protein Bundle extends that with complementary protein sources.",
  },
  {
    matches: (p) => p.has("Granola") && !p.has("Organic Honey"),
    product: "Organic Honey",
    reason: "Granola pairs with Organic Honey — a common cross-sell for breakfast customers.",
  },
];

const SEEDS = new Set(["Chia Seeds", "Flax Seeds", "Pumpkin Seeds", "Sunflower Seeds"]);

export function computeRecommendation(purchases: PurchaseHistory): Recommendation | null {
  for (const rule of RULES) {
    if (rule.matches(purchases)) {
      return { product: rule.product, reason: rule.reason };
    }
  }

  // Generic fallback: bought individual seeds but no bundle yet.
  const boughtSeeds = [...purchases.keys()].some((name) => SEEDS.has(name));
  if (boughtSeeds && !purchases.has("Weight Loss Bundle") && !purchases.has("Healthy Diet Bundle")) {
    return {
      product: "Healthy Diet Bundle",
      reason: "Has purchased individual seed products but no bundle yet.",
    };
  }

  return null;
}
