/**
 * Reads a File Tree API reply. A refusal arrives as `{ error: message }`; that
 * message becomes the thrown error's, so the user learns why a folder is missing.
 */
export async function readFileTreeResponse<T>(response: Response): Promise<T> {
  if (response.ok) {
    return await response.json() as T;
  }

  const body = await response.json().catch(() => null) as { error?: unknown } | null;
  throw new Error(typeof body?.error === 'string' && body.error.trim()
    ? body.error
    : 'Unable to load the file tree for this project.');
}
