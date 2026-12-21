import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { HIDDEN_PROPERTY_ID } from '~/core/moderation/hidden';

import { debateLinkMetadata, linkedDebateCard } from './debate-link-metadata';

const mocks = vi.hoisted(() => ({ getEntityPage: vi.fn(), visibility: vi.fn() }));
vi.mock('~/core/io/queries', () => ({ getEntityPage: mocks.getEntityPage }));
vi.mock('./debate-visibility', () => ({ fetchDebateVisibility: mocks.visibility }));

const ID = '01a13b2c93b4702384da0926a56c265a';
const SPACE = '4582fbbee28a16589154f7e36f1ee3c5';
const debate = {
  name: 'Should voting be mandatory? | Ana vs. Ben',
  types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
  values: [{ property: { id: SystemIds.DESCRIPTION_PROPERTY }, value: 'First line\nSecond', isDeleted: false }],
  spaces: [SPACE],
};
const answer = (entity: object | null) =>
  mocks.getEntityPage.mockReturnValue(Effect.succeed(entity && { entity, relations: [] }));

beforeEach(() => {
  mocks.visibility.mockResolvedValue('visible');
  answer(debate);
});

describe('the link preview of /explore?entry=<debate>', () => {
  it('is the debate’s title, description and image, on the host that was asked', async () => {
    const metadata = await debateLinkMetadata(ID, 'debates.geobrowser.io');
    expect(metadata.title).toBe(debate.name);
    expect(metadata.description).toBe('First line');
    const url = `https://debates.geobrowser.io/explore/debate-image/${SPACE}/${ID}`;
    expect(metadata.openGraph).toMatchObject({ title: debate.name, images: [{ url, width: 600, height: 315 }] });
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title: debate.name, images: [url] });
  });

  it('stays the app’s own for anything the debate’s page would not show', async () => {
    const hidden = { ...debate, values: [{ property: { id: HIDDEN_PROPERTY_ID }, value: 'true' }] };
    for (const entity of [null, { ...debate, types: [] }, hidden, { ...debate, spaces: [] }]) {
      answer(entity);
      expect(await debateLinkMetadata(ID, 'debates.geobrowser.io')).toEqual({});
    }
    answer(debate);
    mocks.visibility.mockResolvedValue('removed');
    expect(await debateLinkMetadata(ID, 'debates.geobrowser.io')).toEqual({});
    mocks.getEntityPage.mockReturnValue(Effect.fail(new Error('offline')));
    expect(await debateLinkMetadata(ID, 'debates.geobrowser.io')).toEqual({});
  });

  it('names the image the old app’s share images send to, and asks geo-chat alongside the graph', async () => {
    let answerGraph!: (value: unknown) => void;
    mocks.getEntityPage.mockReturnValue(Effect.promise(() => new Promise(resolve => (answerGraph = resolve))));
    const card = linkedDebateCard(ID);
    await vi.waitFor(() => expect(mocks.visibility).toHaveBeenCalledWith(ID));
    answerGraph({ entity: debate, relations: [] });
    expect((await card)?.imagePath).toBe(`/explore/debate-image/${SPACE}/${ID}`);
    answer(debate);
    mocks.visibility.mockRejectedValue(new Error('offline'));
    expect((await linkedDebateCard(ID))?.imagePath).toBe(`/explore/debate-image/${SPACE}/${ID}`);
  });
});
