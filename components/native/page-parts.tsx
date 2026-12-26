// The site's own page furniture: the recipe's section, column, eyebrow and
// list classes. Every page of this site composes from these, so the rhythm
// (eyebrow → headline → lead → content) is identical on every route.
import type { ReactNode } from "react";
import { imageDerivatives } from "@/lib/images";

/** One planned page image: original or derived variants, caption and credit below. */
export function MediaFigure({
  src,
  alt,
  caption,
  attribution,
  className = "media-figure",
}: {
  src: string;
  alt: string;
  caption: string;
  attribution: string;
  className?: string;
}) {
  const derived = imageDerivatives(src);
  return (
    <figure className={className}>
      {derived ? (
        <picture>
          {derived.sources.map((source) => (
            <source key={source.type} type={source.type} srcSet={source.srcSet} />
          ))}
          <img src={src} alt={alt} width={derived.width} height={derived.height} loading="lazy" decoding="async" />
        </picture>
      ) : (
        <img src={src} alt={alt} loading="lazy" decoding="async" />
      )}
      <figcaption>
        {caption} <span className="media-figure__credit">{attribution}</span>
      </figcaption>
    </figure>
  );
}

export function Section({
  children,
  id,
  className = "",
  labelledBy,
}: {
  children: ReactNode;
  id?: string;
  className?: string;
  labelledBy?: string;
}) {
  return (
    <section
      className={`ss-section${className ? ` ${className}` : ""}`}
      id={id}
      aria-labelledby={labelledBy}
    >
      <div className="ss-container">{children}</div>
    </section>
  );
}

export function SectionHead({
  eyebrow,
  title,
  lead,
  id,
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  id?: string;
}) {
  return (
    <header className="ss-section__head">
      {eyebrow ? <p className="ss-eyebrow">{eyebrow}</p> : null}
      <h2 id={id}>{title}</h2>
      {lead ? <p className="ss-lead">{lead}</p> : null}
    </header>
  );
}

export function Grid({
  children,
  columns = 3,
  className = "",
}: {
  children: ReactNode;
  columns?: 2 | 3;
  className?: string;
}) {
  return <div className={`ss-grid${columns === 2 ? " ss-grid--2" : ""}${className ? ` ${className}` : ""}`}>{children}</div>;
}

/** A recipe point: an index, a title and its body. */
export function Point({
  index,
  title,
  children,
}: {
  index?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="ss-point">
      {index ? <span className="ss-point__index">{index}</span> : null}
      <div className="ss-point__body">
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}
