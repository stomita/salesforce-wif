// The low-level API also supports the development scripts' negative tests.
export function myDomain(host) {
  if (typeof host !== "string" || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.my\.salesforce\.com\/?$/i.test(host))
    throw new Error("Expected an HTTPS Salesforce My Domain origin.");
  return new URL(host).origin;
}

async function request(url, options, timeout = 15000) {
  try {
    return await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new Error("Salesforce request failed.");
  }
}

export async function exchange(host, clientId, jwt, handler) {
  const origin = myDomain(host);
  if (typeof clientId !== "string" || !clientId.trim() || typeof jwt !== "string" || !jwt.trim())
    throw new Error("Expected client ID and ID token.");
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: jwt,
    subject_token_type: "urn:ietf:params:oauth:token-type:id_token",
    client_id: clientId,
  });
  if (handler) body.set("token_handler", handler);
  const r = await request(origin + "/services/oauth2/token", { method: "POST", body }, 45000);
  const data = await r.json().catch(() => {
    throw new Error("Non-JSON OAuth response.");
  });
  const access = typeof data?.access_token === "string" && data.access_token.trim();
  const refresh = typeof data?.refresh_token === "string" && data.refresh_token.trim();
  const api = (path) => request(origin + "/services/data/v68.0/" + path, {
    headers: { Authorization: "Bearer " + access },
  });
  return {
    status: r.status,
    error: typeof data?.error === "string" && /^[a-z_]{1,50}$/.test(data.error) ? data.error : undefined,
    ok: r.ok && !!access,
    user: typeof data?.id === "string" ? data.id.split("/").pop() : undefined,
    refresh: data?.refresh_token !== undefined,
    scope: data?.scope,
    api,
    revoke: async ({ allowExpired = false } = {}) => {
      if (!access && !refresh) return;
      const res = await request(origin + "/services/oauth2/revoke", {
        method: "POST",
        body: new URLSearchParams({ token: refresh || access }),
      });
      await res.body?.cancel();
      if (res.status === 200) return;
      if (allowExpired && access && !refresh && res.status === 400) {
        const probe = await api("sobjects");
        await probe.body?.cancel();
        if (probe.status === 401) return;
      }
      throw new Error("Revocation failed.");
    },
  };
}
