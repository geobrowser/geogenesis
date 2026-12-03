import type { Metadata } from 'next';

import { notFound } from 'next/navigation';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { DevExplainerFixture } from './preview';

export const metadata: Metadata = {
  title: 'Explainer fixture',
  robots: { index: false, follow: false },
};

/** Dev-only: renders one of the eval-r2 Markdoc pages (`core/pages/fixtures/t1..t8.mdoc`), signed out. */
export default async function DevExplainerFixturePage(props: { params: Promise<{ fixture: string }> }) {
  if (process.env.NODE_ENV !== 'development' && process.env.NEXT_PUBLIC_ENABLE_DEV_PREVIEWS !== '1') {
    notFound();
  }
  const { fixture } = await props.params;
  if (!/^t[1-8]$/.test(fixture)) notFound();

  const source = await readFile(path.join(process.cwd(), 'core/pages/fixtures', `${fixture}.mdoc`), 'utf8');
  return <DevExplainerFixture source={source} />;
}
