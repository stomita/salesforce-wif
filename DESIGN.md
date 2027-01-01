# How Salesforce WIF works

WIF lets a workload sign in to Salesforce with an ID token from the platform it runs on, so nobody has to store a Salesforce secret. A workload is any program that runs without a person signing in, such as a CI job, a function, or a container.

This document explains how WIF checks a token, how it chooses the Salesforce user, and what it leaves to Salesforce. The [setup guide](docs/setup.md) covers deployment and administration.

## The idea

A workload asks its platform, such as GitHub Actions, AWS, or Google Cloud, for an ID token. The token is a short-lived, signed statement of which workload this is. The workload sends it to Salesforce and receives a session for one Salesforce user.

Salesforce provides the exchange itself but does not know which outside workloads to trust. It asks an Apex class, the token exchange handler. WIF is that handler. It answers one question: which Salesforce user, if any, may this workload act as?

The administrator writes the answer in advance, in two kinds of custom metadata records.

| Record | What the administrator states |
|---|---|
| OIDC Provider (`OidcProvider__mdt`) | I trust tokens from this issuer, made for this audience, and signed with the keys at this URL. |
| Workload Identity (`WorkloadIdentity__mdt`) | From that issuer, the workload with this subject may act as this Salesforce user, optionally only under this extra condition. |

Nothing in a token can change these answers. In particular, WIF ignores claims such as `email` or `username` when it chooses the user.

## How a token is checked

[WifHandler](force-app/main/default/classes/WifHandler.cls) takes these steps in order and rejects the token at the first failure.

1. **Read the token.** It must be an ID token signed with `RS256` and made for one audience.
2. **Find the OIDC Provider record** that has the token's issuer and audience.
3. **Verify the signature** with the issuer's public keys. WIF fetches them from the URL in the OIDC Provider record, never from an address in the token.
4. **Check the times.** The token must not be expired or dated in the future.
5. **Find the Workload Identity record** that belongs to that OIDC Provider and has the token's subject.
6. **Check the [extra condition](#extra-conditions)**, if the record has one.
7. **Find the user** named in the record. The user must be active.

In steps 2 and 5, the text must match exactly, including letter case, and exactly one enabled record must match. WIF never guesses between two candidates.

## What Salesforce decides

WIF only names the user. Salesforce handles the rest.

- **Which apps can use WIF.** Only External Client Apps that an administrator has connected to the handler.
- **Who may use the app.** Only users that the app's policy allows.
- **What the session can do.** The app's scopes and the user's own permissions set the limits.

The [setup command](docs/setup.md#2-install-and-configure-wif) configures the app this way.

## After the exchange

Once the exchange succeeds, the workload has an ordinary Salesforce session. The session has its own lifetime, separate from that of the ID token, and WIF is not involved in it. Disabling a Workload Identity therefore stops new sessions but does not end open ones. The setup guide explains [how to stop a workload completely](docs/setup.md#stop).

## Who needs which permissions

- **Target users** are the users that workloads act as. You can use a separate user for each Workload Identity and give it only the permissions its workload needs.
- **The Run As user** runs the handler inside Salesforce. There is one per connected app. Its permissions do not pass to the workloads.
- **Administrators of WIF** can edit OIDC Providers and Workload Identities. They decide who can sign in as whom, so give this access only to people you would trust as security administrators.

## Extra conditions

Extra conditions control access by the attributes of the workload's identity. The subject identifies the workload. The other claims in the ID token describe it further, such as the repository, branch, and environment of a GitHub Actions job. An administrator can require particular values of these claims in addition to the subject.

The condition is an expression in [ForceScript](https://github.com/stomita/forcescript), in which `claims` holds the claims of the verified token. This one accepts a GitHub Actions job only from one repository, and only on its `main` branch or a branch whose name starts with `release/`.

```js
claims.repository_id === "12345678" &&
(claims.ref === "refs/heads/main" ||
 claims.ref?.startsWith("refs/heads/release/") === true)
```

WIF accepts the workload only if the expression evaluates to Boolean `true`. On an error or any other result, such as the string `"true"`, WIF rejects the token. A condition can restrict its Workload Identity further but cannot select a different user.

The expression can only read the claims. It has no access to Salesforce data, and WIF limits its length and running time.

## What is deployed

Deploying [force-app](force-app) adds these parts to the org.

- The Apex classes of the handler and their tests
- The custom metadata types **OIDC Provider** and **Workload Identity**
- The permission set **WIF Access** for target users, which gives API access

The administrator then creates the app, the handler definition, and the records, as described in the [setup guide](docs/setup.md).
