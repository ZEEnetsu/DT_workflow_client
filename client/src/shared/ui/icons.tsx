import type { JSX, SVGProps } from 'react'

/**
 * The app's icons: the mockup's set (`artifacts/redesign/components.html`), drawn on a 16px grid with a 1.6 line and
 * round ends. Use them as `<I.search size={16} />`, or pass `I.search` where a component asks for an icon.
 * A new icon is drawn in the same style and added here; nothing else in the app draws its own.
 */
export interface IconProps extends SVGProps<SVGSVGElement> {
  /** Width and height; 16 unless the place needs larger. */
  size?: number | string
}
export type IconType = (props: IconProps) => JSX.Element

function icon(name: string, body: string): IconType {
  const Icon = ({ size = 16, strokeWidth = 1.6, className, ...props }: IconProps) => {
    const named = !!(props['aria-label'] || props['aria-labelledby'])
    return <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden={named ? undefined : true} focusable="false" data-icon={name} className={className ? `ui-i ${className}` : 'ui-i'} {...props}
      dangerouslySetInnerHTML={{ __html: body }} />
  }
  Icon.displayName = `I.${name}`
  return Icon
}

export const I = {
  search: icon('search', '<circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14 14"/>'),
  plus: icon('plus', '<path d="M8 3v10M3 8h10"/>'),
  minus: icon('minus', '<path d="M3 8h10"/>'),
  check: icon('check', '<path d="M3.2 8.4l3.2 3.2 6.4-7"/>'),
  x: icon('x', '<path d="M4 4l8 8M12 4l-8 8"/>'),
  down: icon('down', '<path d="M4 6l4 4 4-4"/>'),
  left: icon('left', '<path d="M10 4L6 8l4 4"/>'),
  right: icon('right', '<path d="M6 4l4 4-4 4"/>'),
  updown: icon('updown', '<path d="M5 6l3-3 3 3M5 10l3 3 3-3"/>'),
  sort: icon('sort', '<path d="M8 3v10M4.5 6.5L8 3l3.5 3.5"/>'),
  more: icon('more', '<path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.4"/>'),
  cal: icon('cal', '<rect x="2.5" y="3.5" width="11" height="10" rx="1.6"/><path d="M2.5 6.8h11M5.5 2v2.5M10.5 2v2.5"/>'),
  clock: icon('clock', '<circle cx="8" cy="8" r="5.8"/><path d="M8 4.8V8l2.2 1.6"/>'),
  filter: icon('filter', '<path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/>'),
  get: icon('get', '<path d="M8 2.5v7.5M5 7.2L8 10.2l3-3M2.8 13.3h10.4"/>'),
  up: icon('up', '<path d="M8 10.5V3M5 5.8L8 2.8l3 3M2.8 13.3h10.4"/>'),
  edit: icon('edit', '<path d="M3 13l.6-2.8L10.8 3l2.2 2.2-7.2 7.2zM9.4 4.4l2.2 2.2"/>'),
  trash: icon('trash', '<path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4"/>'),
  copy: icon('copy', '<rect x="5.5" y="5.5" width="8" height="8" rx="1.4"/><path d="M10.5 5.5V3.6a1.1 1.1 0 0 0-1.1-1.1H3.6a1.1 1.1 0 0 0-1.1 1.1v5.8a1.1 1.1 0 0 0 1.1 1.1h1.9"/>'),
  eye: icon('eye', '<path d="M1.6 8S4 3.8 8 3.8 14.4 8 14.4 8 12 12.2 8 12.2 1.6 8 1.6 8z"/><circle cx="8" cy="8" r="1.9"/>'),
  lock: icon('lock', '<rect x="3.5" y="7" width="9" height="6.5" rx="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  file: icon('file', '<path d="M4 1.8h5l3 3v9.4H4zM9 1.8v3h3"/>'),
  photo: icon('photo', '<rect x="2" y="3" width="12" height="10" rx="1.6"/><circle cx="5.6" cy="6.4" r="1.2"/><path d="M2.5 12l3.7-3.4 2.3 2 2.2-2.2 3 2.8"/>'),
  send: icon('send', '<path d="M14 2L7.2 8.8M14 2l-4.3 12-2.5-5.2L2 6.3z"/>'),
  back: icon('back', '<path d="M6 3L2.5 6.5 6 10M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7"/>'),
  history: icon('history', '<path d="M2.8 8a5.2 5.2 0 1 0 1.7-3.9L2.8 5.7M2.6 2.6v3.2h3.2M8 5.2V8l1.9 1.3"/>'),
  move: icon('move', '<path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5"/>'),
  bell: icon('bell', '<path d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.3H2.8zM6.7 14h2.6"/>'),
  home: icon('home', '<path d="M2.5 2.5h4.6v6H2.5zM8.9 2.5h4.6v3.4H8.9zM8.9 7.7h4.6v5.8H8.9zM2.5 10.3h4.6v3.2H2.5z"/>'),
  plan: icon('plan', '<path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h7"/>'),
  quote: icon('quote', '<path d="M3 2.5h10v8H8l-3 3v-3H3z"/>'),
  cart: icon('cart', '<path d="M4 2h8v12l-2-1.3L8 14l-2-1.3L4 14zM6.2 5.5h3.6M6.2 8.3h3.6"/>'),
  truck: icon('truck', '<path d="M1.5 4h8v7h-8zM9.5 6.5h2.7l2.3 2.3V11h-5"/><circle cx="4.5" cy="12" r="1.3"/><circle cx="11.5" cy="12" r="1.3"/>'),
  cog: icon('cog', '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6L5 5M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/>'),
  part: icon('part', '<path d="M8 1.8l5.4 3.1v6.2L8 14.2l-5.4-3.1V4.9z"/><circle cx="8" cy="8" r="2"/>'),
  /** A new part: the part with a plus beside it. */
  partAdd: icon('partAdd', '<path d="M6.5 1.6l4.3 2.5v5L6.5 11.6l-4.3-2.5v-5z"/><circle cx="6.5" cy="6.6" r="1.6"/><path d="M12.6 10.2v4.6M10.3 12.5h4.6"/>'),
  shop: icon('shop', '<path d="M2.5 13.5v-7L8 2.5l5.5 4v7zM6.3 13.5V9.7h3.4v3.8"/>'),
  bars: icon('bars', '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>'),
  fold: icon('fold', '<rect x="2.5" y="3" width="11" height="10" rx="1.6"/><path d="M6.3 3v10"/>'),
  flow: icon('flow', '<path d="M2.5 4h6M5 8h6M7.5 12h6"/>'),
  sheet: icon('sheet', '<rect x="2.5" y="3" width="11" height="10" rx="1.4"/><path d="M2.5 6.5h11M6.5 6.5V13"/>'),
  moon: icon('moon', '<path d="M13.4 9.7A5.8 5.8 0 0 1 6.3 2.6a5.8 5.8 0 1 0 7.1 7.1z"/>'),
  rows: icon('rows', '<path d="M2.5 3h11M2.5 6.3h11M2.5 9.7h11M2.5 13h11"/>'),
  sound: icon('sound', '<path d="M2.5 6.2v3.6H5l3.2 2.7v-9L5 6.2zM10.6 5.8a3.2 3.2 0 0 1 0 4.4M12.4 4a5.8 5.8 0 0 1 0 8"/>'),
  sun: icon('sun', '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>'),
  out: icon('out', '<path d="M9.5 3H3.5v10h6M7 8h7M11.5 5.5L14 8l-2.5 2.5"/>'),
  phone: icon('phone', '<path d="M3 2.5h2.8l1.2 3-1.6 1.2a8 8 0 0 0 3.9 3.9l1.2-1.6 3 1.2V13A1.5 1.5 0 0 1 12 14.3 10.3 10.3 0 0 1 1.7 4 1.5 1.5 0 0 1 3 2.5z"/>'),
  mail: icon('mail', '<rect x="2" y="3.5" width="12" height="9" rx="1.4"/><path d="M2.5 4.5L8 8.8l5.5-4.3"/>'),
  turn: icon('turn', '<path d="M13 5.5A5.4 5.4 0 1 0 13.4 9M13.2 2.4v3.3H9.9"/>'),
  fit: icon('fit', '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>'),
  key: icon('key', '<circle cx="5.5" cy="10.5" r="3"/><path d="M7.7 8.3L13.5 2.5M11 5l2 2"/>'),
  user: icon('user', '<circle cx="8" cy="5.3" r="2.7"/><path d="M2.8 13.5c.6-2.6 2.6-4 5.2-4s4.6 1.4 5.2 4"/>'),
  sortDown: icon('sortDown', '<path d="M8 13V3M4.5 9.5L8 13l3.5-3.5"/>'),
  moveLeft: icon('moveLeft', '<path d="M13 8H3M6.5 4.5L3 8l3.5 3.5"/>'),
  open: icon('open', '<path d="M5 11l6.3-6.3M6.2 4.5h5.3v5.3"/>'),
  collapse: icon('collapse', '<path d="M5 2.8l3 3 3-3M5 13.2l3-3 3 3"/>'),
  moreV: icon('moreV', '<path d="M8 3.5h.01M8 8h.01M8 12.5h.01" stroke-width="2.4"/>'),
  grip: icon('grip', '<path d="M6 3.5h.01M10 3.5h.01M6 8h.01M10 8h.01M6 12.5h.01M10 12.5h.01" stroke-width="2.4"/>'),
  circle: icon('circle', '<circle cx="8" cy="8" r="5.8"/>'),
  okCircle: icon('okCircle', '<circle cx="8" cy="8" r="5.8"/><path d="M5.4 8.2l1.8 1.8 3.4-3.7"/>'),
  alert: icon('alert', '<circle cx="8" cy="8" r="5.8"/><path d="M8 4.9v3.5M8 11.1h.01"/>'),
  info: icon('info', '<circle cx="8" cy="8" r="5.8"/><path d="M8 7.4v3.7M8 4.9h.01"/>'),
  help: icon('help', '<circle cx="8" cy="8" r="5.8"/><path d="M6.2 6.3a1.9 1.9 0 0 1 3.7.6c0 1.3-1.9 1.6-1.9 2.7M8 11.3h.01"/>'),
  ban: icon('ban', '<circle cx="8" cy="8" r="5.8"/><path d="M3.9 3.9l8.2 8.2"/>'),
  warn: icon('warn', '<path d="M7 2.8a1.15 1.15 0 0 1 2 0l5 8.8a1.15 1.15 0 0 1-1 1.7H3a1.15 1.15 0 0 1-1-1.7zM8 6.4v2.9M8 11.3h.01"/>'),
  spin: icon('spin', '<path d="M8 2.2a5.8 5.8 0 1 0 5.8 5.8"/>'),
  pause: icon('pause', '<path d="M5.8 3.5v9M10.2 3.5v9"/>'),
  play: icon('play', '<path d="M5 3.2v9.6L12.6 8z"/>'),
  skip: icon('skip', '<path d="M3.8 3.4v9.2L10.5 8zM12.2 3.4v9.2"/>'),
  save: icon('save', '<path d="M3 2.5h8l2.5 2.5v8.5H3zM5.5 2.5v3h4.5v-3M5 13.5V9.3h6v4.2"/>'),
  clip: icon('clip', '<path d="M13.2 7.4l-5.4 5.4a3.2 3.2 0 0 1-4.6-4.6L8.8 2.6a2.1 2.1 0 0 1 3 3L6.3 11.1a1 1 0 0 1-1.5-1.5l5-5"/>'),
  clipboard: icon('clipboard', '<rect x="3" y="3" width="10" height="11" rx="1.4"/><path d="M6 1.8h4v2.6H6zM5.6 8h4.8M5.6 10.8h3.2"/>'),
  columns: icon('columns', '<rect x="2.5" y="2.5" width="11" height="11" rx="1.4"/><path d="M6.2 2.5v11M9.8 2.5v11"/>'),
  grid: icon('grid', '<rect x="2.5" y="2.5" width="11" height="11" rx="1.4"/><path d="M2.5 6.2h11M2.5 9.8h11M6.2 2.5v11M9.8 2.5v11"/>'),
  gantt: icon('gantt', '<path d="M2.5 2.5v11h11M5 5h4.5M7 8h5M5.5 11h3.5"/>'),
  layers: icon('layers', '<path d="M8 2l6 3.2L8 8.4 2 5.2zM2 8l6 3.2L14 8M2 10.8L8 14l6-3.2"/>'),
  box: icon('box', '<path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8zM2.5 4.8L8 7.8l5.5-3M8 7.8v6.4"/>'),
  factory: icon('factory', '<path d="M1.8 13.5V6.8l3.6 2.2V6.8L9 9V2.5h3.6v11z"/>'),
  tool: icon('tool', '<path d="M10.2 2.4a3.4 3.4 0 0 0-3.6 4.6L2.6 11a1.3 1.3 0 0 0 1.9 1.9l4-4a3.4 3.4 0 0 0 4.6-3.6l-2 2-1.9-.5-.5-1.9z"/>'),
  users: icon('users', '<circle cx="6" cy="5.4" r="2.4"/><path d="M1.8 13.2c.5-2.3 2.1-3.6 4.2-3.6s3.7 1.3 4.2 3.6M10.4 3.2a2.4 2.4 0 0 1 0 4.4M11.8 9.8c1.2.5 2 1.7 2.4 3.4"/>'),
  device: icon('device', '<rect x="1.5" y="2.8" width="8.5" height="7" rx="1.2"/><path d="M3.8 13h4M5.8 9.8V13"/><rect x="11" y="5.8" width="3.5" height="7.7" rx="1"/>'),
  pin: icon('pin', '<path d="M8 14.2s4.6-4.3 4.6-7.6a4.6 4.6 0 0 0-9.2 0c0 3.3 4.6 7.6 4.6 7.6z"/><circle cx="8" cy="6.6" r="1.7"/>'),
  eyeOff: icon('eyeOff', '<path d="M2.5 2.5l11 11M6.6 4a6.6 6.6 0 0 1 1.4-.2c4 0 6.4 4.2 6.4 4.2a11 11 0 0 1-1.7 2.2M10.6 11.5A6 6 0 0 1 8 12.2C4 12.2 1.6 8 1.6 8a10.6 10.6 0 0 1 2.7-3.1M6.6 6.7a1.9 1.9 0 0 0 2.7 2.7"/>'),
  mute: icon('mute', '<path d="M2.5 6.2v3.6H5l3.2 2.7v-9L5 6.2zM10.8 6.2l3.4 3.6M14.2 6.2l-3.4 3.6"/>'),
  call: icon('call', '<path d="M2.5 6.3v3.4h2.2l6.3 3.3V3L4.7 6.3zM4.7 9.7l.9 3.8h1.8l-.8-3.6M13.2 6.4v3.2"/>'),
  shield: icon('shield', '<path d="M8 1.8l5 2v4.1c0 3-2.1 5.3-5 6.3-2.9-1-5-3.3-5-6.3V3.8z"/>'),
  shieldOk: icon('shieldOk', '<path d="M8 1.8l5 2v4.1c0 3-2.1 5.3-5 6.3-2.9-1-5-3.3-5-6.3V3.8zM5.8 8l1.6 1.6 3-3.2"/>'),
  award: icon('award', '<circle cx="8" cy="6" r="3.8"/><path d="M5.6 9l-1.1 5L8 12.4l3.5 1.6-1.1-5"/>'),
  stamp: icon('stamp', '<path d="M6.3 2.5h3.4v3.4l2 1.7v2.2H4.3V7.6l2-1.7zM3 13.3h10"/>'),
  thumb: icon('thumb', '<path d="M5 7.2l2.6-5c1 0 1.8.9 1.6 2L8.8 6.7h3.8a1.3 1.3 0 0 1 1.3 1.6L12.8 13a1.5 1.5 0 0 1-1.4 1.1H5zM2.2 7.2H5v6.9H2.2z"/>'),
  hand: icon('hand', '<path d="M5.6 8.2V4a1 1 0 0 1 2 0v3.6M7.6 7.4V2.9a1 1 0 0 1 2 0v4.5M9.6 7.4V4.1a1 1 0 0 1 2 0v5.1a4.8 4.8 0 0 1-4.8 4.8 4.4 4.4 0 0 1-3.5-1.7l-1.6-2.2a1.05 1.05 0 0 1 1.6-1.3l1.6 1.6"/>'),
  zap: icon('zap', '<path d="M9.2 1.8L3.6 9h4.2l-1 5.2L12.4 7H8.2z"/>'),
  flag: icon('flag', '<path d="M4 14V2.6"/><path d="M4 2.6h8l-2.4 3.3L12 9.2H4z" fill="currentColor"/>'),
  rupee: icon('rupee', '<path d="M4.5 2.8h7M4.5 5.8h7M6.5 2.8c3.4 0 3.4 6 0 6H4.5l5.2 4.6"/>'),
} satisfies Record<string, IconType>
