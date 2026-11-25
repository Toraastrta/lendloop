/** Listing photo, or a neutral placeholder with the category's initial. */
export function ToolPhoto({ url, name, category, className = "" }: { url: string | null | undefined; name: string; category: string; className?: string }) {
  if (url) {
    // Convex storage URLs are dynamic, so a plain <img> rather than next/image
    // (which would need the deployment host in next.config).
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={`Photo of ${name}`} className={`bg-stone-100 object-cover ${className}`} loading="lazy" />;
  }
  return (
    <div aria-hidden className={`flex items-center justify-center bg-stone-100 text-stone-400 ${className}`}>
      <span className="text-center text-xs font-medium uppercase tracking-wide">{category}</span>
    </div>
  );
}
