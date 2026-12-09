import { createHash, randomUUID } from 'node:crypto';
import 'server-only';

import { graphEnvelope } from '~/core/relay/graph-envelope';
import { type Credentials, type RelayClient, RelayError, type ServiceSigner } from '~/core/relay/relay-client';
import type { SignedInSession } from '~/core/relay/relay-sessions';
import type { KnowledgeAccess } from '~/core/relay/runtime';

import { TRAVEL_SPACES } from '../../ontology';
import { TRIPS_MAX, type TravelTrip, type TravelTripItem, categoryForKind, normalizeTripName } from '../trip-model';
import { TripsError, type TripsRepository, type TripsResult, fail, ok, okVoid } from '../trips-repository';
import {
  MY_TRIPS_WORKSPACE_NAME,
  type TripEditContext,
  TripEditInvalid,
  createTripEdit,
  deleteTripEdit,
  parseTripDetails,
  renameTripEdit,
  setTripItemsEdit,
} from './trip-graph';
import type { TripsCodec } from './trips-codec';
import type { TripsWorkspaceReader, WorkspaceReading, WorkspaceTrip } from './trips-reader';
import type { EditRequest } from '~/vendor/geodb-host/edit';

type Workspace = { readonly id: string; readonly branch: string };

export type RelayTripsDeps = {
  readonly client: RelayClient;
  /** The bearer, the person and the proof, per write path (`runtime.access`). */
  readonly access: KnowledgeAccess;
  readonly reader: TripsWorkspaceReader;
  readonly codec: TripsCodec;
  readonly session: SignedInSession;
  /** Keeps the workspace found, so the next request skips finding it (the session cookie); null forgets it. */
  readonly rememberWorkspace: (workspace: Workspace | null) => void;
  /** Ends the Relay session (and its delegation) after Relay answered 401. */
  readonly signedOut: () => Promise<unknown>;
  readonly now?: () => Date;
  readonly newKey?: () => string;
};

/**
 * One request's trips in the person's "My trips" workspace: reads by read grant, each change one
 * sealed admitted write.
 */
export class RelayTripsRepository implements TripsRepository {
  readonly kind = 'relay' as const;
  private readonly deps: RelayTripsDeps;
  private readonly credentials: Credentials;
  private workspace: Workspace | null;
  private access: Promise<{ author: string; signer: ServiceSigner } & WorkspaceReading> | null = null;
  private browsing: Promise<readonly WorkspaceTrip[]> | null = null;

  constructor(deps: RelayTripsDeps) {
    this.deps = deps;
    this.credentials = deps.access.credentials;
    this.workspace = deps.session.value.account?.workspace ?? null;
  }

