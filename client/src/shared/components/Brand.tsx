import { useId } from 'react'
import { tw } from '../styles/classes'

// The chevron's two pieces, from public/favicon-chevron.svg: the long rising stroke and the arrow head.
const STROKE = 'M230.48 72.21A6 6 0 0 1 240.81 72.46L289.53 159.9L115.05 439.79A6 6 0 0 1 104.72 439.54L57.72 355.19A6 6 0 0 1 57.87 349.1Z'
const HEAD = 'M287.53 162.83L399.68 162.83A6 6 0 0 1 404.92 165.91L454.28 254.48A6 6 0 0 1 454.13 260.58L396.53 352.97A6 6 0 0 1 391.44 355.8L292.45 355.8A6 6 0 0 1 287.36 346.62L339.65 262.74A6 6 0 0 0 339.8 256.64Z'

/** Denso Tech chevron in the electric-blue gradient. The head carries `chevron-head` so a parent can animate it. */
export function ChevronMark({ className }: { className?: string }) {
  const id = `chevron-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="40" y1="40" x2="472" y2="472" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--brand-electric)" />
          <stop offset="1" stopColor="var(--brand-deep)" />
        </linearGradient>
      </defs>
      <g transform="translate(256 256) scale(1.2) translate(-256 -256)" fill={`url(#${id})`}>
        <path d={STROKE} />
        <path className="chevron-head" d={HEAD} />
      </g>
    </svg>
  )
}

/** Nameplate lockup: chevron, DENSO TECH, a thin rule and the spaced WORKFLOW tagline. */
export function BrandLockup({ variant = 'sidebar' }: { variant?: 'sidebar' | 'hero' }) {
  const hero = variant === 'hero'
  return (
    <>
      <span className={tw(hero ? 'brand-plate' : 'brand-chevron')}><ChevronMark /></span>
      <span className={tw(hero ? 'brand-text-hero' : 'brand-text')}>
        <strong className={tw(hero ? 'brand-name-hero' : 'brand-name')}>DENSO TECH</strong>
        <span className={tw(hero ? 'brand-rule-hero' : 'brand-rule')} aria-hidden="true" />
        <small className={tw(hero ? 'brand-tagline-hero' : 'brand-tagline')}>WORKFLOW</small>
      </span>
    </>
  )
}
