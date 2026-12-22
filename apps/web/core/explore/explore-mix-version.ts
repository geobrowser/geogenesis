/**
 * GEO-3964. Suffix on every inserted text card's `ranking.version` (`<feed version>+mix.1`), and
 * appended at emit time to a debate whose Explore page carried text cards. Its own module so the card
 * chrome can read it without importing the server-side inserts fetch.
 */
export const EXPLORE_MIX_VERSION = 'mix.1';
