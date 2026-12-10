import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '../../..');

export function portraitUrl(): string {
  const f = resolve(ROOT, 'assets.json');
  if (!existsSync(f)) return '/photos/ui-card.png';
  const list = JSON.parse(readFileSync(f, 'utf8')) as { kind: string; slug: string; title: string; file: string }[];
  const p = list.find((a) => a.kind === 'photo' && /portrait/i.test(a.slug + a.title)) ?? list.find((a) => a.kind === 'photo');
  return p ? '/' + p.file.replace(/^.*?public\//, '').replace(/^\/+/, '') : '/photos/ui-card.png';
}

export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

export async function waitGlobal<T = unknown>(page: Page, name: string, timeout = 110_000): Promise<T> {
  const h = await page.waitForFunction((n) => (window as unknown as Record<string, unknown>)[n], name, { timeout });
  return (await h.jsonValue()) as T;
}
