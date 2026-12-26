/**
 * Shared login helper for the API smoke and demo scripts.
 * Credentials come from AUTH_USERNAME/AUTH_PASSWORD, the same variables the
 * application uses. The test-only defaults match .env.example.
 */
export async function authCookie(baseUrl) {
  const username = process.env.AUTH_USERNAME || "admin";
  const password = process.env.AUTH_PASSWORD || "change-me-now";
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`POST /api/auth/login failed with ${response.status}: ${text}`);
  }
  const setCookie = response.headers.get("set-cookie") || "";
  const cookie = setCookie.split(";")[0];
  if (!cookie) throw new Error("login response did not set the session cookie");
  return { cookie, username, response };
}

export function withCookie(headers, cookie) {
  return { ...(headers || {}), Cookie: cookie };
}
