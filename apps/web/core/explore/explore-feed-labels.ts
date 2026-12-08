import type { ExplorePageSort } from './explore-feed-params';
import type { ExploreTime } from './fetch-explore-feed';

/** The sort names every Explore sort control shows: the feed's own row and the top bar's menu. */
export const EXPLORE_SORT_LABELS: Record<ExplorePageSort, string> = {
  'for-you': 'For you',
  best: 'Best',
  new: 'New',
  top: 'Top',
};

/** Top's ranges, in menu order. */
export const EXPLORE_TIME_OPTIONS: readonly { value: ExploreTime; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'Last month' },
  { value: 'year', label: 'Last year' },
  { value: 'all', label: 'All time' },
];
