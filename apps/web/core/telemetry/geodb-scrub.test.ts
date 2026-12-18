import { describe, expect, it } from 'vitest';

import { scrubGeoDbBreadcrumb, scrubGeoDbData, scrubGeoDbEvent } from './geodb-scrub';

describe('GeoDB Sentry scrubbing', () => {
  it('drops the query from an event raised while serving a GeoDB route', () => {
    const event = scrubGeoDbEvent({
      request: { url: 'https://www.geobrowser.io/api/geodb/search?q=my+hotel&limit=8', query_string: 'q=my+hotel' },
    });
    expect(event.request).toEqual({ url: 'https://www.geobrowser.io/api/geodb/search' });
  });

  it('scrubs the Node outgoing-fetch shape: URL already without "?", query beside it', () => {
    // @sentry/node-core outgoingFetchRequest getBreadcrumbData, and core add-outgoing-request-breadcrumb.
    const node = {
      data: {
        url: 'https://tables.geobrowser.io/api/search',
        'http.method': 'GET',
        'http.query': '?q=my+hotel',
        'http.fragment': '#x',
      },
    };
    expect(scrubGeoDbBreadcrumb(node)).toEqual({
      data: { url: 'https://tables.geobrowser.io/api/search', 'http.method': 'GET' },
    });
  });

  it('scrubs the browser fetch shape: raw URL with its query, plus http.url and http.query', () => {
    // @sentry/core fetch getFetchSpanAttributes, and the browser fetch breadcrumb.
    expect(
      scrubGeoDbData({
        url: '/api/geodb/search?q=my+hotel',
        type: 'fetch',
        'http.method': 'GET',
        'http.query': '?q=my+hotel',
      })
    ).toEqual({ url: '/api/geodb/search', type: 'fetch', 'http.method': 'GET' });
    expect(
      scrubGeoDbData({
        url: 'https://www.geobrowser.io/api/geodb/search?q=x',
        'http.url': 'https://www.geobrowser.io/api/geodb/search?q=x',
        'server.address': 'www.geobrowser.io',
        'http.query': '?q=x',
      })
    ).toEqual({
      url: 'https://www.geobrowser.io/api/geodb/search',
      'http.url': 'https://www.geobrowser.io/api/geodb/search',
      'server.address': 'www.geobrowser.io',
    });
    expect(
      scrubGeoDbBreadcrumb({ data: { method: 'GET', url: '/api/geodb/search?q=paris', status_code: 200 } })
    ).toEqual({
      data: { method: 'GET', url: '/api/geodb/search', status_code: 200 },
    });
  });

  it('scrubs transactions: request, root span and child spans, whatever their shape', () => {
    const other = {
      data: { 'url.full': 'https://api.example.com/x?q=1', 'url.query': 'q=1' },
      description: 'GET /x?q=1',
    };
    const event = scrubGeoDbEvent({
      request: { url: 'https://www.geobrowser.io/api/geodb/search?q=hotel', query_string: 'q=hotel' },
      contexts: {
        trace: {
          data: {
            'url.path': '/api/geodb/search',
            'url.query': '?q=hotel',
            'http.target': '/api/geodb/search?q=hotel',
          },
        },
      },
      spans: [
        {
          description: 'GET https://tables.geobrowser.io/api/search',
          data: { 'url.full': 'https://tables.geobrowser.io/api/search', 'http.query': '?q=hotel' },
        },
        { data: { 'server.address': 'tables.geobrowser.io', 'http.target': '/api/search?q=hotel' } },
        other,
      ],
    });
    expect(event.request).toEqual({ url: 'https://www.geobrowser.io/api/geodb/search' });
    expect(event.contexts!.trace).toEqual({
      data: { 'url.path': '/api/geodb/search', 'http.target': '/api/geodb/search' },
    });
    expect(event.spans).toEqual([
      {
        description: 'GET https://tables.geobrowser.io/api/search',
        data: { 'url.full': 'https://tables.geobrowser.io/api/search' },
      },
      { data: { 'server.address': 'tables.geobrowser.io', 'http.target': '/api/search' } },
      other,
    ]);
  });

  it('leaves other routes and hosts alone', () => {
    const page = { request: { url: 'https://www.geobrowser.io/space/abc?tab=map', query_string: 'tab=map' } };
    expect(scrubGeoDbEvent(structuredClone(page))).toEqual(page);
    const crumb = { data: { url: 'https://api.example.com/search', 'http.query': '?q=x' } };
    expect(scrubGeoDbBreadcrumb(crumb)).toEqual(crumb);
  });
});
