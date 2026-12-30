# How Salesforce WIF works

An administrator grants one workload access to one existing Salesforce user by linking a trusted issuer, audience, and subject to a stored username. The job presents a short-lived ID token to Salesforce's [OAuth token exchange endpoint](https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_token_exchange_configure.htm&language=en_US&type=5). Salesforce checks the app, calls the Apex handler, and issues an API session subject to the target user's permissions.

The [setup guide](docs/setup.md) covers deployment and administration. This document explains what the handler trusts, when it denies access, and which decisions remain with Salesforce.

## What belongs to the org

[force-app](force-app) supplies the Apex classes and tests, custom metadata types, layouts, and permission sets. The administrator creates the **local External Client App (ECA)** and **token exchange handler definition** in each org. Keeping the association outside the deployed source lets the administrator control the app, Run As user, default selection, and enabled state independently of Apex changes. There is no post-install script.

The workload needs the trusted My Domain URL and consumer key for that org. The consumer key identifies the app. The ID token proves the workload's identity. One app and one handler serve all issuers. Each org needs its own audience for that app so that an ID token intended for another deployment cannot be used here.

**Run As** selects the account Salesforce uses to execute the handler. **Target Username** selects the account that receives the session. The two users can differ. The execution account needs user administration privileges in the documented configuration. Granting these to the target would unnecessarily expand the job's access. See [execution permissions](docs/setup.md#run-as-permissions).

## Trust records

The source defines two public custom metadata types. Both start empty. Treat anyone who can edit their records as an authentication policy administrator. Keep credentials and private keys out of these records. `WifAdmin` grants read access to the types.

| Record | Selection key | Decision |
|---|---|---|
| `OidcProvider__mdt` | Issuer and Audience | Which HTTPS JWKS endpoint can verify a token for this audience |
| `WorkloadIdentity__mdt` | Provider relationship and Subject | Which Target Username the job can use and which optional Extra Condition it must satisfy |

[WifTrust](force-app/main/default/classes/WifTrust.cls) requires exactly one enabled match at each stage. SOQL can compare text without regard to case, so the handler checks the strings again before counting matches. Case and trailing slashes matter. It uses SOQL for the full condition because custom metadata accessors can truncate long text after 255 characters.

For example, provider A can map `job1` and `job2` to the same integration account. Provider B can map its own `job1` to a different account. A second enabled mapping for A's `job1` blocks access, even if its condition differs. Conditions can restrict a mapping but cannot choose between accounts. Claims such as `email`, `username`, and `user_id` never select the Salesforce user. Follow the [rename procedure](docs/setup.md#rename) before reassigning a username.

## App checks

The Apex callback supplies the app's display label. A label alone is ambiguous, so `WifTrust.acceptsApp` checks all of the following before using an issuer.

1. Exactly one ECA matches the label, including case, and its distribution state is `Local`.
2. Across all associations for that app **or** for any handler backed by the unnamespaced `WifHandler` class, exactly one association exists. It must point to this ECA. Associations on disabled handlers also count.
3. The handler is enabled. Both handler and class have no namespace, and the class is `WifHandler`. The handler's own API name is unrestricted.
4. The ECA has one policy, token exchange is enabled, and the policy requires `AdminApprovedPreAuthorized`.

The administrator makes the handler the app's default so that the workload can omit `token_handler`. Salesforce enforces preauthorization. The handler does not use Run As as a fallback.

## Token validation

