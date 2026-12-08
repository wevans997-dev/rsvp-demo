import { useState } from "react";
import type { Venue } from "../../shared/api";
import { INVITATION, withVenue } from "../../shared/event";
import { checkArtAccess } from "../api/client";
import { ART } from "../art.generated";

interface Source {
  url: string;
  width: number;
}

const srcSet = (sources: readonly Source[]) =>
  sources.map((s) => `${s.url} ${s.width}w`).join(", ");

/** Describes the poster for people who cannot see it. It names the venue, so it needs one. */
export const posterAlt = (venue: Venue) => withVenue(INVITATION.posterAlt, venue);

/** The poster on the reveal: the window's width on phones, capped at 680px above that. */
export const POSTER_SIZES = "(max-width: 680px) 100vw, 680px";

/**
 * How wide the square backdrop is drawn. It covers the window, so on an upright phone it is
 * as wide as the window is tall.
 */
export const BACKDROP_SIZES = "(max-width: 550px) 100vh, max(100vw, 100vh)";

interface ArtProps {
  /** Empty for decoration. Only the story reveal carries meaning. */
  alt: string;
  /** The `sizes` attribute, so the browser asks for the smallest file that fits. */
  sizes: string;
  /** Load first and at high priority. Only for the story reveal. */
  priority?: boolean;
  className?: string;
  onLoad?: () => void;
  onError?: () => void;
}

/**
 * The collage, from the private /art route. Only rendered on screens behind the event
 * password. If the request is refused, the visitor is sent back to the entrance.
 */
export function Art({ alt, sizes, priority = false, className = "", onLoad, onError }: ArtProps) {
  const art = ART.collage;
  const fallback = art.sources[art.fallback];
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <picture className={`art ${className}`}>
      <source type="image/avif" srcSet={srcSet(art.sources.avif)} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(art.sources.webp)} sizes={sizes} />
      <img
        src={fallback[0].url}
        srcSet={srcSet(fallback)}
        sizes={sizes}
        width={art.width}
        height={art.height}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        onLoad={onLoad}
        onError={(event) => {
          const img = event.currentTarget;
          // Never leave a broken-image icon; the page's plum surface stands in.
          setFailed(true);
          onError?.();
          void checkArtAccess(img.currentSrc || img.src);
        }}
      />
    </picture>
  );
}
