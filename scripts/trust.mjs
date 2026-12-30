// Development scratch orgs only. The caller supplies developer names, never token content.
import { conn } from "./org.mjs";

export async function writeTrust(type, name, fields, update = false) {
  const fullName = type + "." + name;
  const values = Object.entries(fields)
    .filter(([, value]) => value != null)
    .map(([field, value]) => ({ field: field + "__c", value }));
  const method = update ? "update" : "create";
  const result = await conn.metadata[method]("CustomMetadata", {
    fullName, label: name, values,
  });
  if (String(result.success) !== "true")
    throw Error("Trust " + method + " failed for " + fullName + " " + JSON.stringify(result.errors));
  return fullName;
}

export async function removeTrust(fullName) {
  const result = await conn.metadata.delete("CustomMetadata", fullName);
  if (String(result.success) !== "true") throw Error("Could not remove " + fullName);
}
