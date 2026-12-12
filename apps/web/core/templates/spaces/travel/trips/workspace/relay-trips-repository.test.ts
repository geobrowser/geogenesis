// @vitest-environment node
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import { buildRuntime } from '~/core/relay/runtime';
import { fakeRelayRuntime, memoryJar } from '~/core/relay/testing/fixtures';

import { TRIP_ITEMS_MAX, type TravelTripItem } from '../trip-model';
import { RelayTripsRepository } from './relay-trips-repository';
import { fakeCodec, fakeReader } from './testing/fake-trips';
import { TRIP_GRAPH } from './trip-graph';

const alice = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const TRIP = '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d';
const OTHER = '1a2b3c4d5e6f4a7b8c9d0e1f2a3b4c5d';

function place(id: string, name: string): TravelTripItem {
  return {
    id,
    spaceId: '175df800eba94814a18942ac6cfa95bb',
    name,
    kind: 'attraction',
    category: 'attraction',
    imageUrl: 'https://example.com/a.jpg',
    country: 'Italy',
    cityName: 'Rome',
    neighborhood: null,
    coordinates: { lat: 41.9, lon: 12.5 },
    priceTier: null,
    michelinStars: null,
    bestTimeToVisit: 'Spring',
    addedAt: '2026-12-08T00:00:00.000Z',
  };
}
const COLOSSEUM = place('b5250bbb4a0e4e64adec68a71b29fb32', 'Colosseum');
const PANTHEON = place('c6361ccc5b1f4f75bed079b82c30ac43', 'Pantheon');

/** A signed-in person and a function giving a fresh repository per "request", as the route does. */
async function setup(options: { now?: () => Date } = {}) {
  const fixture = fakeRelayRuntime();
  const { runtime, relay } = fixture;
  const jar = memoryJar();
  const { message } = await runtime.sessions.start(jar, alice.address, alice.address, 8453);
  await runtime.sessions.verify(jar, alice.address, await alice.signMessage({ message }));
  const reader = fakeReader(relay);
  const signedOut: string[] = [];
  const request = async () => {
    const session = await runtime.sessions.session(jar, alice.address);
    return new RelayTripsRepository({
      client: runtime.client,
      signer: runtime.signer,
      reader,
      codec: fakeCodec,
      session,
      now: options.now,
      rememberWorkspace: workspace => runtime.sessions.rememberWorkspace(jar, session, workspace),
      signedOut: () => {
        signedOut.push('x');
        return runtime.sessions.endSession(jar, session.value.account, 'refused');
      },
    });
  };
  return { ...fixture, jar, reader, request, signedOut };
}

/** Edits that changed the graph (a held add only re-activates what is active, and checks it). */
const graphEdits = (relay: { edits: readonly { edit: { statementChecks?: readonly unknown[] } }[] }) =>
  relay.edits.filter(e => !e.edit.statementChecks?.length);

