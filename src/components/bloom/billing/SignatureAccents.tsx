/**
 * Bloom Signature accents for the subscription page (presentation only). The palette is taken
 * from the owner's arch pattern (`public/billing/bloom-signature-pattern.webp`), which the page
 * shows as delivered; these small arch marks repeat its shape beside headings and list items.
 */
export const SIGNATURE_PALETTE = {
  moss: "#33421c",
  lime: "#8eaa28",
  orange: "#ec7134",
  plum: "#603b81",
  violet: "#8466a8",
  lilac: "#c4abd3",
} as const;

/** The owner's scalloped-arch pattern, used as delivered (only cropped by object-fit). */
export const SIGNATURE_PATTERN = "/billing/bloom-signature-pattern.webp";

/** One arch (semicircle on a short body), the motif of the pattern. */
export function ArchMark({ color, className }: { color: string; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" className={className}>
      <path d="M1 8A7 7 0 0 1 15 8V15H1Z" fill={color} />
    </svg>
  );
}
