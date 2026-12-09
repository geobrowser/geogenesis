/**
 * The Explore redesign's reaction-row glyphs (GEO-3963), copied from the prototype's
 * `assets/native/share.svg` (a curved forward arrow) and `comment.svg` (a rounded speech bubble).
 * Today's square bubble and upload arrow (`./icons`) stay on the default look.
 *
 * They draw in `currentColor` at their 20px viewBox; the row sizes them (20px, 18px on phones).
 */
export function ExploreShareGlyph() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" data-explore-glyph="share">
      <path
        d="M11.1104 3.33199L18.1949 9.68987C18.3794 9.85545 18.3794 10.1445 18.1949 10.3101L11.1104 16.668C10.8421 16.9087 10.4154 16.7183 10.4154 16.3579V12.9166C3.33211 12.9166 2.70711 14.375 1.45711 16.875C1.45711 9.79164 3.33211 7.08331 10.4154 7.08331V3.64209C10.4154 3.28164 10.8421 3.09124 11.1104 3.33199Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ExploreCommentGlyph() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" data-explore-glyph="comment">
      <path
        d="M10 16.875C14.9653 16.875 18.125 14.2969 18.125 10C18.125 5.70312 14.9653 3.125 10 3.125C5.03472 3.125 1.875 5.70312 1.875 10C1.875 11.114 2.64212 13.0046 2.76208 13.2935C2.77285 13.3194 2.78351 13.3431 2.79317 13.3694C2.87574 13.5947 3.21435 14.7939 1.875 16.569C3.68056 17.4284 5.59805 16.0156 5.59805 16.0156C6.92469 16.7164 8.5032 16.875 10 16.875Z"
        stroke="currentColor"
        strokeWidth="1.30718"
        strokeLinecap="square"
        strokeLinejoin="round"
      />
    </svg>
  );
}
