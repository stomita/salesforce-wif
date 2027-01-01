# Set up the app and handler by hand

`sf wif setup` does everything on this page for you. Follow these steps instead of [step 2 of the setup guide](setup.md#2-install-and-configure-wif) if you want to do the work in Setup, or if the command cannot be used in your org.

Use Lightning Experience, and use **Quick Find** to open each page.

## 1. Install WIF

Replace `your-org` with the alias of your CLI login to the org. Install ForceScript first, because WIF needs it.

```bash
sf package install --package 04tg8000000pGltAAE -o your-org --wait 15 --publish-wait 10 --security-type AdminsOnly
sf package install --package 04tgL000000vSdtQAE -o your-org --wait 15 --publish-wait 10 --security-type AdminsOnly
```

<a id="source"></a>

If the org has a registered namespace, it cannot install these packages. Deploy [ForceScript from source](https://github.com/stomita/forcescript#installation-and-testing), and then WIF.

```bash
git clone https://github.com/stomita/salesforce-wif.git
cd salesforce-wif
sf project deploy start --source-dir force-app -o your-org
```

## 2. Create the app

One app can serve all your workloads. Salesforce describes the settings in its [token exchange guide](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_integrate.htm&language=en_US&type=5).

1. Open **External Client App Manager** and click **New External Client App**. Enter a name, API name, and contact email. Set **Distribution State** to **Local**.
2. Expand **API (Enable OAuth Settings)** and enable OAuth. Salesforce requires a callback URL, but this flow does not use it. Enter an HTTPS URL that your organization controls.
3. Select the scope **Manage user data via APIs (api)**, which covers the REST API and most `sf` commands. Add others if your workloads need them.
4. Select **Enable Token Exchange Flow**. Salesforce also selects **Require Secret for Token Exchange Flow**. Clear that checkbox, because the workload has no secret. Create the app.
5. Open the app's **Policies → Edit → OAuth Policies**. Set **Permitted Users** to **Admin approved users are pre-authorized** and confirm. Move **WIF Access**, a permission set included with WIF, to **Selected Permission Sets**. You can select a profile or another permission set instead.
6. In the same place, select **Enable Token Exchange Flow** and save.

## 3. Get the values for the workload

Open the app's **Settings → OAuth Settings → Consumer Key and Secret**.

Give the workload's owner the **Consumer Key** and the org's URL from **My Domain**, such as `https://example.my.salesforce.com`. The workload does not need the consumer secret.

## 4. Create the handler

1. In **Token Exchange Handlers**, click [Create Token Exchange Handler](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_handler_define.htm&language=en_US&type=5). Enter any name, API name, and description, such as `Local WIF` and `LocalWif`.
2. Select only **ID Token**. Leave user and contact creation turned off.
3. Clear **Create Apex class template**. In **Apex Class**, select `WifHandler`. Click **Save**.
4. In the list, open the handler's row menu and choose **View Details**. Under **Enabled Apps**, click [Enable New App](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_token_exchange_enable.htm&language=en_US&type=5). Select **External Client App → Next**, then the app from step 2.
5. For **Run As**, select an active system administrator, such as yourself. Salesforce runs the handler as this user. It is not the user the workload acts as. You can also use a [dedicated account](setup.md#run-as-permissions).
6. Make the handler the default for the app and click **Done**. Return to the list and choose **Enable** from the row menu.

Continue with [step 3 of the setup guide](setup.md#3-prepare-the-target-user). If you selected a profile or a permission set other than **WIF Access** in step 2, make sure that the target user has it and has API access.
