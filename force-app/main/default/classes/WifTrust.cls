// Only the handler's private instance selects the administrator-owned configuration.
public virtual without sharing class WifTrust {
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
