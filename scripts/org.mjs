import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
process.env.SF_DISABLE_LOG_FILE = "true";
process.env.SF_LOG_LEVEL = "fatal";
process.env.SF_DISABLE_TELEMETRY = "true";
// Fixture deployed by dev.sh configure. Subscriber handlers can have any name.
export const devHandler = "WifDevHandler";
export const devHandlerQuery = `SELECT Id, IsEnabled FROM OauthTokenExchangeHandler
  WHERE DeveloperName='${devHandler}' AND NamespacePrefix=null
  AND TokenHandlerApex.Name='WifHandler' AND TokenHandlerApex.NamespacePrefix=null`;
export const alias = process.argv[2];
const cli = realpathSync(
  execFileSync("which", ["sf"], { encoding: "utf8" }).trim(),
);
const { Org } = createRequire(cli)("@salesforce/core");
export async function devOrg(name) {
  if (!/^wif-dev-[a-z0-9-]+$/.test(name))
    throw Error("Specify a wif-dev-* scratch alias");
  const org = await Org.create({ aliasOrUsername: name });
  if (!(await org.isScratch()) || org.isDevHubOrg())
    throw Error("Scratch org required");
  const conn = org.getConnection("68.0");
  const [info] = (await conn.query("SELECT Name,IsSandbox FROM Organization"))
    .records;
  if (!info.IsSandbox || info.Name !== "WIF Development")
    throw Error("Wrong scratch definition");
  return {
    conn,
    host: conn.instanceUrl,
    admin: org.getUsername(),
    orgId: org.getOrgId(),
  };
}
export const { conn, host, admin, orgId } = await devOrg(alias);
export const query = async (q) => (await conn.query(q)).records;
export const record = async (type, id, data) => {
  const obj = conn.sobject(type);
  const res = await (data
    ? id
      ? obj.update({ Id: id, ...data })
      : obj.create(data)
    : obj.destroy(id));
  if (!res.success) throw Error("DML failed");
  return res.id;
};
export const metadata = (type, name) => conn.metadata.read(type, name);
export async function saveMeta(type, data) {
  const result = await conn.metadata.upsert(type, data);
  if (!result.success || result.success === "false")
    throw Error(
      type +
        " " +
        JSON.stringify(result.errors?.map?.((e) => [e.statusCode, e.message])),
    );
  return result;
}
export const one = async (q) => {
  const rows = await query(q);
  if (rows.length !== 1)
    throw Error("Expected one " + q.split("FROM ")[1].split(" ")[0]);
  return rows[0];
};
