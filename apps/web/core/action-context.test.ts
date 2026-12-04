import { afterEach, describe, expect, it } from 'vitest';

import {
  enterActionContext,
  pageContext,
  registerPageTemplate,
  snapshotActionContext,
  withActionContext,
} from './action-context';

afterEach(() => new Promise<void>(resolve => setTimeout(resolve, 0)));

const space = '11111111111111111111111111111111';
const claim = '22222222222222222222222222222222';
const debate = '33333333333333333333333333333333';

describe('action context', () => {
  it('separates a page entity from the target, including nested entity tabs', () => {
    window.history.replaceState({}, '', `/space/${space}/${claim}/debates`);
    const context = snapshotActionContext('entity_vote_buttons', 'debate', debate);
    expect(context).toMatchObject({
      page_entity_id: claim,
      page_entity_type: 'entity',
      page_type: 'entity',
      target_id: debate,
      target_type: 'debate',
    });
    expect(pageContext(`/space/${space}/activity`)).toMatchObject({
      page_entity_id: space,
      page_type: 'space_activity',
    });
    // A call series' page is a space page, as its Calls tab is.
    expect(pageContext(`/space/${space}/calls/series/${claim}`)).toMatchObject({
      page_entity_id: space,
      page_entity_type: 'space',
      page_type: 'space_calls',
    });
  });
  it("names the template only on that entity's own page, and only while it is registered", () => {
    const unregister = registerPageTemplate({ entityId: claim, template: 'claim', renderer: 'legacy' });
    const template = { page_template: 'claim', page_template_renderer: 'legacy' };
    expect(pageContext(`/space/${space}/${claim}`)).toMatchObject(template);
    // Either id spelling of the same entity.
    expect(pageContext(`/space/${space}/22222222-2222-2222-2222-222222222222`)).toMatchObject(template);
    // A record tab, another entity, or a space page is not the page the template drew.
    expect(pageContext(`/space/${space}/${claim}/debates`)).not.toHaveProperty('page_template');
    expect(pageContext(`/space/${space}/${debate}`)).not.toHaveProperty('page_template');
    expect(pageContext(`/space/${space}`)).not.toHaveProperty('page_template');

    window.history.replaceState({}, '', `/space/${space}/${claim}`);
    expect(snapshotActionContext('entity_vote_buttons', 'claim', claim)).toMatchObject(template);

    // A later registration (the next page) is not undone by the earlier page's cleanup.
    const next = registerPageTemplate({ entityId: debate, template: 'topic', renderer: 'template' });
    unregister();
    expect(pageContext(`/space/${space}/${debate}`)).toMatchObject({ page_template: 'topic' });
    next();
    expect(pageContext(`/space/${space}/${debate}`)).not.toHaveProperty('page_template');
    window.history.replaceState({}, '', '/');
  });
  it('reads the graph explorer as its own page, not the Explore feed', () => {
    expect(pageContext(`/explore/graph/${claim}`)).toMatchObject({
      page_type: 'graph_explorer',
      page_entity_id: claim,
      page_entity_type: 'entity',
    });
    expect(pageContext('/explore')).toMatchObject({ page_type: 'explore', page_entity_id: undefined });
    expect(pageContext('/explore/graph').page_type).toBe('explore');
  });
  it('retains the starting page, overlay and list on replay after navigation', () => {
    window.history.replaceState({}, '', '/explore');
    const original = snapshotActionContext('explore_feed_card', 'claim', claim, {
      overlay: 'entity_side_panel',
      overlay_entity_id: claim,
      item_position: 10,
      origin_entity_ids: [debate],
    });
    window.history.replaceState({}, '', `/space/${space}/${claim}`);
    const replayed = withActionContext(original, () => snapshotActionContext('entity_vote_buttons', 'claim', claim));
    expect(replayed).toEqual(original);
    expect(snapshotActionContext('entity_vote_buttons', 'claim', claim).page_path).not.toBe('/explore');
  });
  it('clears nested event contexts instead of restoring a stale outer click', async () => {
    const outer = snapshotActionContext('explore_feed_card', 'claim', claim);
    enterActionContext(outer);
    enterActionContext({ ...outer, component: 'debate_claim_ticker' });
    expect(snapshotActionContext('entity_vote_buttons', 'claim', claim).component).toBe('debate_claim_ticker');
    await Promise.resolve();
    expect(snapshotActionContext('entity_vote_buttons', 'claim', claim).component).toBe('debate_claim_ticker');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(snapshotActionContext('entity_vote_buttons', 'claim', claim).component).toBe('entity_vote_buttons');
  });
  it('shares a view id for rerenders and gives a return visit a new id', () => {
    const first = pageContext('/explore').page_view_id;
    expect(pageContext('/explore').page_view_id).toBe(first);
    pageContext('/debates');
    expect(pageContext('/explore').page_view_id).not.toBe(first);
  });
});

