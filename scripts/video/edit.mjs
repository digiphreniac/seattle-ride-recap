// Turns the recorded clips (scripts/video/record.mjs) into:
//  - public/demo/clips/<id>.{webm,mp4,webp}: one short clip per section for the landing page's player
//    (DemoVideo.vue), captions shown as page text, plus a poster each;
//  - video/ride-recap-full.mp4 (copied to public/demo/ for the site): every clip at full length, joined with short crossfades, with each
//    caption rendered in the app's type as a bar along the bottom, for use elsewhere.
// Captions and order come from src/components/demo-clips.json, shared with the landing page.
//
//   node scripts/video/edit.mjs
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { preview } from 'vite'
import { chromiumPath, openBrowser } from './recorder.mjs'
import { overlay, overlayArgs, view } from './record.mjs'

const root = new URL('../..', import.meta.url).pathname
const work = `${root}.video-work/desktop`
const out = `${root}public/demo/clips`
const full = `${root}video`
const CLIPS = JSON.parse(readFileSync(`${root}src/components/demo-clips.json`, 'utf8'))
const FADE = 0.35
mkdirSync(out, { recursive: true })
mkdirSync(full, { recursive: true })
mkdirSync(`${work}/banners`, { recursive: true })

const ff = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] })
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString())
const kb = (file) => `${(statSync(file).size / 1024).toFixed(0)} KB`

// 1. Web clips and posters (skip with --compiled-only).
for (const { id, poster } of process.argv.includes('--compiled-only') ? [] : CLIPS) {
  const src = `${work}/${id}.mp4`
  ff('-i', src, '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', '20', '-g', '60', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-an', `${out}/${id}.mp4`)
  for (const pass of [1, 2]) {
    ff('-i', src, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '5', '-g', '60',
      '-pass', String(pass), '-passlogfile', `${work}/vp9-${id}`, '-an', ...(pass === 1 ? ['-f', 'null', '/dev/null'] : [`${out}/${id}.webm`]))
  }
  const at = Math.min(poster, seconds(src) - 0.2).toFixed(2)
  ff('-ss', at, '-i', src, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '82', `${out}/${id}.webp`)
  console.log(`${id.padEnd(9)} ${seconds(src).toFixed(1)} s  webm ${kb(`${out}/${id}.webm`)}  mp4 ${kb(`${out}/${id}.mp4`)}`)
}

// 2. Caption bars for the compiled video, rendered by the browser in the app's own type.
const server = await preview({ root, preview: { port: 5197, strictPort: true, open: false }, logLevel: 'warn' })
const { browser, page } = await openBrowser({ ...view, executablePath: chromiumPath(), colorScheme: 'light' })
await page.addInitScript(overlay, overlayArgs)
await page.goto('http://localhost:5197/')
await page.evaluate(() => document.fonts.ready)
await page.evaluate(() => (window.__crop = { x: 0, y: 0, w: 800, h: 600 }))
for (const { id, caption, aside = '' } of CLIPS) {
  await page.evaluate(([t, a]) => window.__cap(t, a), [caption, aside])
  await page.locator('#demo-cap').screenshot({ path: `${work}/banners/${id}.png` })
}
await browser.close()
await server.close()

// 3. The compiled video: each clip with its caption bar, crossfaded into the next, faded in and out.
const inputs = CLIPS.flatMap(({ id }) => ['-i', `${work}/${id}.mp4`, '-i', `${work}/banners/${id}.png`])
const durations = CLIPS.map(({ id }) => seconds(`${work}/${id}.mp4`))
const parts = CLIPS.map((_, i) => `[${2 * i}:v][${2 * i + 1}:v]overlay=0:H-h,setpts=PTS-STARTPTS,fps=30,format=yuv420p[c${i}]`)
let last = 'c0'
let offset = durations[0]
for (let i = 1; i < CLIPS.length; i++) {
  parts.push(`[${last}][c${i}]xfade=transition=fade:duration=${FADE}:offset=${(offset - FADE).toFixed(3)}[x${i}]`)
  last = `x${i}`
  offset += durations[i] - FADE
}
parts.push(`[${last}]fade=t=in:st=0:d=0.4:color=white,fade=t=out:st=${(offset - 0.6).toFixed(2)}:d=0.6:color=white[v]`)
ff(...inputs, '-filter_complex', parts.join(';'), '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', `${full}/ride-recap-full.mp4`)
console.log(`compiled  ${offset.toFixed(1)} s  ${kb(`${full}/ride-recap-full.mp4`)}  → video/ride-recap-full.mp4`)
// Also served from the site (public/demo/ride-recap-full.mp4), e.g. for embedding on the blog.
copyFileSync(`${full}/ride-recap-full.mp4`, `${root}public/demo/ride-recap-full.mp4`)

// The single looping video this player replaced.
for (const old of ['ride-recap.mp4', 'ride-recap.webm', 'poster.webp', 'poster.jpg']) rmSync(`${root}public/demo/${old}`, { force: true })
