/** Simple line icons, one per category (24×24, stroke = currentColor). */
const ICONS: Record<string, React.ReactNode> = {
  // drill: body, bit, handle
  "Power tools": (
    <>
      <rect x="3" y="6" width="12" height="6" rx="1.5" />
      <path d="M15 9h6" />
      <path d="M7 12l-1 8h4l1-8" />
    </>
  ),
  // hammer: head and handle
  "Hand tools": (
    <>
      <path d="M4 5h9l3 3v2H4z" />
      <path d="M9 10v11" />
    </>
  ),
  // sprout
  Garden: (
    <>
      <path d="M12 21v-9" />
      <path d="M12 12c0-5 3-8 8-8 0 5-3 8-8 8z" />
      <path d="M12 15c0-3.5-2.5-6-7-6 0 3.5 2.5 6 7 6z" />
    </>
  ),
  // ladder: rails and rungs
  Ladders: (
    <>
      <path d="M7 3v18M17 3v18" />
      <path d="M7 7h10M7 12h10M7 17h10" />
    </>
  ),
  // bucket with a sparkle
  Cleaning: (
    <>
      <path d="M5 10h12l-1.5 10h-9z" />
      <path d="M7 10a4 4 0 0 1 8 0" />
      <path d="M19.5 3v4M17.5 5h4" />
    </>
  ),
  // box
  Other: (
    <>
      <path d="M3 8l9-5 9 5v8l-9 5-9-5z" />
      <path d="M3 8l9 5 9-5M12 13v8" />
    </>
  ),
};

export function CategoryIcon({ category, className = "" }: { category: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      {ICONS[category] ?? ICONS.Other}
    </svg>
  );
}

/** Listing photo, or the category's icon when there is none. */
export function ToolPhoto({
  url,
  name,
  category,
  className = "",
}: {
  url: string | null | undefined;
  name: string;
  category: string;
  className?: string;
}) {
  if (url) {
    // Convex storage URLs are dynamic, so a plain <img> rather than next/image
    // (which would need the deployment host in next.config).
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={`Photo of ${name}`} className={`bg-stone-100 object-cover ${className}`} loading="lazy" />;
  }
  return (
    <div aria-hidden className={`flex flex-col items-center justify-center gap-1 bg-emerald-50 text-emerald-700/70 ${className}`}>
      <CategoryIcon category={category} className="h-1/3 max-h-16 min-h-6 w-auto" />
    </div>
  );
}
