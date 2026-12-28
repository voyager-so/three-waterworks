// Serve the starter's static production build, including builds outside this repository.
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2] ?? 'examples/starter')
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const flags = ['--enable-unsafe-webgpu']
if (process.env.SOFTWARE === '1') flags.push('--use-angle=swiftshader', '--enable-features=Vulkan',
  '--use-vulkan=swiftshader', '--disable-vulkan-surface', '--disable-gpu-watchdog')
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: flags })
  const page = await browser.newPage({ viewport: { width: 600, height: 380 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() === 'error' || /validation error|invalid shader|shader compilation/i.test(msg.text())) {
      errors.push(msg.text())
    }
  })
  page.setDefaultTimeout(90000)
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('output').filter({ hasText: 'CRUISE' }).waitFor()
  await page.keyboard.down('w')
  await page.keyboard.down('a')
  await page.locator('output').filter({ hasText: 'HELM' }).waitFor()
  await page.mouse.click(174, 214)
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame)
  })
  await mkdir('artifacts', { recursive: true })
  await page.screenshot({ path: 'artifacts/starter.png' })
  assert.deepEqual(errors, [])
  console.log(await page.locator('output').innerText(), 'artifacts/starter.png')
} finally {
  await browser?.close()
  await server.close()
}
