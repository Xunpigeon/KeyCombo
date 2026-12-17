/**
 * Minimal static server for the browser preview page.
 * Browsers refuse to load ES modules from file:// URLs, so serve the built
 * renderer output over http instead:
 *
 *   npm run build && npm run preview:web
 *   -> http://127.0.0.1:4173/preview.html
 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..', 'out', 'renderer')
const port = Number(process.env.PORT || 4173)

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8'
}

const server = http.createServer((request, response) => {
  const requested = decodeURIComponent((request.url || '/').split('?')[0])
  const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '')
  const target = path.join(root, relative)

  if (!target.startsWith(root)) {
    response.writeHead(403).end('forbidden')
    return
  }

  fs.readFile(target, (error, data) => {
    if (error) {
      response.writeHead(404).end('not found')
      return
    }
    response.writeHead(200, {
      'content-type': contentTypes[path.extname(target)] || 'application/octet-stream',
      'cache-control': 'no-store'
    })
    response.end(data)
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`FallKeys preview: http://127.0.0.1:${port}/preview.html`)
})
