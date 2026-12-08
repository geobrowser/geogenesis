/**
 * The debates app on the web has no font of its own: its text is React Native Web's system stack, and
 * its claim title is Helvetica Neue (`claimTitleLayout.web.ts`). The app look takes the same, over
 * Geo's Calibre, so the meta row, the vote pills and the results read as they do there. The Explore
 * redesign's card frame (`ExploreCardShell`, GEO-3963) uses it too.
 *
 * Its own module so the frame can share it without importing the footer and everything behind it.
 */
export const APP_FONT_CLASS_NAME =
  "[font-family:-apple-system,BlinkMacSystemFont,'Segoe_UI',Roboto,Helvetica,Arial,sans-serif]";
