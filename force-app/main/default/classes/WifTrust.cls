// Only the handler's private instance selects the administrator-owned configuration.
public virtual without sharing class WifTrust {
    public virtual Boolean acceptsApp(String label) {
        // The callback supplies a display label. Anchor it to the handler's binding ID.
        List<ExternalClientApplication> matches = applications(label);
        if (matches.size() != 1 || !label.equals(matches[0].MasterLabel) ||
            matches[0].DistributionState != 'Local') return false;
        Id appId = matches[0].Id;
        List<OauthTokenExchHandlerApp> links = bindings(appId);
        if (links.size() != 1 || links[0].ExternalClientApplicationId != appId) return false;
        OauthTokenExchangeHandler h = links[0].OauthTokenExchangeHandler;
        if (!h.IsEnabled || h.NamespacePrefix != null ||
            h.TokenHandlerApex.Name != 'WifHandler' || h.TokenHandlerApex.NamespacePrefix != null) return false;
        List<ExtlClntAppOauthPlcyCnfg> policies = appPolicies(appId);
        return policies.size() == 1 && policies[0].IsTokenExchangeFlowEnabled &&
            policies[0].PermittedUsersPolicyType == 'AdminApprovedPreAuthorized';
    }

    protected virtual List<ExternalClientApplication> applications(String label) {
        return [
            SELECT Id, MasterLabel, DistributionState FROM ExternalClientApplication
            WHERE MasterLabel = :label WITH SYSTEM_MODE LIMIT 2
        ];
    }

    protected virtual List<OauthTokenExchHandlerApp> bindings(Id appId) {
        return [
            SELECT ExternalClientApplicationId, OauthTokenExchangeHandler.DeveloperName,
                   OauthTokenExchangeHandler.NamespacePrefix, OauthTokenExchangeHandler.IsEnabled,
                   OauthTokenExchangeHandler.TokenHandlerApex.Name,
                   OauthTokenExchangeHandler.TokenHandlerApex.NamespacePrefix
            FROM OauthTokenExchHandlerApp
            WHERE ExternalClientApplicationId = :appId OR
                (OauthTokenExchangeHandler.TokenHandlerApex.Name = 'WifHandler' AND
                 OauthTokenExchangeHandler.TokenHandlerApex.NamespacePrefix = null)
            WITH SYSTEM_MODE LIMIT 2
        ];
    }

    protected virtual List<ExtlClntAppOauthPlcyCnfg> appPolicies(Id appId) {
        return [
            SELECT IsTokenExchangeFlowEnabled, PermittedUsersPolicyType
            FROM ExtlClntAppOauthPlcyCnfg WHERE ExternalClientApplicationId = :appId
            WITH SYSTEM_MODE LIMIT 2
        ];
    }

    // SOQL text equality can ignore case. Filter again before counting exact matches.
    public virtual List<OidcProvider__mdt> providers(String issuer, String audience) {
        return [
            SELECT Id, Issuer__c, Audience__c, JwksUrl__c, Enabled__c
            FROM OidcProvider__mdt
            WHERE Enabled__c = true AND Issuer__c = :issuer AND Audience__c = :audience
            WITH SYSTEM_MODE
        ];
    }

    public virtual List<WorkloadIdentity__mdt> identities(Id providerId, String subject) {
        // getAll/getInstance would truncate the condition after 255 characters.
        return [
            SELECT Provider__c, Subject__c, TargetUsername__c, ExtraCondition__c, Enabled__c
            FROM WorkloadIdentity__mdt
            WHERE Enabled__c = true AND Provider__c = :providerId AND Subject__c = :subject
            WITH SYSTEM_MODE
        ];
    }

    public OidcProvider__mdt provider(String issuer, String audience) {
        OidcProvider__mdt match;
        for (OidcProvider__mdt p : providers(issuer, audience)) {
            if (!p.Enabled__c || !issuer.equals(p.Issuer__c) || !audience.equals(p.Audience__c)) continue;
            if (match != null) return null;
            match = p;
        }
        return match;
    }

    public WorkloadIdentity__mdt identity(Id providerId, String subject) {
        WorkloadIdentity__mdt match;
        for (WorkloadIdentity__mdt w : identities(providerId, subject)) {
            if (!w.Enabled__c || w.Provider__c != providerId || !subject.equals(w.Subject__c)) continue;
            if (match != null) return null;
            match = w;
        }
        return match;
    }
}
