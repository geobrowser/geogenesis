import { createHash, randomUUID } from 'node:crypto';
import 'server-only';

import { graphEnvelope } from '~/core/relay/graph-envelope';
import { type Credentials, type RelayClient, RelayError, type ServiceSigner } from '~/core/relay/relay-client';
import type { SignedInSession } from '~/core/relay/relay-sessions';
import type { ServiceSignerProvider } from '~/core/relay/service-signer';

import { TRAVEL_SPACES } from '../../ontology';
import {
  TRIPS_MAX,
  TRIP_ITEMS_MAX,
  type TravelTrip,
  type TravelTripItem,
  categoryForKind,
  normalizeTripName,
} from '../trip-model';
import { TripsError, type TripsRepository, type TripsResult, fail, ok, okVoid } from '../trips-repository';
import {
  MY_TRIPS_WORKSPACE_NAME,
  type TripEditContext,
  TripEditInvalid,
  addPlaceEdit,
  createTripEdit,
  deleteTripEdit,
  keepPlaceEdit,
  parsePlaceSnapshot,
  placePosition,
  removePlaceEdit,
  renameTripEdit,
} from './trip-graph';
import type { TripsCodec } from './trips-codec';
import type { TripReading, TripsWorkspaceReader, WorkspaceTrip } from './trips-reader';
import type { EditRequest } from '~/vendor/geodb-host/edit';

type Workspace = { readonly id: string; readonly branch: string };

export type RelayTripsDeps = {
  readonly client: RelayClient;
  readonly signer: ServiceSignerProvider;
  readonly reader: TripsWorkspaceReader;
  readonly codec: TripsCodec;
  readonly session: SignedInSession;
  /** Keeps the workspace found, so the next request skips finding it (the session cookie); null forgets it. */
  readonly rememberWorkspace: (workspace: Workspace | null) => void;
  /** Ends the Relay session after Relay answered 401. */
  readonly signedOut: () => Promise<unknown>;
  readonly now?: () => Date;
  readonly newKey?: () => string;
};

/**
 * One request's trips in the person's "My trips" workspace: reads by read grant, each change one
 * sealed admitted write that reads only the trip it changes.
 */
export class RelayTripsRepository implements TripsRepository {
  readonly kind = 'relay' as const;
  private readonly deps: RelayTripsDeps;
  private readonly credentials: Credentials;
  private workspace: Workspace | null;
  private access: Promise<{ author: string; signer: ServiceSigner; grant: string }> | null = null;
  private browsing: Promise<readonly WorkspaceTrip[]> | null = null;

  constructor(deps: RelayTripsDeps) {
    this.deps = deps;
    this.credentials = deps.session.credentials;
    this.workspace = deps.session.value.account?.workspace ?? null;
  }

  /** Reads only: with no workspace yet, there are no trips and nothing is reserved or provisioned. */
  list(): Promise<TripsResult<readonly TravelTrip[]>> {
    return this.run(async () => {
      const trips = await this.browse();
      return trips.map(toTravelTrip).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  }

  create(input: { id: string; name: string; initialItem?: TravelTripItem }): Promise<TripsResult<TravelTrip>> {
    return this.run(async () => {
      const name = normalizeTripName(input.name);
      if (!name) throw new TripsError('invalid');
      const { trip, head, tripCount } = await this.readTrip(input.id, { countTrips: true });
      if (trip) return toTravelTrip(trip);
      if ((tripCount ?? 0) >= TRIPS_MAX) throw new TripsError('trips_full');
      const now = this.now();
      const item = input.initialItem ? { ...input.initialItem, addedAt: now } : undefined;
      // The key is the trip's at this head, so a retry of this attempt is the same edit and one after
      // another device's save is a new one.
      await this.write(
        head,
        ctx => createTripEdit(ctx, { tripId: input.id, name, item, now }),
        derivedKey(`create:${input.id}:${head}`)
      );
      return { id: input.id, name, createdAt: now, updatedAt: now, items: item ? [item] : [] };
    });
  }

  rename(tripId: string, name: string): Promise<TripsResult<void>> {
    return this.run(async () => {
      const trimmed = normalizeTripName(name);
      if (!trimmed) throw new TripsError('invalid');
      const { head } = await this.existing(tripId);
      await this.write(head, ctx => renameTripEdit(ctx, { tripId, name: trimmed }));
    });
  }

  delete(tripId: string): Promise<TripsResult<void>> {
    return this.run(async () => {
      const { trip, head } = await this.readTrip(tripId);
      if (!trip) return;
      await this.write(head, ctx => deleteTripEdit(ctx, { tripId }));
    });
  }

  /** One relation to the place; when the trip holds it, a check that it still does (a racing remove redoes the add). */
  addItem(tripId: string, item: TravelTripItem): Promise<TripsResult<void>> {
    return this.run(async () => {
      const { trip, head } = await this.existing(tripId);
      const held = trip.places.find(place => place.id === item.id);
      if (held) return void (await this.write(head, ctx => keepPlaceEdit(ctx, { statements: held.statements })));
      if (trip.places.length >= TRIP_ITEMS_MAX) {
        throw new TripsError('trip_full');
      }
      await this.write(head, ctx => addPlaceEdit(ctx, { tripId, item: { ...item, addedAt: this.now() } }));
    });
  }

  /** Retracts the place's relation, if the trip holds it. */
  removeItem(tripId: string, itemId: string): Promise<TripsResult<void>> {
    return this.run(async () => {
      const { trip, head } = await this.existing(tripId);
      const place = trip.places.find(candidate => candidate.id === itemId);
      if (!place) return;
      await this.write(head, ctx => removePlaceEdit(ctx, { statements: place.statements }));
    });
  }

  private async existing(tripId: string): Promise<{ trip: WorkspaceTrip; head: string | null }> {
    const { trip, head } = await this.readTrip(tripId);
    if (!trip) throw new TripsError('not_found');
    return { trip, head };
  }

  /** The read grant and the author edits carry, once per request; makes the workspace if need be. */
  private writeAccess() {
    this.access ??= (async () => {
      const workspace = await this.findWorkspace();
      const signer = await this.deps.signer.signer();
      const grant = await this.deps.client.readGrant(this.credentials, signer, [workspace.id]);
      const author =
        grant.author ?? (await this.deps.client.authorizeWrite(this.credentials, signer, workspace.id)).author;
      return { author, signer, grant: grant.grant };
    })();
    return this.access;
  }

  /** One trip and the head, read fresh for each change (a redo after a moved head reads again). */
  private async readTrip(tripId: string, options: { countTrips?: boolean } = {}): Promise<TripReading> {
    const { signer, grant } = await this.writeAccess();
    const workspace = await this.findWorkspace();
    return this.deps.reader.readTrip({ branch: workspace.branch, proof: this.proof(signer, grant) }, tripId, options);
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
      const signer = await this.deps.signer.signer();
      const grant = await this.deps.client.readGrant(this.credentials, signer, [workspace.id]);
      return this.deps.reader.readTrips({ branch: workspace.branch, proof: this.proof(signer, grant.grant) });
    })();
    return this.browsing;
  }

