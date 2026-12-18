/**
 * Shared consumer Space App UI kit (`core/templates/space-app`).
 *
 * Client-safe building blocks reused across bespoke Space apps (Travel, and future vertical
 * spaces like Film, Music, Food, Art, History, Science, Nature). Server-only helpers like
 * `SpaceSocialHeader` (`./space-social-header`) are imported directly from Server Components so
 * client bundles never pull `next/headers`.
 */

export {
  OverlayCheckIcon,
  OverlayIconButton,
  OverlayMapPinIcon,
  OverlayPlusIcon,
  OverlayShareIcon,
  SpaceMediaPhoto,
  type OverlayIconButtonProps,
  type SpaceMediaPhotoProps,
} from './overlay-icon-button';
export { TOUCH_HIT_AREA, TOUCH_SCROLL_ROOM } from './touch-target';
export { SpaceAppHeader, type SpaceAppHeaderProps, type SpaceAppTab } from './space-app-header';
export {
  createSpaceCollectionStore,
  type SpaceCollection,
  type SpaceCollectionItemBase,
  type SpaceCollectionStore,
} from './space-collections-store';
export {
  EntityDetailBreadcrumbs,
  EntityDetailHero,
  EntityFactCard,
  EntityProvenanceBar,
  type EntityBreadcrumbCrumb,
  type EntityDetailBadge,
  type EntityKeyFact,
  type EntityProvenanceSource,
  type EntityTypeTag,
} from './space-entity-detail';
export {
  SPACE_GALLERY_GRID,
  SpaceGallerySkeleton,
  SpaceGridSkeleton,
  SpaceMapSkeleton,
  SpaceLayoutToggle,
  SpacePillRow,
  SpaceToast,
  type SpacePillOption,
  type SpaceViewLayout,
} from './space-filter-controls';
export { SpaceLoadError } from './space-load-error';
export { SpaceHorizontalGallery, type SpaceHorizontalGalleryProps } from './space-horizontal-gallery';
export {
  SpaceCompactTile,
  SpaceEmptyFilterState,
  SpaceMediaCard,
  SpaceMediaListRow,
  type SpaceCompactTileProps,
  type SpaceMediaCardProps,
  type SpaceMediaListRowProps,
} from './space-media-cards';
export {
  SpaceShareButton,
  SpaceShareDialog,
  SpaceShareListener,
  type SpaceShareButtonProps,
  type SpaceShareMethod,
  type SpaceSharePayload,
} from './space-share-dialog';
