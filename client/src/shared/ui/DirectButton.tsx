import { useRef, type ComponentProps, type CSSProperties, type MouseEvent } from 'react'

/** Stars: left %, top %, size px, delay s. They sit behind the label and twinkle out of step. */
const STARS: [number, number, number, number][] = [[6, 26, 5, 0], [16, 76, 3, 1.3], [28, 18, 3, 2.5], [40, 84, 4, .7], [52, 14, 3, 1.9], [63, 80, 5, 2.9], [75, 22, 4, .4], [85, 74, 3, 1.6], [93, 30, 5, 2.2], [97, 82, 3, 1], [11, 52, 3, 2.7], [34, 62, 2, .2], [47, 33, 3, 3.1], [69, 47, 2, 1.1], [81, 9, 4, 2]]
const SPARKS = Array.from({ length: 10 }, (_, n) => `<i style="--a:${n * 36 + 8}deg;--r:${n % 2 ? 14 : 21}px"></i>`).join('')
const BOLT = 'M9.2 1.8L3.6 9h4.2l-1 5.2L12.4 7H8.2z'

type Props = Omit<ComponentProps<'button'>, 'type'> & { look?: 'bold' | 'soft'; size?: 's' | 'm' | 'l'; count?: number; busy?: boolean }

/**
 * Direct order: ordering from one vendor without quotations. The one button made to stand out (styles/direct.css).
 * Bold once in an area; soft in sheet rows, where it turns bold when pointed at. When it can't be used it stays
 * focusable, `title` gives the reason, and a press only shakes it. While busy a second press is ignored.
 * With a count it shows a chip and is named "Direct order (3)".
 */
export function DirectButton({ look = 'bold', size = 'm', count, busy = false, disabled, children = 'Direct order', className = '', onClick, ...props }: Props) {
  const fx = useRef<HTMLSpanElement>(null), spark = useRef<HTMLSpanElement>(null)
  const press = (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget
    if (busy) return
    if (disabled) {
      button.classList.remove('dx-no'); void button.offsetWidth; button.classList.add('dx-no')
      return
    }
    const box = button.getBoundingClientRect(), mouse = event.detail > 0 && event.clientX
    const x = mouse ? event.clientX - box.left : box.width / 2, y = mouse ? event.clientY - box.top : box.height / 2
    const burst = document.createElement('span'); burst.className = 'dx-burst'; burst.innerHTML = `<b></b>${SPARKS}`
    const wave = document.createElement('span'); wave.className = 'dx-wave'
    wave.style.left = `${x}px`; wave.style.top = `${y}px`
    wave.style.setProperty('--k', String(Math.ceil(Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y)) / 8)))
    spark.current?.append(burst); fx.current?.append(wave)
    button.classList.remove('dx-hit'); void button.offsetWidth; button.classList.add('dx-hit')
    window.setTimeout(() => { burst.remove(); wave.remove(); button.classList.remove('dx-hit') }, 700)
    onClick?.(event)
  }
  const named = count != null && typeof children === 'string' ? `${children} (${count})` : undefined
  return <button aria-label={named} {...props} type="button" aria-disabled={disabled || undefined} aria-busy={busy || undefined} onClick={press}
    className={`dx ${size === 'm' ? '' : size} ${look === 'soft' ? 'soft' : ''} ${className}`.replace(/\s+/g, ' ').trim()}>
    <span className="dx-bg" aria-hidden="true">
      <span className="dx-grad" />
      <span className="dx-sky">{STARS.map(([x, y, z, w], index) => <i key={index} style={{ '--x': `${x}%`, '--y': `${y}%`, '--z': `${z}px`, '--w': `${w}s` } as CSSProperties} />)}</span>
      <span className="dx-fx" ref={fx} />
    </span>
    <span className="dx-ic" aria-hidden="true"><svg viewBox="0 0 16 16"><path d={BOLT} /></svg><span className="dx-spark" ref={spark} /></span>
    <span className="dx-t">{children}</span>
    {count != null && <span className="cnt">{count}</span>}
    {busy && <i className="dx-bar" aria-hidden="true" />}
  </button>
}
