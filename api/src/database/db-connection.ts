/**
 * Where the API reaches MySQL.
 *
 * With DB_SOCKET_PATH set, the connection goes through the local unix socket.
 * MySQL treats a socket as a secure transport, so a `caching_sha2_password`
 * account can log in even when the server's auth cache is empty (after every
 * MySQL restart). Over plain TCP that first login needs the server's RSA key,
 * which mysql2 refuses to fetch without TLS, and the API cannot start.
 */
export function dbConnectionOptions():
  { socketPath: string } | { host: string; port: number } {
  const socketPath = process.env.DB_SOCKET_PATH?.trim();
  if (socketPath) {
    return { socketPath };
  }

  const port = Number.parseInt(process.env.DB_PORT ?? '3306', 10);
  return {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number.isFinite(port) ? port : 3306,
  };
}
