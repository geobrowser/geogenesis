import type { VercelConfig } from '@vercel/config/v1';

// A second frontend must not schedule a second copy of Genesis's publishing jobs.
// Enable only when ownership has been transferred off the previous deployment.
const runCronJobs =
  process.env.NEXT_PUBLIC_APP_VARIANT !== 'debates' || process.env.GEO_DEBATES_RUN_CRON_JOBS === 'true';

export const config: VercelConfig = {
  framework: 'nextjs',
  crons: runCronJobs
    ? [
        {
          path: '/api/debates/publish-sweep',
          schedule: '*/5 * * * *',
        },
        {
          // GEO-3593: calls onto the graph as Call Event entities, off the debate sweep's minute.
          path: '/api/space-calls/entities-sweep',
          schedule: '2-59/5 * * * *',
        },
        {
          // GEO-2870: debate claims onto the graph minutes after extraction, ahead of the debate.
          path: '/api/debates/publish-claims-sweep',
          schedule: '* * * * *',
        },
        {
          // GEO-3308: rebuild the shared Explore Fresh list so no visitor waits on the gaia query.
          path: '/api/explore/warm-fresh-list',
          schedule: '* * * * *',
        },
      ]
    : [],
};