it('copies origin IDs and drops unreviewed text from a description', () => {
  const sources = ['debate'];
  const context = snapshotActionContext('entity_vote_buttons', 'claim', 'claim', {
    origin_entity_ids: sources,
    email: 'private@example.com',
    comment: 'private',
  } as never);
  sources.push('another');
  expect(context.origin_entity_ids).toEqual(['debate']);
  expect(context).not.toHaveProperty('email');
  expect(context).not.toHaveProperty('comment');
});

it('never assigns a different target the parent entity type IDs or sources', () => {
  const context = snapshotActionContext('entity_vote_buttons', 'claim', claim, {
    target_id: debate,
    target_type_ids: ['debate-type'],
    origin_entity_ids: ['parent-source'],
  });
  expect(context).not.toHaveProperty('target_type_ids');
  expect(context).not.toHaveProperty('origin_entity_ids');
});

it('retains metadata when graph IDs differ only in UUID formatting', () => {
  const id = '4c81561d-1f95-4131-9cdd-dd20ab831ba2';
  const context = snapshotActionContext('entity_vote_buttons', 'claim', id.replaceAll('-', ''), {
    target_id: id,
    target_type_ids: ['claim-type'],
    origin_entity_ids: [debate],
  });
  expect(context.target_type_ids).toEqual(['claim-type']);
  expect(context.origin_entity_ids).toEqual([debate]);
});

it('uses query navigation for view identity without putting query text into attribution', () => {
  window.history.replaceState({}, '', '/explore?tab=claims&q=private-search');
  const first = pageContext();
  expect(pageContext().page_view_id).toBe(first.page_view_id);
  window.history.replaceState({}, '', '/explore?tab=debates&q=private-search');
  const second = pageContext();
  expect(second.page_view_id).not.toBe(first.page_view_id);
  expect(second.page_path).toBe('/explore');
  expect(JSON.stringify(second)).not.toContain('private-search');
  window.history.replaceState({}, '', '/explore?tab=debates&q=private-search#anchor');
  expect(pageContext().page_view_id).toBe(second.page_view_id);
});

describe('lobby attribution (GEO-3311)', () => {
  const lobby = '44444444444444444444444444444444';
  const otherClaim = '55555555555555555555555555555555';
  const scope = { lobby_id: lobby, room_vote_id: 'vote-1', room_vote_claim_id: claim };

  it('names the room vote only on an action on its claim, and never sends the claim it scoped by', () => {
    const onVotedClaim = snapshotActionContext('entity_vote_buttons', 'claim', claim, scope);
    const onOtherClaim = snapshotActionContext('entity_vote_buttons', 'claim', otherClaim, scope);

    expect(onVotedClaim).toMatchObject({ lobby_id: lobby, room_vote_id: 'vote-1' });
    expect(onOtherClaim).toMatchObject({ lobby_id: lobby });
    expect(onOtherClaim).not.toHaveProperty('room_vote_id');
    expect(onVotedClaim).not.toHaveProperty('room_vote_claim_id');
  });

  it('matches the voted claim across UUID spellings', () => {
    const dashed = '4c81561d-1f95-4131-9cdd-dd20ab831ba2';
    const context = snapshotActionContext('entity_vote_buttons', 'claim', dashed.replaceAll('-', ''), {
      ...scope,
      room_vote_claim_id: dashed,
    });
    expect(context.room_vote_id).toBe('vote-1');
  });

  it('keeps a replayed action’s room vote, which was decided against its own target', () => {
    const original = snapshotActionContext('entity_vote_buttons', 'claim', claim, scope);
    const replayed = withActionContext(original, () => snapshotActionContext('entity_vote_buttons', 'claim', claim));
    expect(replayed).toMatchObject({ lobby_id: lobby, room_vote_id: 'vote-1' });
  });
});
