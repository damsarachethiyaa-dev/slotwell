export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiError(0, "No connection to the server. Check your internet and try again.");
  }
  const answer = await res.json().catch(() => ({ error: "The server gave no clear answer. Please try again." }));
  if (!res.ok) throw new ApiError(res.status, answer.error);
  return answer as T;
}
