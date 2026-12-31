/** The local server's address. The desktop shell passes the port; a plain browser uses the default. */
const port = (window as { nexoraDesktop?: { port?: number } }).nexoraDesktop?.port ?? 4242;

export const API = `http://127.0.0.1:${port}/api/v1`;
