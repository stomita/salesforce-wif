import { exchange as start } from "../node/exchange.mjs";

// Development probes can invalidate an existing session before cleanup.
export async function exchange(...args) {
  const session = await start(...args);
  return { ...session, revoke: () => session.revoke({ allowExpired: true }) };
}
