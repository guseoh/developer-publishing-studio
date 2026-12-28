/** 16px line icons, drawn on one grid so they sit together in a toolbar. */
const PATHS = {
  sidebar: "M2.5 3.5h11v9h-11zM6.5 3.500v9",
  search: "M7 11.500a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.500l3 3",
  plus: "M8 3.500v9M3.5 8h9",
  image: "M2.5 3.500h11v9h-11zM2.5 11l3.2-3.2 2.5 2.5 1.6-1.6 3.7 3.300M10.7 6.300h.01",
  split: "M2.5 3.500h11v9h-11zM9.5 3.500v9M11.5 6h.01M11.5 8h.01",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  refresh: "M12.9 6.500A5.2 5.2 0 1 0 13 9.700M13 3.300v3.200H9.8",
  external: "M9.5 2.800h3.700v3.700M13 3l-5.5 5.500M11.5 9.500v3.500h-8.500v-8.500h3.5",
  desktop: "M2 3.500h12v7.500h-12zM6 13.500h4M8 11v2.5",
  phone: "M5 2h6v12h-6zM7.5 12h1",
  chevron: "M5 6.500l3 3 3-3",
  close: "M4 4l8 8M12 4l-8 8",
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
