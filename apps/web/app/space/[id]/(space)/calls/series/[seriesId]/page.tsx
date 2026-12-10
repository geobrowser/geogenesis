import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { notFound } from 'next/navigation';

import { EntityPageContentContainer } from '~/partials/entity-page/entity-page-content-container';
import { CallSeriesPage } from '~/partials/space-calls/call-series-page';

interface Props {
  params: Promise<{ id: string; seriesId: string }>;
}

/** A call series' page in its space (GEO-3885). Its reads are geo-chat's and run client-side. */
export default async function SpaceCallSeries(props: Props) {
  const { id, seriesId } = await props.params;
  if (!IdUtils.isValid(id) || !IdUtils.isValid(seriesId)) notFound();

  return (
    <EntityPageContentContainer>
      <CallSeriesPage spaceId={id} seriesId={seriesId} />
    </EntityPageContentContainer>
  );
}
