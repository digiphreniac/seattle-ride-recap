// Records the app in headless Chromium for the landing-page demo video (scripts/video/record.mjs).
// Frames come from Chrome's screencast (sharp text at the device scale), each with its timestamp;
// `clip()` turns the frames of one shot into a constant-frame-rate MP4 with ffmpeg.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

/** Playwright's own Chromium if installed, else the newest full Chromium already in its cache (macOS). */
export function chromiumPath() {
  if (existsSync(chromium.executablePath())) return undefined
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const builds = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : []
  for (const build of builds) {
    const app = join(cache, build, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
  }
  return undefined // let Playwright say what to install
}

export async function openBrowser({ width, height, scale, executablePath, colorScheme = 'light' }) {
  const browser = await chromium.launch({ executablePath, args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  return { browser, context, page }
}

/**
 * Start capturing frames with Chrome's screencast; returns stop() → frames [{ t (s), data (base64 jpeg) }].
 * Frames are the viewport at CSS size (Chrome caps screencast frames there); crop them in clip().
 * Chrome sends a frame whenever the page repaints, so still pages simply hold their last frame.
 * (Back-to-back full-resolution screenshots looked sharper but stalled headless Chrome intermittently.)
 */
export async function startCapture(page) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ t: metadata.timestamp, data })
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  const size = page.viewportSize()
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 })
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {})
    await cdp.detach().catch(() => {})
    return frames
  }
}

/**
 * Capture the `crop` window (CSS px) at full device resolution with back-to-back screenshots
 * (about 40–50 a second); returns stop() → frames. Sharper than the screencast, which Chrome caps at
 * CSS size. Static pages need something animating to get fresh frames (see record.mjs' tick).
 */
export async function startScreenshots(page, crop, maxSeconds = 90) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  let running = true
  const loop = (async () => {
    const t0 = performance.now()
    while (running && performance.now() - t0 < maxSeconds * 1000) {
      const t = performance.now() / 1000
      // Advance any scripted scroll and read the position in one step, so the clip (page coordinates)
      // always matches what's drawn: only this loop moves the page while capturing.
      const { result } = await cdp.send('Runtime.evaluate', { expression: '(window.__scrollTick?.(), scrollY)', returnByValue: true })
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg', quality: 95, optimizeForSpeed: true,
        clip: { x: crop.x, y: crop.y + (result.value ?? 0), width: crop.w, height: crop.h, scale: 1 },
      })
      frames.push({ t, data })
    }
  })()
  return async () => {
    running = false
    await loop
    await cdp.detach().catch(() => {})
    return frames
  }
}

/** Write one shot's frames as an MP4 at a constant `fps`, `seconds` long (each frame lasts until the next). */
/** `filter`: ffmpeg filters before scaling (e.g. a crop); `speed`: play the shot this many times faster. */
export function clip(frames, out, { fps = 30, seconds, size, workDir, filter, speed = 1 }) {
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })
  if (!frames.length) throw new Error(`No frames for ${out}`)
  const t0 = frames[0].t
  const lines = ['ffconcat version 1.0']
  frames.forEach((frame, i) => {
    const name = `f${String(i).padStart(5, '0')}.jpg`
    writeFileSync(join(workDir, name), Buffer.from(frame.data, 'base64'))
    const next = frames[i + 1]?.t ?? Math.max(frame.t + 1 / fps, t0 + seconds * speed)
    lines.push(`file ${name}`, `duration ${Math.max(0.001, (next - frame.t) / speed).toFixed(4)}`)
  })
  lines.push(`file f${String(frames.length - 1).padStart(5, '0')}.jpg`)
  writeFileSync(join(workDir, 'list.txt'), lines.join('\n'))
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(workDir, 'list.txt'),
    '-vf', `${filter ? `${filter},` : ''}fps=${fps},scale=${size}:flags=lanczos,format=yuv420p`, '-t', String(seconds), '-c:v', 'libx264', '-crf', '16', '-preset', 'slow', out])
}

