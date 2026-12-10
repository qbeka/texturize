// Library assets shipped in /public. Keys look like "paper/paper-kraft".
export interface AssetEntry { slug: string; category: string; kind: 'texture' | 'photo'; file: string; thumb: string; height?: string; title: string; author: string; licence: string; source_url: string }
const found = import.meta.glob('../../../assets.json', { eager: true, import: 'default' }) as Record<string, AssetEntry[]>;
export const ASSETS: AssetEntry[] = Object.values(found)[0] ?? [];
const byKey = new Map(ASSETS.filter((a) => a.kind === 'texture').map((a) => [`${a.category}/${a.slug}`, a]));
const url = (f: string) => (f.startsWith('/') ? f : `/${f.replace(/^.*?public\//, '')}`);

export function resolveTexture(key: string) {
  const a = byKey.get(key);
  if (!a) return null;
  // lace scans ship with a derived mask (scripts/make-lace-masks.py): threads white, ground black
  if (a.category === 'lace') return { url: url(a.file).replace(/\.webp$/, '.mask.webp') };
  return { url: url(a.file), heightUrl: a.height ? url(a.height) : undefined };
}
export const textureAssets = (category?: string) => ASSETS.filter((a) => a.kind === 'texture' && (!category || a.category === category));
export const photoAssets = () => ASSETS.filter((a) => a.kind === 'photo');
export const assetUrl = url;
