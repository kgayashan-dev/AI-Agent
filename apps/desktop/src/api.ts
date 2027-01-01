/** The local server's address. The desktop shell passes the port; a plain browser uses the default. */
const port = (window as { nexoraDesktop?: { port?: number } }).nexoraDesktop?.port ?? 4242;

export const API = `http://127.0.0.1:${port}/api/v1`;

/** Sends a request and returns its answer. Throws the server's own message when it refuses. */
export async function call<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Server error ${res.status}`);
  return data as T;
}

/** Stores one picture in the local library and returns its id. */
export async function uploadPicture(picture: { blob: Blob; name: string; description: string }): Promise<string> {
  const query = new URLSearchParams({ name: picture.name, description: picture.description });
  const res = await fetch(`${API}/assets/pictures?${query}`, { method: 'POST', headers: { 'Content-Type': picture.blob.type }, body: picture.blob });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Server error ${res.status}`);
  return data.id;
}

/** Yields the events of a streaming answer as they arrive. */
export async function* readEvents(res: Response): AsyncGenerator<any> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) if (block.startsWith('data: ')) yield JSON.parse(block.slice(6));
  }
}
