// Number-key shortcuts for the outcome buttons (1 to 9, then 0 for the tenth). Pure.
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

export const shortcutFor = (index: number): string | null => KEYS[index] ?? null;
export const indexForKey = (key: string, count: number): number | null => {
  const i = KEYS.indexOf(key);
  return i >= 0 && i < count ? i : null;
};
