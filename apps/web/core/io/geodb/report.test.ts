import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GEODB_REPORT_MAX_KEYS,
  GEODB_REPORT_WINDOW_MS,
  geoDbRouteTemplate,
  geoDbStatusOutcome,
  reportGeoDbFailure,
  resetGeoDbReportsForTests,
} from './report';

const reportEvent = vi.hoisted(() => vi.fn());
vi.mock('~/core/telemetry/logger', () => ({ reportEvent }));

const FAILURE = { host: 'tables.geobrowser.io', route: 'api/spaces/:id/rows', outcome: 'timeout' } as const;

beforeEach(() => {
  reportEvent.mockReset();
  resetGeoDbReportsForTests();
});

describe('reportGeoDbFailure', () => {
  it('tags host, route and outcome as a warning', () => {
    reportGeoDbFailure({ ...FAILURE, outcome: '5xx', status: 503 }, 0);
    expect(reportEvent).toHaveBeenCalledWith({
      name: 'GeoDB 5xx: tables.geobrowser.io api/spaces/:id/rows',
      level: 'warning',
      tags: {
        'geodb.host': 'tables.geobrowser.io',
        'geodb.route': 'api/spaces/:id/rows',
        'geodb.outcome': '5xx',
        'geodb.status': 503,
      },
      extra: { suppressedInPreviousWindow: 0, windowMs: GEODB_REPORT_WINDOW_MS },
    });
  });

  it('sends one event per host, route and outcome per window, counting the rest into the next', () => {
    reportGeoDbFailure(FAILURE, 0);
    reportGeoDbFailure(FAILURE, 1_000);
    reportGeoDbFailure(FAILURE, 2_000);
    reportGeoDbFailure({ ...FAILURE, outcome: 'network' }, 2_000);
    expect(reportEvent).toHaveBeenCalledTimes(2);

    reportGeoDbFailure(FAILURE, GEODB_REPORT_WINDOW_MS + 1);
    expect(reportEvent).toHaveBeenCalledTimes(3);
    expect(reportEvent.mock.calls[2]![0].extra).toMatchObject({ suppressedInPreviousWindow: 2 });
  });

  it('keeps at most GEODB_REPORT_MAX_KEYS windows, dropping the oldest', () => {
    for (let i = 0; i <= GEODB_REPORT_MAX_KEYS; i++) reportGeoDbFailure({ ...FAILURE, route: `r${i}` }, 0);
    expect(reportEvent).toHaveBeenCalledTimes(GEODB_REPORT_MAX_KEYS + 1);
    reportGeoDbFailure({ ...FAILURE, route: 'r0' }, 1);
    expect(reportEvent).toHaveBeenCalledTimes(GEODB_REPORT_MAX_KEYS + 2);
    reportGeoDbFailure({ ...FAILURE, route: `r${GEODB_REPORT_MAX_KEYS}` }, 1);
    expect(reportEvent).toHaveBeenCalledTimes(GEODB_REPORT_MAX_KEYS + 2);
  });

  it('collapses ids in routes and skips statuses not worth reporting', () => {
    expect(geoDbRouteTemplate('/api/spaces/50c40aa5b7284f6ebcc3c643deaa30f2/rows')).toBe('api/spaces/:id/rows');
    expect(geoDbRouteTemplate('/api/entities/50c40aa5-b728-4f6e-bcc3-c643deaa30f2')).toBe('api/entities/:id');
    expect(geoDbStatusOutcome(422)).toBe('4xx');
    expect(geoDbStatusOutcome(502)).toBe('5xx');
    expect(geoDbStatusOutcome(404)).toBeNull();
    expect(geoDbStatusOutcome(200)).toBeNull();
  });
});