  /** Reads only: with no workspace yet, there are no trips and nothing is reserved or provisioned. */
  list(): Promise<TripsResult<readonly TravelTrip[]>> {
    return this.run(async () => {
      const trips = this.access ? (await this.access).trips : await this.browse();
      return trips.map(toTravelTrip).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  }

  create(input: {
    id: string;
    name: string;
    initialItem?: TravelTripItem;
    items?: readonly TravelTripItem[];
  }): Promise<TripsResult<TravelTrip>> {
    return this.run(async () => {
      const name = normalizeTripName(input.name);
      if (!name) throw new TripsError('invalid');
      const { trips } = await this.read();
      const held = trips.find(trip => trip.id === input.id);
      if (held) return toTravelTrip(held);
      if (trips.length >= TRIPS_MAX) throw new TripsError('invalid', `You can keep up to ${TRIPS_MAX} trips.`);
      const now = this.now();
      const items = input.items ? [...input.items] : input.initialItem ? [{ ...input.initialItem, addedAt: now }] : [];
      // One sealed edit holds the name, places and details. The key is the trip's at this head, so a
      // retry of this attempt is the same edit and one after another device's save is a new one.
      await this.write(
        ctx => createTripEdit(ctx, { tripId: input.id, name, items, now }),
        head => derivedKey(`create:${input.id}:${head}`)
      );
      return { id: input.id, name, createdAt: now, updatedAt: now, items };
    });
  }

  rename(tripId: string, name: string): Promise<TripsResult<void>> {
    return this.run(async () => {
      const trimmed = normalizeTripName(name);
      if (!trimmed) throw new TripsError('invalid');
      await this.existing(tripId);
      await this.write(ctx => renameTripEdit(ctx, { tripId, name: trimmed }));
    });
  }

  delete(tripId: string): Promise<TripsResult<void>> {
    return this.run(async () => {
      const { trips } = await this.read();
      if (!trips.some(trip => trip.id === tripId)) return;
      await this.write(ctx => deleteTripEdit(ctx, { tripId }));
    });
  }

  addItem(tripId: string, item: TravelTripItem): Promise<TripsResult<void>> {
    return this.rewriteItems(tripId, items =>
      items.some(existing => existing.id === item.id) ? null : [...items, { ...item, addedAt: this.now() }]
    );
  }

  removeItem(tripId: string, itemId: string): Promise<TripsResult<void>> {
    return this.rewriteItems(tripId, items =>
      items.some(existing => existing.id === itemId) ? items.filter(existing => existing.id !== itemId) : null
    );
  }

  /**
   * Rewrites the trip's places from a fresh read. The edit names the head it read, so a save that lost
   * a race with another device is refused, then read and redone once (see `run`).
   */
  private rewriteItems(
    tripId: string,
    next: (items: readonly TravelTripItem[]) => readonly TravelTripItem[] | null
  ): Promise<TripsResult<void>> {
    return this.run(async () => {
      const stored = await this.existing(tripId);
      // A rewrite stores every place's snapshot again: one missing from the read would be saved as
      // the placeholder, over the real one. Refuse rather than write what was not read.
      const snapshots = new Set((parseTripDetails(stored.details)?.items ?? []).map(item => item.id));
      if (!stored.itemIds.every(id => snapshots.has(id))) {
        throw new TripsError('unavailable', "This trip's places could not be read. Try again.");
      }
      const trip = toTravelTrip(stored);
      const items = next(trip.items);
      if (!items) return;
      await this.write(ctx => setTripItemsEdit(ctx, { tripId, items, createdAt: trip.createdAt, now: this.now() }));
    });
  }

  private async existing(tripId: string): Promise<WorkspaceTrip> {
    const { trips } = await this.read();
    const trip = trips.find(candidate => candidate.id === tripId);
    if (!trip) throw new TripsError('not_found');
    return trip;
  }

  /** The workspace's trips and the author edits carry, read once per request; makes the workspace if need be. */
  private read() {
    this.access ??= (async () => {
      const workspace = await this.findWorkspace();
      const signer = await this.deps.access.signer.signer();
      const grant = await this.deps.client.readGrant(this.credentials, signer, [workspace.id]);
      const author =
        grant.author ??
        (
          await this.linked(workspace, signer, () =>
            this.deps.client.authorizeWrite(this.credentials, signer, workspace.id)
          )
        ).author;
      return { author, signer, ...(await this.readTrips(workspace, signer, grant.grant)) };
    })();
    return this.access;
  }

  /** The trips, if the workspace exists: the remembered one, else the active one Relay lists by name. */
  private browse() {
    this.browsing ??= (async () => {
      let workspace = this.workspace;
      if (!workspace) {
        const listed = (await this.deps.client.listWorkspaces(this.credentials)).find(
          space => space.name === MY_TRIPS_WORKSPACE_NAME && space.visibility === 'private' && space.role === 'owner'
        );
        if (!listed) return [];
        workspace = { id: listed.id, branch: listed.branch };
        this.workspace = workspace;
        this.deps.rememberWorkspace(workspace);
      }
      const signer = await this.deps.access.signer.signer();
      const grant = await this.deps.client.readGrant(this.credentials, signer, [workspace.id]);
      return (await this.readTrips(workspace, signer, grant.grant)).trips;
    })();
    return this.browsing;
  }

  private readTrips(workspace: Workspace, signer: ServiceSigner, grant: string) {
    return this.deps.reader.readTrips({
      branch: workspace.branch,
      proof: { principal: signer.principal, token: Buffer.from(grant, 'base64url'), sign: signer.sign },
    });
  }

  /**
   * The "My trips" workspace: remembered in the session, else reserved under a key derived from the
   * person (same on every device and write path) and provisioned when Relay does not list it.
   */
  private async findWorkspace(): Promise<Workspace> {
    if (this.workspace) return this.workspace;
    const { client } = this.deps;
    const id = await client.reserveWorkspace(this.credentials, {
      name: MY_TRIPS_WORKSPACE_NAME,
      key: derivedKey(`workspace:${this.deps.access.personId}`),
    });
    const listed = (await client.listWorkspaces(this.credentials)).find(space => space.id === id);
    const active =
      listed ?? (await client.provisionWorkspace(this.credentials, id, await this.deps.access.signer.signer()));
    const workspace = { id: active.id, branch: active.branch };
    this.workspace = workspace;
    this.deps.rememberWorkspace(workspace);
    return workspace;
  }

  /** One sealed edit: ApplyAndSeal, else ApplyEdit then SaveBranch. A lost reply is checked once by its receipt. */
  private async write(
    build: (ctx: TripEditContext) => EditRequest,
    keyAt: (head: string) => string = () => this.newKey()
  ): Promise<void> {
    const { author, signer, head } = await this.read();
    const workspace = await this.findWorkspace();
    // A provisioned workspace is a fork of a sealed template, so it always has a head.
    if (!head) throw new TripsError('unavailable');
    const key = keyAt(head);
    const ctx: TripEditContext = { branch: workspace.branch, author, key, head };
    const edit = build(ctx);
    const encoded = this.deps.codec.encodeEdit(edit);
    const sealKey = derivedKey(`seal:${key}`);
    try {
      await this.send(workspace, signer, key, graphEnvelope(2, encoded.request, encoded.values, sealKey));
    } catch (error) {
      // Only a Relay that cannot decode kind 2 (`malformed`) gets the two-step path; `invalid_envelope` is
      // Relay refusing this edit, which the two-step path would only repeat.
      if (!(error instanceof RelayError && error.status === 400 && /^malformed/.test(error.code))) {
        throw error;
      }
      const applied = await this.send(workspace, signer, key, graphEnvelope(0, encoded.request, encoded.values));
      const seal = this.deps.codec.encodeSaveBranch({
        branch: workspace.branch,
        key: sealKey,
        target: applied.versionSeq,
      });
      await this.send(workspace, signer, sealKey, graphEnvelope(1, seal, new Uint8Array()));
    }
    this.access = null;
  }

  private async send(workspace: Workspace, signer: ServiceSigner, key: string, body: Uint8Array) {
    const { client, codec } = this.deps;
    let outcome;
    try {
      outcome = await this.linked(workspace, signer, () =>
        client.write(this.credentials, signer, workspace.id, key, body)
      );
    } catch (error) {
      if (!(error instanceof RelayError && error.status === 503)) throw error;
      outcome = await client.receipt(this.credentials, signer, workspace.id, key).catch(() => null);
      if (!outcome)
        throw new TripsError('conflict', 'The save may not have gone through. Reload and check.', { cause: error });
      // No receipt: the write never landed, so a retry is safe.
      if (outcome.phase === 'missing') throw new TripsError('unavailable', undefined, { cause: error });
    }
    if (outcome.phase === 'refused') {
      const name = codec.refusalName(outcome.bytes);
      if (name === 'PredecessorVersionMismatch') throw new HeadMoved();
      throw new TripsError('refused', undefined, { cause: name });
    }
    if (outcome.phase !== 'applied') throw new TripsError('conflict', 'The save is still pending. Reload in a moment.');
    const receipt = codec.readReceipt(outcome.bytes);
    if (!receipt.durable) throw new TripsError('conflict', 'The save is still pending. Reload in a moment.');
    return receipt;
  }

  /**
   * Runs `call`; when Relay has not linked this key to the person for the workspace (an agent key's
   * first write), links it and runs `call` once more.
   */
  private async linked<T>(workspace: Workspace, signer: ServiceSigner, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof RelayError && error.code === 'forbidden_action' && error.field === 'identity_link')) {
        throw error;
      }
      await this.deps.client.link(this.credentials, workspace.id, signer);
      return call();
    }
  }

  private async run<T>(work: () => Promise<T>): Promise<TripsResult<T>> {
    try {
      let value: T;
      try {
        value = await work();
      } catch (error) {
        if (!(error instanceof HeadMoved)) throw error;
        // Another device saved after this read: read again and redo the change, once.
        this.access = null;
        value = await work();
      }
      return (value === undefined ? okVoid : ok(value)) as TripsResult<T>;
    } catch (error) {
      if (error instanceof RelayError && error.status === 401) await this.deps.signedOut().catch(() => {});
      return fail(...this.classify(error));
    }
  }

  private classify(error: unknown): [TripsError['code'], string | undefined, unknown] {
    if (error instanceof TripsError) return [error.code, error.message, error.cause];
    if (error instanceof TripEditInvalid) return ['invalid', undefined, error];
    if (error instanceof HeadMoved) return ['conflict', 'This trip changed on another device. Try again.', error];
    if (error instanceof RelayError) {
      if (error.status === 401) return ['sign_in_required', undefined, error];
      if (error.status === 409 || error.code === 'stale_epoch') return ['conflict', undefined, error];
      if (error.status === 429 || error.status >= 500) return ['unavailable', undefined, error];
      if (error.code === 'forbidden_resource') this.deps.rememberWorkspace(null);
      return ['refused', undefined, error];
    }
    return ['unavailable', undefined, error];
  }

  private now(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  private newKey(): string {
    return this.deps.newKey?.() ?? randomUUID().replace(/-/g, '');
  }
}