describe('RelayTripsRepository', () => {
  it('lists without making anything, makes the private "My trips" workspace on the first write, then remembers it', async () => {
    const { request, relay } = await setup();
    expect(await (await request()).list()).toEqual({ ok: true, value: [] });
    expect(relay.workspaceCount()).toBe(0);
    expect(relay.calls.some(c => c.method === 'POST' && c.path.startsWith('/v1/knowledge/'))).toBe(false);

    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    expect(relay.workspaceCount()).toBe(1);
    const provisions = () => relay.calls.filter(c => c.path === '/v1/knowledge/provision').length;
    expect(provisions()).toBe(1);
    await (await request()).create({ id: OTHER, name: 'Paris' });
    expect(provisions()).toBe(1);
    expect(relay.calls.filter(c => c.method === 'POST' && c.path === '/v1/knowledge/spaces')).toHaveLength(1);
  });

  it('a new device finds the existing workspace by listing, without reserving', async () => {
    const { request, relay, runtime, jar } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome' });
    const session = await runtime.sessions.session(jar, alice.address);
    runtime.sessions.rememberWorkspace(jar, session, null);
    const reserves = relay.calls.filter(c => c.method === 'POST' && c.path === '/v1/knowledge/spaces').length;
    const listed = await (await request()).list();
    expect(listed.ok && listed.value.map(t => t.name)).toEqual(['Rome']);
    expect(relay.calls.filter(c => c.method === 'POST' && c.path === '/v1/knowledge/spaces')).toHaveLength(reserves);
  });

  it('caps the number of trips', async () => {
    const { request } = await setup();
    const repo = await request();
    const hex = (n: number) => n.toString(16).padStart(12, '0');
    for (let n = 0; n < 100; n++)
      expect(
        (await repo.create({ id: `${hex(n)}4000800000000000${hex(n).slice(0, 4)}`.slice(0, 32), name: `T${n}` })).ok
      ).toBe(true);
    expect(await repo.create({ id: OTHER, name: 'One too many' })).toMatchObject({
      ok: false,
      error: { code: 'trips_full' },
    });
  });

  it('creates, renames, adds and removes places, and deletes, each as one sealed admitted write', async () => {
    const { request, relay } = await setup();
    const created = await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    expect(created).toMatchObject({ ok: true, value: { id: TRIP, name: 'Rome' } });
    expect((await (await request()).addItem(TRIP, PANTHEON)).ok).toBe(true);
    expect((await (await request()).rename(TRIP, 'Roma')).ok).toBe(true);

    const listed = await (await request()).list();
    expect(listed.ok && listed.value).toEqual([
      expect.objectContaining({
        id: TRIP,
        name: 'Roma',
        items: [expect.objectContaining({ name: 'Colosseum' }), expect.objectContaining({ name: 'Pantheon' })],
      }),
    ]);

    expect((await (await request()).removeItem(TRIP, COLOSSEUM.id)).ok).toBe(true);
    const after = await (await request()).list();
    expect(after.ok && after.value[0]!.items.map(i => i.id)).toEqual([PANTHEON.id]);

    expect((await (await request()).delete(TRIP)).ok).toBe(true);
    const gone = await (await request()).list();
    expect(gone.ok && gone.value).toEqual([]);

    expect(relay.edits.every(e => e.kind === 2)).toBe(true);
    expect(relay.edits.map(e => e.edit.intents.map(i => i.op))).toEqual([
      ['createEntity', 'add', 'set', 'set', 'add', 'set'],
      ['add', 'set'],
      ['set'],
      ['setActive'],
      ['deleteEntity'],
    ]);
    expect(relay.calls.filter(c => c.path === '/v1/knowledge/write')).toHaveLength(5);
  });

  it('a place change writes only that place: its relation and the snapshot on it', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    await (await request()).addItem(TRIP, PANTHEON);
    const [relation, snapshot] = relay.edits[1]!.edit.intents;
    expect(relation).toMatchObject({
      entity: TRIP,
      property: TRIP_GRAPH.collectionItem,
      value: { kind: 'reference', ref: PANTHEON.id },
    });
    expect(snapshot).toMatchObject({
      entity: { statement: relation?.op === 'add' ? relation.statement : null },
      property: TRIP_GRAPH.tripPlace,
    });
    await (await request()).removeItem(TRIP, COLOSSEUM.id);
    const firstRelation = relay.edits[0]!.edit.intents[4];
    expect(relay.edits[2]!.edit.intents).toEqual([
      { op: 'setActive', statement: firstRelation?.op === 'add' ? firstRelation.statement : null, active: false },
    ]);
  });

  it('adds and removes places as set operations on what is stored now', async () => {
    // Places are ordered by when they were added: a clock that moves between changes.
    let clock = Date.UTC(2026, 0, 1);
    const { request, relay } = await setup({ now: () => new Date((clock += 1000)) });
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    expect(await (await request()).addItem(TRIP, PANTHEON)).toEqual({ ok: true, value: undefined });
    // Repeating a change changes nothing.
    expect(await (await request()).addItem(TRIP, PANTHEON)).toEqual({ ok: true, value: undefined });
    expect(graphEdits(relay)).toHaveLength(2);
    expect(await (await request()).removeItem(TRIP, COLOSSEUM.id)).toEqual({ ok: true, value: undefined });
    expect(await (await request()).removeItem(TRIP, COLOSSEUM.id)).toEqual({ ok: true, value: undefined });
    expect(graphEdits(relay)).toHaveLength(3);
    // A place removed can be added again.
    expect((await (await request()).addItem(TRIP, COLOSSEUM)).ok).toBe(true);
    const after = await (await request()).list();
    expect(after.ok && after.value[0]?.items.map(i => i.id)).toEqual([PANTHEON.id, COLOSSEUM.id]);
  });

  it('a change reads only the trip it changes; a full trip lists in order with no blob, and refuses one more', async () => {
    let clock = Date.UTC(2026, 0, 1);
    const { request, reader } = await setup({ now: () => new Date((clock += 1000)) });
    await (await request()).create({ id: OTHER, name: 'Paris' });
    const places = Array.from({ length: TRIP_ITEMS_MAX }, (_, i) => ({
      ...place(`${'d'.repeat(29)}${i.toString(16).padStart(3, '0')}`, `Place ${i}`),
      addedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    }));
    expect((await (await request()).create({ id: TRIP, name: 'Everything', initialItem: places[0] })).ok).toBe(true);
    const before = reader.tripsRead;
    for (const p of places.slice(1)) expect((await (await request()).addItem(TRIP, p)).ok).toBe(true);
    expect(reader.tripsRead - before).toBe(TRIP_ITEMS_MAX - 1);
    expect(await (await request()).addItem(TRIP, COLOSSEUM)).toMatchObject({ ok: false, error: { code: 'trip_full' } });

    const listed = await (await request()).list();
    const full = listed.ok ? listed.value.find(t => t.id === TRIP) : undefined;
    expect(full?.items.map(i => i.name)).toEqual(places.map(p => p.name));
  });

  it('shows a place whose snapshot cannot be read as a placeholder, and never writes it back', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    for (const graph of relay.graphs.values())
      for (const statement of graph.get(TRIP)?.props.get(TRIP_GRAPH.collectionItem) ?? []) statement.claims.clear();
    const listed = await (await request()).list();
    expect(listed.ok && listed.value[0]!.items.map(i => [i.id, i.name])).toEqual([[COLOSSEUM.id, 'Saved place']]);
    expect((await (await request()).addItem(TRIP, PANTHEON)).ok).toBe(true);
    expect(relay.edits.at(-1)!.edit.intents.map(i => i.op)).toEqual(['add', 'set']);
    expect(JSON.stringify(relay.edits.at(-1)!.edit)).not.toContain('Saved place');
  });

  it('keeps the places as Collection Item relations to the public entities', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    const [edit] = relay.edits;
    const relation = edit!.edit.intents.find(i => i.op === 'add' && i.property === TRIP_GRAPH.collectionItem);
    expect(relation).toMatchObject({ entity: TRIP, value: { kind: 'reference', ref: COLOSSEUM.id } });
  });

  it('answers the same trip when a create is retried, and writes nothing twice', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome' });
    const again = await (await request()).create({ id: TRIP, name: 'Rome' });
    expect(again.ok).toBe(true);
    expect(relay.edits).toHaveLength(1);
  });

  it('adding a place the trip holds only checks it is still there; removing one it lacks writes nothing', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    await (await request()).addItem(TRIP, COLOSSEUM);
    await (await request()).removeItem(TRIP, PANTHEON.id);
    expect(relay.edits.map(e => [e.edit.intents.length, e.edit.statementChecks?.length ?? 0])).toEqual([
      [6, 0],
      [1, 1],
    ]);
  });

  it('an add racing a remove of the same place keeps it: the moved head redoes the add', async () => {
    const { request, reader } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    const [laptop, phone] = await Promise.all([request(), request()]);
    // The laptop reads the place as held, then the phone's remove lands before the laptop writes.
    const read = reader.readTrip.bind(reader);
    let readHeld!: () => void;
    const held = new Promise<void>(resolve => (readHeld = resolve));
    let removed!: () => void;
    const removedFirst = new Promise<void>(resolve => (removed = resolve));
    let first = true;
    reader.readTrip = async (...args) => {
      const reading = await read(...args);
      if (first) {
        first = false;
        readHeld();
        await removedFirst;
      }
      return reading;
    };
    const adding = laptop.addItem(TRIP, COLOSSEUM);
    await held;
    expect((await phone.removeItem(TRIP, COLOSSEUM.id)).ok).toBe(true);
    removed();
    expect((await adding).ok).toBe(true);
    const listed = await (await request()).list();
    expect(listed.ok && listed.value[0]!.items.map(i => i.id)).toEqual([COLOSSEUM.id]);
  });

  it('refuses bad input before Relay sees it, and answers not_found for a missing trip', async () => {
    const { request, relay } = await setup();
    expect(await (await request()).create({ id: 'trip_abc', name: 'Rome' })).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
    expect(await (await request()).create({ id: TRIP, name: '  ' })).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
    expect(await (await request()).rename(OTHER, 'x')).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await (await request()).addItem(OTHER, PANTHEON)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(relay.edits).toHaveLength(0);
  });

  /** Holds each of the next `count` trip reads until all have read, so their writes name the same head. */
  function readTogether(reader: ReturnType<typeof fakeReader>, count: number) {
    const read = reader.readTrip.bind(reader);
    let waiting: (() => void)[] = [];
    let left = count;
    reader.readTrip = async (...args) => {
      const reading = await read(...args);
      if (left <= 0) return reading;
      left -= 1;
      await new Promise<void>(resolve => {
        waiting.push(resolve);
        if (left === 0) {
          for (const go of waiting) go();
          waiting = [];
        }
      });
      return reading;
    };
  }

  it('two devices adding places at once both keep theirs: the one that lost the race redoes its one relation', async () => {
    const { request, relay, reader } = await setup();
    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    expect(relay.edits[0]!.edit.expectedHead).toMatch(/^[0-9a-f]{64}$/);
    const writes = () => relay.calls.filter(c => c.path === '/v1/knowledge/write').length;
    const before = writes();
    readTogether(reader, 2);
    const [laptop, phone] = await Promise.all([request(), request()]);
    const [a, b] = await Promise.all([laptop.addItem(TRIP, COLOSSEUM), phone.addItem(TRIP, PANTHEON)]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    // Two writes and one refused for a moved head, then its redo.
    expect(writes() - before).toBe(3);
    const listed = await (await request()).list();
    expect(listed.ok && listed.value[0]!.items.map(i => i.id).sort()).toEqual([COLOSSEUM.id, PANTHEON.id].sort());
  });

  it('the same place added on two devices at once is written once: the later add finds it on its redo', async () => {
    const { request, relay, reader } = await setup();
    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    // Each device read before the other wrote; the second writes after the first, at the new head.
    const [laptop, phone] = await Promise.all([request(), request()]);
    readTogether(reader, 2);
    const both = await Promise.all([laptop.addItem(TRIP, COLOSSEUM), phone.addItem(TRIP, COLOSSEUM)]);
    expect(both.every(r => r.ok)).toBe(true);
    const listed = await (await request()).list();
    expect(listed.ok && listed.value[0]!.items.map(i => i.id)).toEqual([COLOSSEUM.id]);
    // The redo re-read the trip and found the place, so only one relation was written.
    const relations = relay.edits.filter(e => e.edit.intents[0]?.op === 'add');
    expect(relations).toHaveLength(1);
    expect((await (await request()).removeItem(TRIP, COLOSSEUM.id)).ok).toBe(true);
    const after = await (await request()).list();
    expect(after.ok && after.value[0]!.items).toEqual([]);
  });

  it('a place two devices wrote twice shows once; removing it retracts every relation', async () => {
    const { request, relay } = await setup();
    await (await request()).create({ id: TRIP, name: 'Rome', initialItem: COLOSSEUM });
    // Two relations to one place, as an edit made without the redo's re-read could leave.
    const branch = relay.edits[0]!.branch;
    const graph = relay.graphs.get(branch)!;
    const [first] = graph.get(TRIP)!.props.get(TRIP_GRAPH.collectionItem)!;
    graph
      .get(TRIP)!
      .props.get(TRIP_GRAPH.collectionItem)!
      .push({ ...first!, statement: 'e'.repeat(32), claims: new Map(first!.claims) });
    const listed = await (await request()).list();
    expect(listed.ok && listed.value[0]!.items.map(i => i.id)).toEqual([COLOSSEUM.id]);
    expect((await (await request()).removeItem(TRIP, COLOSSEUM.id)).ok).toBe(true);
    expect(relay.edits.at(-1)!.edit.intents).toHaveLength(2);
    const after = await (await request()).list();
    expect(after.ok && after.value[0]!.items).toEqual([]);
  });

  it('surfaces a conflict when the head moved again after the re-read, with no further tries', async () => {
    const { request, relay, reader } = await setup();
    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    // Every read now answers a head that is already stale.
    const read = reader.readTrip.bind(reader);
    reader.readTrip = async (...args) => ({ ...(await read(...args)), head: '0'.repeat(64) });
    const writes = relay.calls.filter(c => c.path === '/v1/knowledge/write').length;
    const lost = await (await request()).rename(TRIP, 'Roma');
    expect(lost.ok ? null : lost.error.code).toBe('conflict');
    expect(relay.calls.filter(c => c.path === '/v1/knowledge/write').length).toBe(writes + 2);
  });

  it('falls back to ApplyEdit then SaveBranch on a Relay without the compound write', async () => {
    const { request, relay } = await setup();
    relay.refuseCompound = true;
    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    expect(relay.edits.map(e => e.kind)).toEqual([0]);
    expect(relay.calls.filter(c => c.path === '/v1/knowledge/write')).toHaveLength(3);
  });

  it('maps Relay’s answers to typed errors', async () => {
    const { request, relay, signedOut, jar } = await setup();
    await (await request()).list();

    relay.inject('/v1/knowledge/write', 403, { error: 'forbidden_action', field: 'graph_operation' });
    expect(await (await request()).create({ id: TRIP, name: 'Rome' })).toMatchObject({
      ok: false,
      error: { code: 'refused' },
    });

    relay.inject('/v1/knowledge/read-grant', 503, { error: 'provider_unavailable' });
    expect(await (await request()).list()).toMatchObject({ ok: false, error: { code: 'unavailable' } });

    relay.down = true;
    expect(await (await request()).list()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    relay.down = false;

    relay.inject('/v1/knowledge/read-grant', 401, { error: 'invalid_credential' });
    expect(await (await request()).list()).toMatchObject({ ok: false, error: { code: 'sign_in_required' } });
    expect(signedOut).toHaveLength(1);
    expect(jar.values.size).toBe(0);
  });

  it('a write whose reply was lost is confirmed by its receipt; one with no receipt is unavailable', async () => {
    const fixture = fakeRelayRuntime();
    const { relay, config } = fixture;
    let dropNextWrite = false;
    const lossy: typeof fetch = async (input, init) => {
      const response = await relay.fetch(input, init);
      if (dropNextWrite && String(input).includes('/v1/knowledge/write')) {
        dropNextWrite = false;
        throw new TypeError('socket hang up');
      }
      return response;
    };
    const runtime = buildRuntime(config, lossy);
    const jar = memoryJar();
    const { message } = await runtime.sessions.start(jar, alice.address, alice.address, 8453);
    await runtime.sessions.verify(jar, alice.address, await alice.signMessage({ message }));
    const request = async () => {
      const session = await runtime.sessions.session(jar, alice.address);
      return new RelayTripsRepository({
        client: runtime.client,
        signer: runtime.signer,
        reader: fakeReader(relay),
        codec: fakeCodec,
        session,
        rememberWorkspace: workspace => runtime.sessions.rememberWorkspace(jar, session, workspace),
        signedOut: () => runtime.sessions.endSession(jar, session.value.account, 'refused'),
      });
    };
    await (await request()).list();

    dropNextWrite = true;
    expect((await (await request()).create({ id: TRIP, name: 'Rome' })).ok).toBe(true);
    expect(relay.calls.at(-1)?.path).toBe('/v1/knowledge/receipt');
    expect(relay.edits).toHaveLength(1);

    relay.inject('/v1/knowledge/write', 503, { error: 'relay_unavailable' });
    expect(await (await request()).rename(TRIP, 'Roma')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });
});
