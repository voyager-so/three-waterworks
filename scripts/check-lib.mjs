// Refuse stale output after a rename without deleting anything from the checkout.
import { readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { join, relative } from 'node:path'

async function files(root) {
  const entries = await readdir(root, {recursive:true, withFileTypes:true})
  return entries.filter(e=>!e.isDirectory()).map(e=>relative(root,join(e.parentPath,e.name)))
}
const expected = (await files('src'))
  .filter(name=>name.endsWith('.ts') && !name.endsWith('.d.ts'))
  .flatMap(name=>[name.slice(0,-3)+'.js', name.slice(0,-3)+'.d.ts'])
assert.deepEqual((await files('lib')).sort(),expected.sort(),
  'The lib directory must match src. Inspect stale output or pack from a fresh checkout.')
