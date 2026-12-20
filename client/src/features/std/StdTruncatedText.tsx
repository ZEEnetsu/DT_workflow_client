/** Keeps identity cells within their fixed width while exposing the full value to pointer and keyboard users. */
export function StdTruncatedText({ text, kind }: { text: string; kind: 'model' | 'description' | 'description-compact' | 'short' | 'remarks' }) {
  return <span className="group/identity relative block w-fit max-w-full" tabIndex={0} aria-label={text} title={text}>
    <span className={`block overflow-hidden text-ellipsis whitespace-nowrap ${kind === 'model' ? 'w-[150px] max-[900px]:w-[170px]' : kind === 'short' ? 'w-[90px] max-[900px]:w-[66px]' : kind === 'remarks' ? 'w-[210px]' : kind === 'description-compact' ? 'w-[225px] max-[900px]:w-[170px]' : 'w-[225px] max-[900px]:w-[205px]'}`}>{text || '—'}</span>
    <span aria-hidden="true" data-export="skip" className="pointer-events-none absolute left-0 top-full z-30 hidden max-w-[min(420px,80vw)] rounded-md border border-line bg-surface px-2 py-1 text-small font-normal text-ink shadow-lg whitespace-normal break-words group-hover/identity:block group-focus-within/identity:block">{text}</span>
  </span>
}
