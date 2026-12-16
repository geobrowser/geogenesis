import * as React from 'react';

/** Small line icons for the space chat (GEO-3885), drawn in the current text colour. */
function Icon({ size = 16, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function SmileIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M5.6 9.6c.6.8 1.4 1.2 2.4 1.2s1.8-.4 2.4-1.2" />
      <path d="M6 6.4h.01M10 6.4h.01" strokeWidth="1.8" />
    </Icon>
  );
}

export function ReplyIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M6.5 4 2.75 7.5 6.5 11" />
      <path d="M3 7.5h6.25a4 4 0 0 1 4 4V12" />
    </Icon>
  );
}

export function PencilIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M10.5 2.75 13.25 5.5 5.5 13.25H2.75V10.5z" />
    </Icon>
  );
}

export function TrashIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4.25 4.25l.6 9h6.3l.6-9" />
    </Icon>
  );
}

export function CommentIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M2.75 3.25h10.5v7.5H7l-3 2.5v-2.5H2.75z" />
    </Icon>
  );
}

export function SendIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </Icon>
  );
}

export function PlayIcon({ size = 10 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 10 10" fill="currentColor">
      <path d="M2 1.2v7.6a.4.4 0 0 0 .6.35l6.3-3.8a.4.4 0 0 0 0-.7L2.6.85a.4.4 0 0 0-.6.35z" />
    </svg>
  );
}

export function VideoCallIcon({ size }: { size?: number }) {
  return (
    <Icon size={size}>
      <rect x="1.75" y="4" width="9" height="8" rx="1.5" />
      <path d="M10.75 7 14.25 4.75v6.5L10.75 9" />
    </Icon>
  );
}
