/** Joins class names, skipping empty ones. Not `cx`, so the Tailwind prettier plugin leaves its strings alone. */
export const cls = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
