export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export function safeError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error)
  return msg
    .replace(/sk-[a-zA-Z0-9_-]+/g, 'sk-***')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .slice(0, 400)
}