[WifHandler](force-app/main/default/classes/WifHandler.cls) implements the two callbacks in [Auth.Oauth2TokenExchangeHandler](https://developer.salesforce.com/docs/platform/apex-ref/references/apex-ref/apex-class-auth-oauth2tokenexchangehandler.html).

1. **Check the envelope.** `validateIncomingToken` accepts only `ID_TOKEN` from an ECA. The compact JWT must have three nonempty base64url parts and at most 16,384 characters. Reject duplicate JSON keys, unsupported algorithms, missing `kid`, and the header parameters `crit`, `jku`, `jwk`, `x5u`, `x5c`, and `b64`. The allowlist contains only `RS256`. Configure the issuer with RSA keys of at least 2,048 bits. There is no support for encrypted JWTs or key discovery from tokens.
2. **Select a candidate provider.** After the app checks, use unverified `iss` and `aud` only to locate an enabled configuration or reject the request. The key URL comes exclusively from that configuration. It must use HTTPS, have a host, and contain no credentials or fragment. Salesforce must also allow the origin in Remote Site Settings.
3. **Verify the original token.** [WifJwks](force-app/main/default/classes/WifJwks.cls) calls `Auth.JWTUtil.validateJWTWithKeysEndpoint` once with the configured URL. A key retrieval or verification failure ends the exchange.
4. **Check the signed claims.** Verify `iss` and `aud` again. The `kid` header and `iss`, `aud`, and `sub` claims must be nonblank strings of up to 255 characters. An audience array fails even if it contains one value. Require integer Unix seconds for `iat`, `exp`, and optional `nbf`. Allow `iat` and `nbf` up to 60 seconds ahead of UTC now. Reject `exp` at or before now, with no grace period.
5. **Apply the mapping.** Resolve the enabled identity for this provider and signed `sub`, then evaluate its optional condition. An untrusted signature can never trigger a condition.
6. **Resolve the user.** Require one active user with the exact stored username. Pass only the user ID in `TokenValidationResult.data`. `getUserForTokenSubject` requires a valid ECA result, no network ID, and an active user at lookup time. It never provisions users or contacts.
7. **Issue the session.** Configure the ECA for `api` only. The workload should check the returned identity and scope and reject a response containing a refresh token. Record only outcomes or failure categories. Tokens, raw responses, claims, and exception messages that can contain them do not belong in logs.

An issuer can use the same signing keys and audience for more than one JWT type. If so, require an issuer-guaranteed distinguishing claim in the condition or decline to trust that issuer. See [OpenID Connect ID token validation](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation) and [RFC 8725 section 3.12](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.12).

## Extra conditions

[WifConditionEvaluator](force-app/main/default/classes/WifConditionEvaluator.cls) is the only component coupled to ForceScript. ForceScript 0.2.0.1 is a required compile-time dependency even if all conditions are unset. Only the administrator's expression becomes code. Verified claims enter `FjsRuntime.evaluate` as a typed `FjsType.OBJECT_MAP` parameter, without interpolation. The runtime has no plugins or external functions. The declared result type is `FjsType.BOOLEAN_VALUE`.

For example, restrict a GitHub workload to a repository ID and either its main branch or a release branch.

```js
claims.repository_id === "12345678" &&
(claims.ref === "refs/heads/main" ||
 claims.ref?.startsWith("refs/heads/release/") === true)
```

A null condition skips evaluation. Whitespace-only expressions, syntax errors, runtime failures, missing values that do not yield Boolean `true`, and non-Boolean results deny access. A string containing `"true"` fails. Expressions cannot relax mandatory checks or override the target account.

Each exchange evaluates at most one expression. The limits are 1,024 characters, 1,024 VM steps, 250 ms of CPU time, and 500,000 bytes of additional heap. The evaluator checks CPU and heap around the whole evaluation as well as applying runtime quotas. It does not rely on a compiled expression cache across transactions.

## Key rotation and session lifetime

The signature check sets `shouldUseCache=false` without retries. Retrying only after failure cannot detect a removed key while a cached copy still verifies the signature. [Salesforce's JWTUtil reference](https://developer.salesforce.com/docs/platform/apex-ref/references/apex-ref/v68.0/apex-class-auth-jwtutil.html) describes cache replacement after successful verification. Issuer-side caching can still delay removal. Do not assume immediate revocation.

A new exchange depends on JWKS availability. Removing a key, disabling a handler, or letting an external token expire does not revoke an existing Salesforce session. A valid bearer token can also be exchanged more than once. [RFC 8693](https://www.rfc-editor.org/rfc/rfc8693.html#section-2.1) leaves the two token lifetimes independent. Keep ID tokens short-lived, protect access to the issuer, and [revoke existing sessions](docs/setup.md#stop) when withdrawing access.
