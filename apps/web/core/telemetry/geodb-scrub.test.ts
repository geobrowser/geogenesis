import { describe, expect, it } from 'vitest';

import { scrubGeoDbBreadcrumb, scrubGeoDbEvent } from './geodb-scrub';

describe('GeoDB Sentry scrubbing', () => {
  it('drops the query from an event raised while serving a GeoDB route', () => {
    const event = scrubGeoDbEvent({
      request: { url: 'https://www.geobrowser.io/api/geodb/search?q=my+hotel&limit=8', query_string: 'q=my+hotel' },
    });
    expect(event.request).toEqual({ url: 'https://www.geobrowser.io/api/geodb/search' });
  });

  it('drops the query from fetch breadcrumbs to the proxy and to the GeoDB API', () => {
    expect(scrubGeoDbBreadcrumb({ data: { url: '/api/geodb/search?q=paris', method: 'GET' } })).toEqual({
      data: { url: '/api/geodb/search', method: 'GET' },
    });
    expect(
      scrubGeoDbBreadcrumb({
        data: { url: 'https://tables.geobrowser.io/api/search?q=paris', 'http.query': '?q=paris' },
      })
    ).toEqual({ data: { url: 'https://tables.geobrowser.io/api/search' } });
    const event = scrubGeoDbEvent({ breadcrumbs: [{ data: { url: '/api/geodb/search?q=paris' } }] });
    expect(event.breadcrumbs).toEqual([{ data: { url: '/api/geodb/search' } }]);
  });

  it('leaves other routes and hosts alone', () => {
    const page = { request: { url: 'https://www.geobrowser.io/space/abc?tab=map', query_string: 'tab=map' } };
    expect(scrubGeoDbEvent(structuredClone(page))).toEqual(page);
    const crumb = { data: { url: 'https://api.example.com/search?q=x' } };
    expect(scrubGeoDbBreadcrumb(crumb)).toBe(crumb);
  });
});
