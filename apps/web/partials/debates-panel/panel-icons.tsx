import * as React from 'react';

/**
 * The browser app's nav icons, as it draws them: its `assets/icons` files, and the shapes its
 * `symbol:` names resolve to (bookmark, person, search).
 */
type IconProps = { size: number };

function Icon({ size, viewBox = '0 0 24 24', children }: IconProps & { viewBox?: string; children: React.ReactNode }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox={viewBox} fill="none" className="shrink-0">
      {children}
    </svg>
  );
}

function Stroke({ d }: { d: string }) {
  return <path d={d} stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" />;
}

export function ExploreIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox="0 0 16 16">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M8 0.5A7.5 7.5 0 1 0 8 15.5A7.5 7.5 0 1 0 8 0.5Z M8 1A7 7 0 1 0 8 15A7 7 0 1 0 8 1Z"
      />
      <path
        fill="currentColor"
        d="M9.46405 9.29391C9.43964 9.34375 9.39934 9.38405 9.3495 9.40846L4.38633 11.8395C4.17244 11.9443 3.94709 11.719 4.05183 11.505L6.51965 6.46492C6.51979 6.46464 6.52017 6.46457 6.52039 6.4648C6.52053 6.46494 6.52074 6.46497 6.52092 6.46489L11.5599 3.99701C11.7738 3.89225 11.9992 4.11759 11.8944 4.33149L9.46405 9.29391Z"
      />
    </Icon>
  );
}

export function CollectionsIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <Stroke d="M7 3h10a1 1 0 0 1 1 1v17l-6-5-6 5V4a1 1 0 0 1 1-1Z" />
    </Icon>
  );
}

export function BountiesIcon({ size }: IconProps) {
  return (
    <Icon size={size} viewBox="-2.5 -2.5 21 21">
      <g stroke="currentColor" strokeWidth={0.9}>
        <rect x="0.5" y="0.5" width="6" height="8" rx="2.5" />
        <rect x="9.5" y="7.5" width="6" height="8" rx="2.5" />
        <rect x="9.5" y="0.5" width="6" height="4" rx="2" />
        <rect x="0.5" y="11.5" width="6" height="4" rx="2" />
      </g>
    </Icon>
  );
}

export function CuratorsIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <Stroke d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6 19v-1a6 4 0 0 1 12 0v1" />
    </Icon>
  );
}

export function DebatesIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M4 4h10a2 2 0 0 1 2 2v1h-2V6H4v6h2v2.2l2.6-2.2H10v2H9.3L5.6 16.2A1 1 0 0 1 4 15.4V14a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm6 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2v1.4a1 1 0 0 1-1.6.8L15.7 18H12a2 2 0 0 1-2-2v-6Zm2 0v6h4.4l2.6 2.2V16H20v-6h-8Z"
      />
    </Icon>
  );
}

export function SearchIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <Stroke d="M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1 5 6 6" />
    </Icon>
  );
}

// The two below are ours, drawn to match: the browser app has neither item.

/** Find a debate: two people facing each other's side. */
export function FindDebateIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <Stroke d="M10.5 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM19.5 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM2.5 19v-1a5 4 0 0 1 9.5-1.7M12 16.300a5 4 0 0 1 9.500 1.700v1" />
    </Icon>
  );
}

/** Lobbies: an open door. */
export function LobbiesIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <Stroke d="M3 20h3M18 20h3M6 20V5a1 1 0 0 1 1-1h6M18 20V5a1 1 0 0 0-1-1h-4M13 4v16l-7-1.500M10 12v.01" />
    </Icon>
  );
}

/** The browser app's brand mark, 18x21 in its 17x20 box. */
export function BrandMark() {
  return (
    <svg aria-hidden width={18} height={21} viewBox="1.5 0 17 20" fill="none" className="shrink-0">
      <path
        fill="currentColor"
        d="M14.3558 14.5685C14.5064 14.824 14.4369 15.1543 14.1838 15.3089C12.9706 16.0499 11.5349 16.4784 9.99619 16.4784C8.46312 16.4784 7.0323 16.053 5.82196 15.3171C5.56819 15.1628 5.49827 14.832 5.64911 14.5761L9.51384 8.02041C9.73427 7.6465 10.2751 7.6465 10.4955 8.02041L14.3558 14.5685ZM4.94964 16.9532C4.66671 16.787 4.29709 16.8695 4.13047 17.1522L2.95809 19.1408C2.73416 19.5207 3.00801 20 3.44895 20H16.5604C17.0014 20 17.2752 19.5207 17.0513 19.1408L15.8745 17.1447C15.7077 16.8618 15.3376 16.7795 15.0546 16.9462C13.5791 17.8155 11.8478 18.3159 9.99619 18.3159C8.14957 18.3159 6.4226 17.8182 4.94964 16.9532Z"
      />
      <circle cx="9.99613" cy="8.49619" r="7.4278" stroke="currentColor" strokeWidth="2.13675" />
    </svg>
  );
}