/** A UUIDv4 (32 hex digits) derived from `label`: the same label, the same key. */
export function derivedKey(label: string): string {
  const bytes = createHash('sha256').update(`geo.travel.trips.key.v1:${label}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString('hex');
}

/** A trip as the UI takes it: places in the relations' order, each shown by its saved snapshot. */
export function toTravelTrip(trip: WorkspaceTrip): TravelTrip {
  const details = parseTripDetails(trip.details);
  const byId = new Map((details?.items ?? []).map(item => [item.id, item]));
  const createdAt = details?.createdAt ?? new Date(0).toISOString();
  return {
    id: trip.id,
    name: trip.name || 'Untitled trip',
    createdAt,
    updatedAt: details?.updatedAt ?? createdAt,
    items: trip.itemIds.map(id => byId.get(id) ?? placeholderItem(id)),
  };
}

function placeholderItem(id: string): TravelTripItem {
  return {
    id,
    spaceId: TRAVEL_SPACES.ROOT,
    name: 'Saved place',
    kind: 'destination',
    category: categoryForKind('destination'),
    imageUrl: null,
    country: null,
    cityName: null,
    neighborhood: null,
    coordinates: null,
    priceTier: null,
    michelinStars: null,
    bestTimeToVisit: null,
    addedAt: new Date(0).toISOString(),
  };
}

/** GeoDB refused the edit: the branch head moved after it was read. */
class HeadMoved extends Error {}
