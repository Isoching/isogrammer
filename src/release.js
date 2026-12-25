import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const { version } = JSON.parse(read('package.json'));
const backend = createHash('sha256').update(version);
for (const dir of ['src', 'src/csl', 'data', 'browser', 'desktop']) {
  for (const name of readdirSync(new URL(dir + '/', root)).sort()) {
    if (/\.(js|json|csl|xml|cs)$/.test(name)) backend.update(dir + '/' + name).update(read(dir + '/' + name));
  }
}

// Word gets a single release for the lifetime of the server, even when the
// source directory is being edited. HTTP development previews can read edits.
export function createRelease(files, preview = false) {
  const names = [...new Set(files)].sort();
  function snapshot() {
    const hash = backend.copy();
    const assets = new Map();
    for (const name of names) {
      const bytes = read('public/' + name);
      assets.set(name, bytes);
      hash.update(name).update(bytes);
    }
    const revision = hash.digest('hex').slice(0, 16);
    const html = assets.get('index.html').toString('utf8')
      .replace('__ISOGRAMMER_VERSION__', version).replace('__ISOGRAMMER_REVISION__', revision);
    assets.set('index.html', Buffer.from(html));
    return { info: { version, revision }, assets };
  }
  const release = snapshot();
  return {
    info: () => preview ? snapshot().info : release.info,
    asset: name => !preview ? release.assets.get(name) :
      name === 'index.html' ? snapshot().assets.get(name) : read('public/' + name)
  };
}
