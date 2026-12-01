// How long a date range takes to replay in Auto (real speed), to pick windows for the video.
//   node scripts/video/time-window.mjs 2025-05-14 2025-05-17 [more pairs…]
import { preview } from 'vite'
import { chromiumPath, openBrowser } from './recorder.mjs'
const root = new URL('../..', import.meta.url).pathname
const pairs = process.argv.slice(2)
const server = await preview({ root, preview: { port: 5192, strictPort: true, open: false }, logLevel: 'warn' })
for (let i = 0; i < pairs.length; i += 2) {
  const { browser, page } = await openBrowser({ width: 960, height: 860, scale: 1, executablePath: chromiumPath() })
  await page.goto('http://localhost:5192/')
  await page.getByRole('button', { name: 'Try it with sample data' }).click()
  await page.waitForTimeout(2000)
  await page.evaluate(() => (location.hash = '#/replay'))
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Filters' }).click()
  await page.locator('input[type=date]').nth(0).fill(pairs[i])
  await page.locator('input[type=date]').nth(1).fill(pairs[i + 1])
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  const t0 = Date.now()
  await page.getByRole('button', { name: /^(Play|Replay from the start)$/ }).first().click()
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Replay from the start'), null, { timeout: 120000, polling: 100 })
  console.log(pairs[i], '→', pairs[i + 1], ((Date.now() - t0) / 1000).toFixed(1), 's')
  await browser.close()
}
await server.close()
