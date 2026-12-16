import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { linkedDebateCard } from '~/core/debates/server/debate-link-metadata';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { uuidToHex } from '~/core/id/normalize';

/**
 * The share image of the app the debates build replaced, `/og/<debateId>`, still in posted link
 * previews: the debate's image here, or the app's own when the debate can't be found in time.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!IS_DEBATES_APP) return new Response(null, { status: 404 });
  const { id } = await params;
  const card = IdUtils.isValid(id) ? await linkedDebateCard(uuidToHex(id)) : null;
  return new Response(null, {
    status: 307,
    headers: {
      location: new URL(card?.imagePath ?? '/opengraph-image', request.url).toString(),
      // A miss may be a slow lookup, so it is not kept long.
      'cache-control': card ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=60, s-maxage=300',
    },
  });
}
