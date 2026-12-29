/** 16px line icons, drawn on one grid so they sit together in a toolbar. */
const PATHS = {
  sidebar: "M2.5 3.5h11v9h-11zM6.5 3.500v9",
  search: "M7 11.500a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.500l3 3",
  plus: "M8 3.500v9M3.5 8h9",
  image: "M2.5 3.500h11v9h-11zM2.5 11l3.2-3.2 2.5 2.5 1.6-1.6 3.7 3.300M10.7 6.300h.01",
  split: "M2.5 3.500h11v9h-11zM9.5 3.500v9M11.5 6h.01M11.5 8h.01",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  fold: "M5 2.500l3 3 3-3M5 13.500l3-3 3 3",
  unfold: "M5 5.500l3-3 3 3M5 10.500l3 3 3-3",
  chevron: "M5 6.500l3 3 3-3",
  close: "M4 4l8 8M12 4l-8 8",
  pin: "M5 2.5h6M6 2.5v4L4 9v1h8V9l-2-2.5v-4M8 10v4",
  sync: "M3 7a5 5 0 0 1 9-2l1 1M13 3v3h-3M13 9a5 5 0 0 1-9 2l-1-1M3 13v-3h3",
  outline: "M2 4h1M2 8h1M2 12h1M6 4h8M6 8h8M6 12h8",
  expand: "M2.5 6V2.5H6M10 2.5h3.5V6M2.5 10v3.5H6M10 13.5h3.5V10",
  shrink: "M2.5 6H6V2.5M10 2.5V6h3.5M2.5 10H6v3.5M10 13.5V10h3.5",
  wrap: "M2 4h12M2 8h9a2.5 2.5 0 0 1 0 5H7M9 11l-2 2 2 2M2 12h2",
  phone: "M4 2h8v12H4zM7 12h2",
  pending: "M8 2a6 6 0 1 1-6 6",
  alert: "M8 2.700l5.7 10.100h-11.400zM8 6.700v2.800M8 11.200h.01",
  check: "M3.5 8.500l3 3 6-6.5"
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={name === "more" ? 2 : 1.35} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The app's mark: the first letter of 글, with the cursor waiting after it. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="#0a5f70" />
      <path d="M15 20h21v9c0 9-4 14.5-11 18" fill="none" stroke="#fff" strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M49 16v32" fill="none" stroke="#7fe3f0" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}