  private proof(signer: ServiceSigner, grant: string) {
    return { principal: signer.principal, token: Buffer.from(grant, 'base64url'), sign: signer.sign };
  }

  /**
   * The "My trips" workspace: remembered in the session, else reserved under a key derived from the
   * subject (same on every device) and provisioned when Relay does not list it.
   */
  private async findWorkspace(): Promise<Workspace> {
    if (this.workspace) return this.workspace;
    const { client } = this.deps;
    const id = await client.reserveWorkspace(this.credentials, {
      name: MY_TRIPS_WORKSPACE_NAME,
      key: derivedKey(`workspace:${this.credentials.subjectId}`),
    });
    const listed = (await client.listWorkspaces(this.credentials)).find(space => space.id === id);
    const active = listed ?? (await client.provisionWorkspace(this.credentials, id, await this.deps.signer.signer()));
    const workspace = { id: active.id, branch: active.branch };
    this.workspace = workspace;
    this.deps.rememberWorkspace(workspace);
    return workspace;
  }

  /** One sealed edit: ApplyAndSeal, else ApplyEdit then SaveBranch. A lost reply is checked once by its receipt. */
  private async write(
    head: string | null,
    build: (ctx: TripEditContext) => EditRequest,
    key: string = this.newKey()
  ): Promise<void> {
    const { author, signer } = await this.writeAccess();
    const workspace = await this.findWorkspace();
    // A provisioned workspace is a fork of a sealed template, so it always has a head.
    if (!head) throw new TripsError('unavailable');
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
  }

  private async send(workspace: Workspace, signer: ServiceSigner, key: string, body: Uint8Array) {
    const { client, codec } = this.deps;
    let outcome;
    try {
      outcome = await client.write(this.credentials, signer, workspace.id, key, body);
    } catch (error) {
      if (!(error instanceof RelayError && error.status === 503)) throw error;
      outcome = await client.receipt(this.credentials, signer, workspace.id, key).catch(() => null);
      if (!outcome) throw new TripsError('outcome_unknown', undefined, { cause: error });
      // No receipt: the write never landed, so a retry is safe.
      if (outcome.phase === 'missing') throw new TripsError('unavailable', undefined, { cause: error });
    }
    if (outcome.phase === 'refused') {
      const name = codec.refusalName(outcome.bytes);
      if (name === 'PredecessorVersionMismatch') throw new HeadMoved();
      throw new TripsError('refused', undefined, { cause: name });
    }
    if (outcome.phase !== 'applied') throw new TripsError('outcome_unknown');
    const receipt = codec.readReceipt(outcome.bytes);
    if (!receipt.durable) throw new TripsError('outcome_unknown');
    return receipt;
  }

  private async run<T>(work: () => Promise<T>): Promise<TripsResult<T>> {
    try {
      let value: T;
      try {
        value = await work();
      } catch (error) {
        if (!(error instanceof HeadMoved)) throw error;
        // Another device saved after this read: read the trip again and redo the change, once.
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
    if (error instanceof HeadMoved) return ['conflict', undefined, error];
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

/** A trip as the UI takes it: places in position order, each shown by the snapshot on its relation. */
/** Places in add order: the snapshot's `addedAt`, then its id, the key their relation positions encode. */
export function toTravelTrip(trip: WorkspaceTrip): TravelTrip {
  const items = trip.places
    .map(place => parsePlaceSnapshot(place.snapshot) ?? placeholderItem(place.id))
    .sort((a, b) => (placePosition(a) < placePosition(b) ? -1 : placePosition(a) > placePosition(b) ? 1 : 0));
  const createdAt = trip.createdAt ?? new Date(0).toISOString();
  const updatedAt = items.reduce((latest, item) => (item.addedAt > latest ? item.addedAt : latest), createdAt);
  return { id: trip.id, name: trip.name || 'Untitled trip', createdAt, updatedAt, items };
}

/** A place whose snapshot could not be read: shown, never written back. */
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
