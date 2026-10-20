/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS is required for the Node preload and build tools. */
const fs = require('node:fs'), path = require('node:path'), { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..'), req = createRequire(path.join(root, 'package.json'));
const postcss = createRequire(req.resolve('@tailwindcss/postcss'))('postcss'), tailwind = req('@tailwindcss/postcss');
const from = path.join(root, 'app/globals.css');
postcss([tailwind({ base: root, optimize: false })]).process(fs.readFileSync(from, 'utf8'), { from }).then(r => fs.writeFileSync(path.join(root, '.local/mobile-auth-acceptance/public/product.css'), r.css)).catch(e => { console.error(e); process.exitCode = 1; });
