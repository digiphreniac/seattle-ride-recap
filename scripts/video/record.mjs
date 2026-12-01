// Records the landing-page demo clips from the production build with the sample data.
//
//   npm run build && node scripts/video/record.mjs [take ids…]
//
// One clip per section (see CLIPS in edit.mjs), recorded in three takes, each in a fresh headless
// Chromium (light theme, 800 px layout, 4:3 window at 2×):
//  - tour: a file dragged into the landing page, then the overview it opens and Patterns, cut into
//    the drop, line, pass, hours and patterns clips. A cursor drives the real mouse, so hovers work.
//  - replay: all of the sample from ride 1 at the app's Auto pace (never sped up); the cursor presses Play.
//  - lines: 2026-03-28, the 2 Line's first day across the lake, growing station by station.
// No captions are burned in here: the landing page shows them as text under the video, and edit.mjs
// renders them into the compiled video. Clips land in .video-work/desktop/<clip>.mp4.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { preview } from 'vite'
import { chromiumPath, clip, openBrowser, startScreenshots } from './recorder.mjs'

const root = new URL('../..', import.meta.url).pathname
const only = process.argv.slice(2)
const PORT = 5191
export const view = { width: 800, height: 712, scale: 2, size: '1600:1200', caption: 26 }
const CROP_H = 600
const work = `${root}.video-work/desktop`
mkdirSync(work, { recursive: true })
mkdirSync(`${root}video`, { recursive: true })

// Tabler Icons (MIT): pointer-filled and file-type-csv.
const POINTER = 'M3.039 4.277l3.904 13.563c.185 .837 .92 1.516 1.831 1.642l.17 .016a2.2 2.2 0 0 0 1.982 -1.006l.045 -.078l1.4 -2.072l4.05 4.05a2.067 2.067 0 0 0 2.924 0l1.047 -1.047c.388 -.388 .606 -.913 .606 -1.461l-.008 -.182a2.067 2.067 0 0 0 -.598 -1.28l-4.047 -4.048l2.103 -1.412c.726 -.385 1.18 -1.278 1.053 -2.189a2.2 2.2 0 0 0 -1.701 -1.845l-13.524 -3.89a1 1 0 0 0 -1.236 1.24z'
const CSV = ['M14 3v4a1 1 0 0 0 1 1h4', 'M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4', 'M7 16.5a1.5 1.5 0 0 0 -3 0v3a1.5 1.5 0 0 0 3 0', 'M10 20.25c0 .414 .336 .75 .75 .75h1.25a1 1 0 0 0 1 -1v-1a1 1 0 0 0 -1 -1h-1a1 1 0 0 1 -1 -1v-1a1 1 0 0 1 1 -1h1.25a.75 .75 0 0 1 .75 .75', 'M16 15l2 6l2 -6']

// ---- In-page overlay: sample tag, cursor (+ file chip), tap ring, hidden chrome; caption bar for edit.mjs ----

