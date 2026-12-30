// No tokens in arguments, stdout, files or exceptions.
export async function exchange(host, clientId, jwt, handler) {
  if (
    !/^https:\/\/[a-zA-Z0-9.-]+\.my\.salesforce\.com$/.test(host) ||
    !clientId ||
    !jwt
  )
    throw Error("Expected My Domain, client ID and ID token");
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: jwt,
    subject_token_type: "urn:ietf:params:oauth:token-type:id_token",
    client_id: clientId,
  });
  if (handler) body.set("token_handler", handler);
  const r = await fetch(host + "/services/oauth2/token", {
    method: "POST",
    redirect: "error",
    body,
    signal: AbortSignal.timeout(45000),
  });
  const data = await r.json().catch(() => {
    throw Error("Non-JSON OAuth response");
  });
  const api = async (path) =>
    fetch(host + "/services/data/v68.0/" + path, {
      headers: { Authorization: "Bearer " + data.access_token },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  const error = /^[a-z_]{1,50}$/.test(data.error) ? data.error : undefined;
  return {
    status: r.status,
    error,
    ok: r.ok && !!data.access_token,
    user: data.id?.split("/").pop(),
    refresh: !!data.refresh_token,
    scope: data.scope,
    api,
    revoke: async () => {
      if (data.access_token) {
        const res = await fetch(host + "/services/oauth2/revoke", {
          method: "POST",
          redirect: "error",
          body: new URLSearchParams({
            token: data.refresh_token ?? data.access_token,
          }),
        });
        if (!res.ok && (await api("sobjects")).status !== 401)
          throw Error("Revocation failed");
      }
    },
  };
}
