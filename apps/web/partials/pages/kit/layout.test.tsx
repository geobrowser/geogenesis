import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { Table } from './data';
import { Columns, Hero, Page, Section, Tabs } from './layout';
import { StatRow } from './numbers';

afterEach(cleanup);

describe('Page header', () => {
  it('draws a visible title and subtitle', () => {
    const { container } = render(<Page title="Water" subtitle="Short" />);
    expect(container.querySelector('.g-page-header h1')?.textContent).toBe('Water');
    expect(container.querySelector('.g-page-header p')?.textContent).toBe('Short');
  });

  it('draws no empty h1 for a subtitle alone, and no header with neither', () => {
    expect(render(<Page subtitle="Short" />).container.querySelector('h1')).toBeNull();
    cleanup();
    expect(render(<Page />).container.querySelector('.g-page-header')).toBeNull();
  });
});

describe('modifier classes', () => {
  it('reach the DOM as separate class names', () => {
    const { container } = render(
      <>
        <Section title="S" accent="highlight" rule>
          x
        </Section>
        <Columns align="center">
          <p>a</p>
        </Columns>
        <Hero title="H" />
        <StatRow rule={false} />
        <Tabs>
          <div data-label="One">1</div>
        </Tabs>
        <Table
          variant="compact"
          rows={[
            {
              id: 'r',
              name: 'R',
              spaceIds: [],
              types: [],
              values: {},
              valuesById: {},
              relations: {},
              relationsById: {},
              fieldNames: {},
            },
          ]}
        />
      </>
    );
    for (const sel of [
      '.g-section.accent.ruled',
      '.g-columns.center',
      '.g-hero.solo',
      '.g-statrow.norule',
      '.g-tab.active',
      '.g-table.compact',
    ])
      expect(container.querySelector(sel), sel).not.toBeNull();
  });
});