export const overlay = ({ caption, pointer, csv }) => {
  const pad = Math.round(caption * 0.55)
  const style = document.createElement('style')
  style.textContent = `
    html { scrollbar-width: none }
    #demo-cap { position: fixed; z-index: 9999; pointer-events: none; box-sizing: border-box; display: none; align-items: center; gap: 16px;
      height: ${Math.round(caption * 1.25 + 2 * pad)}px; background: #111; color: #fff; padding: 0 ${Math.round(caption * 0.8)}px;
      border-left: ${Math.round(caption / 3)}px solid #ffcd1c; font: 800 ${caption}px/1.25 'Archivo Variable', sans-serif; letter-spacing: -0.01em }
    #demo-cap.on { display: flex }
    #demo-cap .t, #demo-cap .a { white-space: nowrap }
    #demo-cap .a { margin-left: auto; color: #b9b9b9; font-weight: 700; font-size: ${Math.round(caption * 0.78)}px }
    #demo-tag { position: fixed; z-index: 9999; pointer-events: none; background: #ffcd1c; color: #111; text-transform: uppercase;
      font: 800 ${Math.round(caption * 0.42)}px/1 'Archivo Variable', sans-serif; letter-spacing: 0.08em; padding: 5px 8px }
    #demo-cursor { position: fixed; left: 0; top: 0; z-index: 10000; pointer-events: none; opacity: 0; transition: opacity 300ms ease }
    #demo-cursor.on { opacity: 1 }
    #demo-cursor > svg { position: absolute; left: -4px; top: -4px; width: 30px; height: 30px; fill: #111; stroke: #fff; stroke-width: 1.1 }
    #demo-cursor .chip { position: absolute; left: 18px; top: 16px; display: none; align-items: center; gap: 8px; white-space: nowrap; background: #fff; color: #111;
      border: 2px solid #111; padding: 8px 12px 8px 8px; font: 700 15px/1 'Archivo Variable', sans-serif; box-shadow: 4px 4px 0 #111 }
    #demo-cursor.chip-on .chip { display: flex }
    #demo-cursor .chip svg { width: 28px; height: 28px; stroke: #111; fill: none; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round }
    /* Map chrome the viewer doesn't need: key, follow and speed chips, zoom buttons, the credit button
       (the site's credits page carries the OpenStreetMap and OpenFreeMap credit). */
    [aria-label="Map key"], [aria-label="Zoom in"], [aria-label="Zoom out"], button[title="Follow rides (F)"],
    div.pointer-events-none.absolute.bg-band, span.shrink-0.bg-band[aria-hidden="true"], .maplibregl-ctrl-attrib { display: none !important }
    /* Replay's scrubber reads as the video's own timeline; the play and skip buttons stay. */
    [aria-label="Replay position"] { opacity: 0 !important }
    /* Prompts aimed at someone viewing the sample (the sample bar, "see your own" nudges), and the
       landing page's own demo player when filming the landing page. */
    [data-demo-hide] { display: none !important }
    /* Headless Chrome only draws when something changes, and a screenshot waits for a draw. */
    #demo-tick { position: fixed; left: 0; top: 0; width: 1px; height: 1px; pointer-events: none }
    #demo-tick.on { animation: demo-tick 0.2s linear infinite }
    @keyframes demo-tick { from { opacity: 0 } to { opacity: 0.01 } }
    .demo-tap { position: fixed; z-index: 9999; pointer-events: none; width: 46px; height: 46px; margin: -23px 0 0 -23px;
      border-radius: 50%; border: 4px solid #ffcd1c; box-shadow: 0 0 0 2px #111; animation: demo-tap 520ms ease-out forwards }
    @keyframes demo-tap { from { transform: scale(0.4); opacity: 1 } 70% { opacity: 1 } to { transform: scale(1.1); opacity: 0 } }`
  const cap = document.createElement('div')
  cap.id = 'demo-cap'
  cap.innerHTML = '<span class="t"></span><span class="a"></span>'
  const tag = document.createElement('div')
  tag.id = 'demo-tag'
  tag.textContent = 'Sample data'
  const cursor = document.createElement('div')
  cursor.id = 'demo-cursor'
  cursor.innerHTML = `<svg viewBox="0 0 24 24"><path d="${pointer}"/></svg><div class="chip"><svg viewBox="0 0 24 24">${csv.map((d) => `<path d="${d}"/>`).join('')}</svg>Card-Activity-….csv</div>`
  const tick = document.createElement('div')
  tick.id = 'demo-tick'
  const place = () => {
    const c = window.__crop
    if (!c) return
    Object.assign(cap.style, { left: `${c.x}px`, width: `${c.w}px`, top: `${c.y + c.h}px`, transform: 'translateY(-100%)' })
    Object.assign(tag.style, { right: `${innerWidth - (c.x + c.w) + 10}px`, top: `${c.y + 10}px` })
  }
  /** Show the caption bar (only edit.mjs uses it, to render the compiled video's captions). */
  window.__cap = (text, aside = '') => {
    place()
    cap.children[0].textContent = text
    cap.children[1].textContent = aside
    cap.classList.toggle('on', Boolean(text))
  }
  window.__cursor = (on) => cursor.classList.toggle('on', on)
  window.__chip = (on) => cursor.classList.toggle('chip-on', on)
  window.__tick = (on) => tick.classList.toggle('on', on)
  window.__taps = true
  addEventListener('DOMContentLoaded', () => {
    document.body.append(style, cap, tag, cursor, tick)
    place()
  })
  addEventListener('mousemove', (event) => (cursor.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`), true)
  addEventListener('pointerdown', (event) => {
    if (!window.__taps) return
    const ring = document.createElement('div')
    ring.className = 'demo-tap'
    ring.style.left = `${event.clientX}px`
    ring.style.top = `${event.clientY}px`
    document.body.append(ring)
    setTimeout(() => ring.remove(), 560)
  }, true)
}
export const overlayArgs = { caption: view.caption, pointer: POINTER, csv: CSV }

// ---- Helpers ----

const wait = (page, ms) => page.waitForTimeout(ms)
const t00 = Date.now()
const log = (msg) => process.env.DEBUG && console.error(`${((Date.now() - t00) / 1000).toFixed(1)}s ${msg}`)
const cursorOn = (page, on) => page.evaluate((v) => window.__cursor(v), on)
const go = (page, hash) => page.evaluate((h) => (location.hash = h), hash)

/** The bottom of the app's sticky header (header plus filter bar, when shown). */
export const headerBottom = (page) =>
  page.evaluate(() => {
    let bottom = 0
    for (const el of document.querySelectorAll('body *')) {
      const css = getComputedStyle(el)
      if ((css.position === 'sticky' || css.position === 'fixed') && !el.id.startsWith('demo-')) {
        const r = el.getBoundingClientRect()
        if (r.top <= 1 && r.height < innerHeight / 3) bottom = Math.max(bottom, r.bottom)
      }
    }
    return Math.round(bottom)
  })

/** The mouse, moved like a hand: an eased, slightly curved path. Real mouse events, so hovers work. */
const mouse = { x: 760, y: 520 }
async function moveTo(page, x, y, ms = 800) {
  const steps = Math.max(8, Math.round(ms / 16))
  const { x: x0, y: y0 } = mouse
  const length = Math.hypot(x - x0, y - y0) || 1
  const bend = length * 0.12 * (x > x0 ? 1 : -1)
  const cx = (x0 + x) / 2 + ((y - y0) / length) * bend
  const cy = (y0 + y) / 2 - ((x - x0) / length) * bend
  for (let i = 1; i <= steps; i++) {
    const k = i / steps
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
    await page.mouse.move((1 - e) ** 2 * x0 + 2 * (1 - e) * e * cx + e ** 2 * x, (1 - e) ** 2 * y0 + 2 * (1 - e) * e * cy + e ** 2 * y)
    await wait(page, 14)
  }
  Object.assign(mouse, { x, y })
}
async function center(locator) {
  const b = await locator.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function clickOn(page, locator, ms = 700) {
  const [x, y] = await center(locator)
  await moveTo(page, x, y, ms)
  await wait(page, 120)
  await page.mouse.down()
  await wait(page, 70)
  await page.mouse.up()
}
/**
 * Eased scroll so `selector`'s top lands `offset` px under the sticky header. The capture loop advances
 * it (window.__scrollTick) right before each screenshot, so frames never catch it mid-step.
 */
async function scrollTo(page, selector, offset = 10, ms = 950) {
  await page.evaluate(
    ([sel, off, dur]) => {
      const header = [...document.querySelectorAll('body *')]
        .filter((el) => {
          const css = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          return (css.position === 'sticky' || css.position === 'fixed') && !el.id.startsWith('demo-') && r.top <= 1 && r.height < innerHeight / 3
        })
        .reduce((m, el) => Math.max(m, el.getBoundingClientRect().bottom), 0)
      const target = () => document.querySelector(sel).getBoundingClientRect().top + scrollY - header - off
      const start = scrollY
      const t0 = performance.now()
      window.__scrollTick = () => {
        const k = Math.min(1, (performance.now() - t0) / dur)
        scrollTo(0, start + (target() - start) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2))
        if (k >= 1) window.__scrollTick = null
      }
    },
    [selector, offset, ms],
  )
  await wait(page, ms + 120)
  await page.evaluate(() => window.__scrollTick?.()) // finish, even if frames were slow
}

/** The replay board's text (cheap textContent read; throws if the page stops answering). */
const board = (page) =>
  Promise.race([
    page.evaluate(() => {
      window.__board ??= [...document.querySelectorAll('div, section')]
        .filter((e) => e.textContent.includes('rides so far') && e.textContent.includes('Date'))
        .sort((a, b) => a.textContent.length - b.textContent.length)[0]
      return window.__board?.textContent ?? ''
    }),
    new Promise((_, fail) => setTimeout(() => fail(new Error('The page stopped responding')), 8000)),
  ])
async function until(page, test, timeout = 60000) {
  log(`until ${test}`)
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (test(await board(page))) return
    await wait(page, 150)
  }
  throw new Error(`Replay never reached the expected point; board: ${(await board(page)).slice(0, 120)}`)
}
async function setRange(page, from, to) {
  await page.getByRole('button', { name: 'Filters' }).click()
  await page.locator('input[type=date]').nth(0).fill(from)
  await page.locator('input[type=date]').nth(1).fill(to)
  await page.keyboard.press('Escape')
  await wait(page, 600)
}
const segment = (page, name) => page.getByRole('radio', { name }).or(page.getByRole('button', { name, exact: true })).first()
/** Frame Replay from the Map/Lines toggle down, so tapping it is on screen and never scrolls the page. */
async function frameReplay(page) {
  const toggle = page.locator('[aria-label="Replay view"]')
  await toggle.scrollIntoViewIfNeeded()
  const box = await toggle.boundingBox()
  await page.evaluate((dy) => scrollBy(0, dy), box.y - (await headerBottom(page)) - 6)
  await wait(page, 300)
}
const dropZone = () => [...document.querySelectorAll('label')].find((l) => l.textContent.includes('Drop your ORCA file here'))

// ---- Takes (each run calls cut(id) where the next clip begins) ----

const TAKES = [
  {
    id: 'tour',
    first: 'drop',
    sample: false,
    tick: true,
    async setup(page) {
      // Frame the drop zone (the hero, with its own demo video, is hidden by the overlay).
      const zone = page.locator('label').filter({ hasText: 'Drop your ORCA file here' })
      await zone.scrollIntoViewIfNeeded()
      const box = await zone.boundingBox()
      await page.evaluate((dy) => scrollBy(0, dy), box.y - (await headerBottom(page)) - 40)
      await page.evaluate(async () => {
        const text = await (await fetch('/sample-activity.csv')).text()
        const data = new DataTransfer()
        data.items.add(new File([text], 'Card-Activity-0000000000.csv', { type: 'text/csv' }))
        window.__dropData = data
      })
      await page.mouse.move(mouse.x, mouse.y)
      await page.evaluate(() => (window.__chip(true), window.__cursor(true)))
    },
    async run(page, cut) {
      // Drop: drag the file in; the zone lights up as for a real drag, then the app's own drop handler reads it.
      const zone = page.locator('label').filter({ hasText: 'Drop your ORCA file here' })
      await wait(page, 400)
      const [zx, zy] = await center(zone)
      await moveTo(page, zx - 60, zy + 10, 1100)
      await page.evaluate((find) => new Function(`return (${find})`)()().dispatchEvent(new DragEvent('dragover', { dataTransfer: window.__dropData, bubbles: true, cancelable: true })), dropZone.toString())
      await wait(page, 550)
      await page.evaluate((find) => {
        window.__chip(false)
        new Function(`return (${find})`)()().dispatchEvent(new DragEvent('drop', { dataTransfer: window.__dropData, bubbles: true, cancelable: true }))
      }, dropZone.toString())
      await page.waitForFunction(() => document.body.innerText.includes('Your top'), null, { timeout: 10000 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await wait(page, 900)

      // Line: the overview it opens, the top line and the numbers.
      await cut('line')
      await moveTo(page, 330, 300, 900)
      await wait(page, 700)
      const [fx, fy] = await center(page.getByText('Spent on fares').first())
      await moveTo(page, fx + 40, fy + 40, 900)
      await wait(page, 1500)

      // Pass: scroll down to the pass card.
      await cut('pass')
      await scrollTo(page, '#cost-title', 10)
      const [jx, jy] = await center(page.getByText('Jul', { exact: true }).first())
      await moveTo(page, jx + 150, jy, 800)
      await wait(page, 2300)

      // Hours: on to when you ride; hover the busiest hour so its tooltip shows.
      await cut('hours')
      await scrollTo(page, '#when-title', 10)
      const cb = await page.locator('section[aria-labelledby="when-title"] canvas').first().boundingBox()
      await moveTo(page, cb.x + 40 + ((cb.width - 40) * 17.5) / 24, cb.y + cb.height * 0.45, 900)
      await wait(page, 2200)

      // Patterns: by day, then the week heatmap's busiest cells.
      await cut('patterns')
      await clickOn(page, page.getByRole('link', { name: /See more patterns/ }), 800)
      await wait(page, 250)
      await page.evaluate(() => window.scrollTo(0, 0))
      await wait(page, 500)
      await clickOn(page, segment(page, 'By day'), 800)
      await wait(page, 1300)
      await page.getByText('Your week at a glance').first().evaluate((el) => (el.id ||= 'demo-heat'))
      await scrollTo(page, '#demo-heat', 10)
      // Rows run Sun at the top to Mon at the bottom: Wed 8am, then Tue 5pm.
      const gb = await page.locator('canvas').nth(1).boundingBox()
      const cell = (hour, row) => [gb.x + 34 + ((gb.width - 34) * (hour + 0.5)) / 24, gb.y + ((gb.height - 24) * (row + 0.5)) / 7]
      await moveTo(page, ...cell(8, 4), 800)
      await wait(page, 900)
      await moveTo(page, ...cell(17, 5), 700)
      await wait(page, 1500)
    },
  },
  {
    // The replay as a visitor first sees it: all of the sample, from ride 1, at the app's Auto pace.
    id: 'replay',
    first: 'replay',
    sample: true,
    tick: false,
    async setup(page) {
      await go(page, '#/replay')
      await frameReplay(page)
      await page.evaluate(() => document.querySelector('[aria-label="Back to the start"]').click()) // paused at ride 1
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
      await page.mouse.move(mouse.x, mouse.y)
      await cursorOn(page, true)
    },
    async run(page) {
      await wait(page, 500)
      await clickOn(page, page.locator('[aria-label="Play"]'), 1000)
      await wait(page, 350)
      await moveTo(page, 760, 470, 700)
      await cursorOn(page, false)
      await wait(page, 20000) // 20 seconds of playback
    },
  },
  {
    // Saturday 2026-03-28, the 2 Line's first day across the lake: switch to Lines as it appears.
    id: 'lines',
    first: 'lines',
    sample: true,
    tick: false,
    async setup(page) {
      await go(page, '#/replay')
      await setRange(page, '2026-03-26', '2026-03-28')
      await frameReplay(page)
      await page.evaluate(() => document.querySelector('[aria-label="Back to the start"]').click())
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
      await page.evaluate(() => document.querySelector('[aria-label="Play"]').click())
      // Off camera until Saturday morning's transfer at Roosevelt, just before the 2 Line appears.
      await until(page, (b) => b.includes('Mar 28') && b.includes('Roosevelt'))
      await page.mouse.move(mouse.x, mouse.y)
      await cursorOn(page, true)
    },
    async run(page) {
      await clickOn(page, segment(page, 'Lines'), 600)
      await moveTo(page, 760, 300, 600)
      await cursorOn(page, false)
      // The 2 Line stretches one station at a time: Judkins Park, Mercer Island, Bellevue Downtown, Wilburton.
      await until(page, (b) => b.includes('Wilburton'))
      await wait(page, 1600)
    },
  },
  {
    // Not for the landing page: the Reddit cut, video/ride-recap-reddit.mp4, is the replay clip (from
    // ride 1) followed by this one. Off camera it fast-forwards to about 2026-03-20, when the map
    // holds over a thousand rides, then plays at Auto and switches to Lines as the 2 Line crosses the
    // lake. Recorded only when asked for by name, after the replay take: record.mjs replay later
    id: 'later',
    first: 'later',
    sample: true,
    tick: false,
    byName: true,
    joinAfter: 'replay',
    out: 'video/ride-recap-reddit.mp4',
    maxSeconds: 60,
    async setup(page) {
      await go(page, '#/replay')
      await frameReplay(page)
      await segment(page, '1 wk/s').click() // (scrolls the speed control into view)
      await page.evaluate(() => document.querySelector('[aria-label="Back to the start"]').click())
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
      await page.evaluate(() => document.querySelector('[aria-label="Play"]').click())
      await until(page, (b) => /Mar \d+, 2026/.test(b), 240000)
      await segment(page, '1 day/s').click()
      await until(page, (b) => /Mar (19|2[0-2]), 2026/.test(b), 60000)
      await segment(page, 'Auto').click()
      await frameReplay(page)
      await page.mouse.move(mouse.x, mouse.y)
      await wait(page, 1200)
    },
    async run(page) {
      // About 12 seconds of Auto on the busy map, then Lines, then all of them on one board.
      await wait(page, 11000)
      await cursorOn(page, true)
      await clickOn(page, segment(page, 'Lines'), 700)
      await wait(page, 3500)
      await clickOn(page, segment(page, 'All lines'), 700) // every line so far, with its count
      await moveTo(page, 760, 470, 600)
      await cursorOn(page, false)
      await wait(page, 7000)
    },
  },
  {
    // Not for the landing page: a one-minute time-lapse for social posts, written to
    // video/ride-recap-timelapse.mp4. All of the sample plays at 1 wk/s with the camera held on the
    // region, so the rides fill in the map; the clip keeps the last `keepLast` seconds (about a year:
    // the move to Bellevue and the 2 Line across the lake) and plays them `speed` times faster.
    // Recorded only when asked for by name: node scripts/video/record.mjs timelapse
    id: 'timelapse',
    first: 'timelapse',
    sample: true,
    tick: false,
    byName: true,
    speed: 1,
    keepLast: 60,
    out: 'video/ride-recap-timelapse.mp4',
    maxSeconds: 240,
    async setup(page) {
      await go(page, '#/replay')
      await frameReplay(page)
      await segment(page, '1 wk/s').click() // (scrolls the speed control into view)
      await frameReplay(page)
      await page.evaluate(() => document.querySelector('[aria-label="Back to the start"]').click())
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
      await page.mouse.move(790, 700)
      await page.keyboard.press('f') // stop following: the regional view stays put
      await wait(page, 1500)
    },
    async run(page) {
      await wait(page, 700)
      await page.evaluate(() => document.querySelector('[aria-label="Play"]').click())
      await page.waitForSelector('[aria-label="Replay from the start"]', { timeout: 230000 }) // it stops after the last ride
      await wait(page, 5000) // the end reveal (~3 s), then a 2-second hold on the finished map
    },
  },
]

// ---- Run ----

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await preview({ root, preview: { port: PORT, strictPort: true, open: false }, logLevel: 'warn' })
  try {
    for (const take of TAKES.filter((t) => (only.length ? only.includes(t.id) : !t.byName))) {
      const { browser, page } = await openBrowser({ ...view, executablePath: chromiumPath(), colorScheme: 'light' })
      page.on('crash', () => {
        console.error(`${take.id}: the page crashed`)
        process.exit(1)
      })
      await page.addInitScript(overlay, overlayArgs)
      await page.goto(`http://localhost:${PORT}/`)
      if (take.sample) {
        await page.getByRole('button', { name: 'Try it with sample data' }).click()
        await page.waitForFunction(() => document.body.innerText.includes('Your top'), null, { timeout: 15000 })
      }
      await page.evaluate(() => document.fonts.ready)
      await wait(page, 1000)
      // The crop: a 4:3 window from under the sticky header (the landing page's header is shorter).
      const crop = { x: 0, y: await headerBottom(page), w: view.width, h: CROP_H }
      await page.evaluate((c) => (window.__crop = c), crop)
      log(`${take.id}: setup`)
      await take.setup(page)
      if (take.tick) await page.evaluate(() => window.__tick(true))

      // Capture clip by clip: cut(id) closes the current clip and starts the next one.
      const done = []
      let current = { id: take.first, stop: await startScreenshots(page, crop, take.maxSeconds), t0: Date.now() }
      const close = async () => {
        const frames = await current.stop()
        done.push({ id: current.id, frames, seconds: Math.round((Date.now() - current.t0) / 100) / 10 })
      }
      const cut = async (id) => {
        await close()
        current = { id, stop: await startScreenshots(page, crop), t0: Date.now() }
      }
      log(`${take.id}: run`)
      await take.run(page, cut)
      await close()
      await browser.close()
      for (let { id, frames, seconds } of done) {
        const speed = take.speed ?? 1
        if (take.keepLast && seconds > take.keepLast) {
          const from = frames.at(-1).t - take.keepLast
          frames = frames.filter((f) => f.t >= from)
          seconds = take.keepLast
        }
        clip(frames, `${work}/${id}.mp4`, { seconds: seconds / speed, speed, size: view.size, workDir: `${work}/frames-${id}` })
        if (take.out && take.joinAfter) {
          // The earlier clip, a short crossfade, then this one.
          const first = `${work}/${take.joinAfter}.mp4`
          const len = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', first]))
          execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', first, '-i', `${work}/${id}.mp4`, '-filter_complex',
            `[0:v]settb=AVTB,fps=30,format=yuv420p[a];[1:v]settb=AVTB,fps=30,format=yuv420p[b];[a][b]xfade=transition=fade:duration=0.5:offset=${(len - 0.5).toFixed(2)},format=yuv420p[v]`,
            '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-movflags', '+faststart', '-an', `${root}${take.out}`])
        } else if (take.out) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${work}/${id}.mp4`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', `${root}${take.out}`])
        writeFileSync(`${work}/${id}.json`, JSON.stringify({ seconds, frames: frames.length }))
        console.log(`${id}: ${seconds} s, ${frames.length} frames`)
      }
    }
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  } finally {
    await server.close()
  }
}
