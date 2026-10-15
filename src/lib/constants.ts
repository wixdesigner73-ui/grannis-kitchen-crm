// Sentinel productId value meaning "this row is a brand-new product the
// agent is adding on the fly, not one from the existing catalog dropdown."
// Lives outside any "use server" file — those can only export async functions.
export const NEW_PRODUCT_SENTINEL = "__NEW__";
