// Run from the repository root with CHROME set to a Chromium executable.
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'

const coast=await readFile('media/coast-aerial.jpg','base64')
const html=`<!doctype html>
<style>
  :root { --paper:#eef8f8; --ink:#082f42; --accent:#047e82; --line:#62bbb9; }
  @media (prefers-color-scheme: dark) {
    :root { --paper:#092331; --ink:#f1fafa; --accent:#78e4d9; --line:#398289; }
  }
  body {
    margin:0; height:100vh; display:grid; align-content:center; padding-left:40px;
    background:var(--paper); color:var(--ink); font-family:"Helvetica Neue",Arial,sans-serif;
  }
  img {
    position:absolute; right:-54px; top:-98px; width:570px;
    mask-image:linear-gradient(102deg,transparent 16%,#000 48%);
  }
  svg { position:absolute; inset:0; color:var(--line); opacity:.4; }
  h1 { position:relative; margin:0; font-size:58px; letter-spacing:-1.4px; line-height:1.1; }
  p { position:relative; margin:10px 0 0 3px; font-size:24px; letter-spacing:-.6px; color:var(--accent); }
</style>
<img src="data:image/jpeg;base64,${coast}">
<svg viewBox="0 0 960 192" fill="none" stroke="currentColor" stroke-width=".8">
  ${Array.from({length:14},(_,i)=>`<path transform="translate(${i*8} ${i*3})"
    d="M415 -70 C422 17 585 -43 549 65 S437 120 414 173 S320 229 328 268"/>`).join('')}
</svg>
<h1>three-waterworks</h1>
<p>by <strong>Voyager</strong></p>`

const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true})
try{
  for(const colorScheme of ['light','dark']){
    const page=await browser.newPage({colorScheme,viewport:{width:960,height:192},deviceScaleFactor:2})
    await page.setContent(html)
    await page.screenshot({path:`media/header-${colorScheme}.jpg`,quality:96})
    await page.close()
  }
}finally{
  await browser.close()
}
