/**
 * `<texture-surface preset="riso-pink-and-blue" mode="backdrop" animate>`
 *
 * preset: a library name or slug, `#id` of a `<script type="application/json">` holding preset JSON,
 * or a URL ending in .json.
 */
import { texturize, type LiveHandle } from './live.js';
import { parsePreset } from './schema.js';
import type { Preset } from './types.js';

async function loadPreset(ref: string): Promise<Preset | string> {
  if (ref.startsWith('#')) {
    const s = document.getElementById(ref.slice(1));
    if (!s) throw new Error(`texture-surface: no element ${ref}`);
    return parsePreset(s.textContent ?? '');
  }
  if (/\.json(\?|#|$)/.test(ref)) return parsePreset(await (await fetch(ref)).text());
  return ref;
}

export class TextureSurface extends HTMLElement {
  static observedAttributes = ['preset', 'mode', 'animate'];
  private handle: LiveHandle | null = null;
  private gen = 0;
  connectedCallback() { void this.mount(); }
  disconnectedCallback() { this.gen++; this.handle?.destroy(); this.handle = null; }
  attributeChangedCallback() { if (this.isConnected) void this.mount(); }
  private async mount() {
    const my = ++this.gen;
    this.handle?.destroy();
    this.handle = null;
    if (getComputedStyle(this).display === 'inline') this.style.display = 'block';
    const preset = await loadPreset(this.getAttribute('preset') ?? 'riso-pink-and-blue');
    if (my !== this.gen) return;
    this.handle = texturize(this, preset, {
      mode: (this.getAttribute('mode') as 'backdrop' | 'overlay') ?? 'backdrop',
      animate: this.hasAttribute('animate'),
      assetBase: this.getAttribute('asset-base') ?? undefined,
    });
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('texture-surface')) {
  customElements.define('texture-surface', TextureSurface);
}
