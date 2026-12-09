/** Whether `/lens/publish` exists on this deployment. Off unless the env turns it on. */
export const lensPublishEnabled = () => process.env.NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED === 'true';

/** The Geo Lens window drops the app's navbar and sidebars. */
export const isLensWindowPath = (pathname: string | null) => /^\/lens\/publish\/?$/.test(pathname ?? '');
