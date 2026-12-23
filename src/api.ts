let sessionBearerToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionBearerToken = token;
}

export function getSessionToken(): string | null {
  return sessionBearerToken;
}

export async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (sessionBearerToken) {
    headers.set('Authorization', `Bearer ${sessionBearerToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text };
  }

  if (!res.ok) {
    const err = new Error(parsed?.error || `Erreur HTTP ${res.status}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }

  return parsed as T;
}
