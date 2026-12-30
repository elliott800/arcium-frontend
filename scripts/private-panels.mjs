// Copy the private panels into this checkout's git-ignored paths, for local development.
//   node scripts/private-panels.mjs [dir]     dir (or ARCIUM_PRIVATE_PANELS): the private panels folder, laid out like
//                                             this repo (src/private/..., src/app/api/admin/...). Default: the private
//                                             backend checkout beside this one (../arcium_backend_v3/site_panels/arcium-frontend).
// The server does the same at deploy. Only git-ignored paths are written, so the private code is never committed here.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const src = path.resolve(process.argv[2] || process.env.ARCIUM_PRIVATE_PANELS || '../arcium_backend_v3/site_panels/arcium-frontend');
if (!fs.existsSync(path.join(src, 'src'))) {
  console.log(`no private panels at ${src}: the placeholders stay`);
  process.exit(0);
}
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else files.push(path.relative(src, p));
  }
})(src);
for (const rel of files) {
  const to = path.join(root, rel);
  try {
    execFileSync('git', ['check-ignore', '-q', rel.split(path.sep).join('/')], { cwd: root });
  } catch {
    console.error(`refused: ${rel} is not git-ignored here (private code must never be committed)`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(src, rel), to);
}
console.log(`private panels: ${files.length} files copied`);
