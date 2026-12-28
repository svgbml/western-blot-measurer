// Makes the finished program in dist/: one file that opens with a double click.
// The content security policy makes the browser refuse every connection except to its own updates and the addresses in tool.js.
const fs = require('node:fs');
const TOOL = require('./tool.js');
const hosts = [`https://raw.githubusercontent.com/svgbml/${TOOL.id}/program/`, ...TOOL.connect]; // the first is for updates
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src ${hosts.join(' ')}; form-action 'none'; base-uri 'none'">`;
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');
const html = read('index.html').replace('<!-- CSP -->', () => csp)
  .replace(/<link rel="stylesheet" href="(.+?)">/g, (_, f) => `<style>\n${read(f)}</style>`)
  .replace(/<script src="(.+?)"><\/script>/g, (_, f) => `<script>\n${read(f)}</script>`);
fs.mkdirSync(`${__dirname}/dist`, { recursive: true });
fs.writeFileSync(`${__dirname}/dist/${TOOL.file}`, html);
console.log(`dist/${TOOL.file}  ${(html.length / 1024).toFixed(0)} kB`);
