import {
  orgId,
  query,
  record,
  devHandler,
  metadata,
  saveMeta,
  one,
  admin,
} from "./org.mjs";
const permission = (
  await one("SELECT Id FROM PermissionSet WHERE Name='WifAccess'")
).Id;
for (const [key, name] of [
  ["a", "Minimum Access - API Only Integrations"],
  ["b", "Minimum Access - Salesforce"],
]) {
  const Username = `wif-${key}-${orgId}@example.invalid`;
  let id = (await query(`SELECT Id FROM User WHERE Username='${Username}'`))[0]
    ?.Id;
  if (!id) {
    const ProfileId = (await one(`SELECT Id FROM Profile WHERE Name='${name}'`))
      .Id;
    id = await record("User", null, {
      Username,
      LastName: "Development " + key,
      Alias: "wif" + key,
      Email: Username,
      TimeZoneSidKey: "Asia/Tokyo",
      LocaleSidKey: "en_US",
      EmailEncodingKey: "UTF-8",
      LanguageLocaleKey: "en_US",
      ProfileId,
    });
  }
  if (
    !(
      await query(
        `SELECT Id FROM PermissionSetAssignment WHERE AssigneeId='${id}' AND PermissionSetId='${permission}'`,
      )
    ).length
  )
    await record("PermissionSetAssignment", null, {
      AssigneeId: id,
      PermissionSetId: permission,
    });
  console.log("assigned", key);
}
const policy = "ExtlClntAppOauthConfigurablePolicies";
const policyName = (
  await one(
    "SELECT DeveloperName FROM ExtlClntAppOauthPlcyCnfg WHERE ExternalClientApplication.DeveloperName='WifDev'",
  )
).DeveloperName;
await saveMeta(policy, {
  fullName: policyName,
  commaSeparatedPermissionSet: "WifAccess",
  externalClientApplication: "WifDev",
  isTokenExchangeFlowEnabled: true,
  label: "WIF Development Policy",
  permittedUsersPolicyType: "AdminApprovedPreAuthorized",
});
const p = await metadata(policy, policyName);
if (p.commaSeparatedPermissionSet !== "WifAccess")
  throw Error("ECA permission missing");
const handler = "OauthTokenExchangeHandler";
const h = await metadata(handler, devHandler);
console.log(
  "handler before",
  h.isEnabled,
  h.isProtected,
  h.enablements?.length,
);
await saveMeta(handler, {
  ...h,
  enablements: [
    {
      apexExecutionUser: admin,
      externalClientApp: "WifDev",
      isDefault: true,
    },
  ],
  isEnabled: true,
});
console.log("enabled", (await metadata(handler, devHandler)).isEnabled);
