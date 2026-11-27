import { useState } from "react";

interface ClubImageProps {
  src?: string | null;
  brand: string;
  name: string;
  typeLabel: string;
  className?: string;
}

/**
 * Product photo with a typographic fallback. Clubs without a verified photo
 * show the brand and club type instead of a stand-in picture.
 */
export default function ClubImage({ src, brand, name, typeLabel, className = "" }: ClubImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showPhoto = Boolean(src) && failedSrc !== src;

  return (
    <div className={`club-photo ${showPhoto ? "" : "is-empty"} ${className}`.trim()}>
      {showPhoto ? (
        <img
          src={src as string}
          alt={`${brand} ${name}`}
          loading="lazy"
          onError={() => setFailedSrc(src as string)}
        />
      ) : (
        <div className="club-photo-fallback" aria-hidden="true">
          <span className="club-photo-brand">{brand}</span>
          <span className="club-photo-type">{typeLabel}</span>
        </div>
      )}
    </div>
  );
}
