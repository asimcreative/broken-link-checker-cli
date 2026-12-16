// Local HTTP server for tests. Nothing in the test suite touches the internet.
import http from 'node:http';

/**
 * Starts a server on a random port. `routes` is a function receiving the
 * base URL and returning a map of path -> route. A route is either a
 * handler (req, res) or { status, headers, body }.
 */
export async function startServer(routes) {
  const log = [];
  let table = {};
  const server = http.createServer((req, res) => {
    log.push({ method: req.method, url: req.url, headers: req.headers });
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const route = table[req.url] ?? table[pathname];
    if (typeof route === 'function') return route(req, res);
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/html' });
      return res.end('<h1>Not found</h1>');
    }
    const { status = 200, headers = {}, body = '' } = route;
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  table = routes(base);
  return {
    base,
    log,
    requests: (path) => log.filter((entry) => entry.url === path),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

/** A port with nothing listening on it. */
export async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
