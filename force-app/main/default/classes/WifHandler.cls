global without sharing class WifHandler extends Auth.Oauth2TokenExchangeHandler {
    private class RejectedException extends Exception {}
    private static final Set<String> ALGORITHMS = new Set<String>{'RS256'};
    private static final Integer CLOCK_SKEW_SECONDS = 60;
    @TestVisible private WifTrust trust = new WifTrust();
    @TestVisible private WifJwks keys = new WifJwks();

    private static Map<String,Object> parse(String part) {
        String b64 = part.replace('-', '+').replace('_', '/');
        while (Math.mod(b64.length(), 4) != 0) b64 += '=';
        return (Map<String,Object>)JSON.deserializeUntyped(EncodingUtil.base64Decode(b64).toString());
    }

    private static String required(Object value) {
        if (!(value instanceof String) || String.isBlank((String)value) || ((String)value).length() > 255)
            throw new RejectedException();
        return (String)value;
    }

    // Issuers can write one audience as a string or as an array (RFC 7519 section 4.1.3).
    private static String audience(Object value) {
        if (value instanceof List<Object> && ((List<Object>)value).size() == 1) value = ((List<Object>)value)[0];
        return required(value);
    }

    private static Long epoch(Object value) {
        if (!(value instanceof Integer || value instanceof Long)) throw new RejectedException();
        return Long.valueOf(String.valueOf(value));
    }

    @TestVisible
    private static void validateTimes(Map<String,Object> claims, Long nowSec) {
        Long latestStart = nowSec + CLOCK_SKEW_SECONDS;
        if (epoch(claims.get('iat')) > latestStart || epoch(claims.get('exp')) <= nowSec ||
            (claims.containsKey('nbf') && epoch(claims.get('nbf')) > latestStart))
            throw new RejectedException();
    }

    private static String trustedEndpoint(String configured) {
        if (String.isBlank(configured) || !configured.startsWith('https://')) throw new RejectedException();
        Url location = new Url(configured);
        if (String.isBlank(location.getHost()) || location.getUserInfo() != null ||
            location.getRef() != null) throw new RejectedException();
        return configured;
    }

    global override Auth.TokenValidationResult validateIncomingToken(
        String appDeveloperName, Auth.IntegratingAppType appType, String incomingToken,
        Auth.OAuth2TokenExchangeType tokenType
    ) {
        try {
            if (appType != Auth.IntegratingAppType.ECA ||
                tokenType != Auth.OAuth2TokenExchangeType.ID_TOKEN || String.isBlank(incomingToken) ||
                incomingToken.length() > 16384 || incomingToken.endsWith('.')) throw new RejectedException();
            List<String> parts = incomingToken.split('\\.');
            if (parts.size() != 3) throw new RejectedException();
            for (String part : parts) {
                if (!Pattern.matches('[A-Za-z0-9_-]+', part) || Math.mod(part.length(), 4) == 1)
                    throw new RejectedException();
            }
            Map<String,Object> header = parse(parts[0]);
            if (!ALGORITHMS.contains(required(header.get('alg'))) || header.containsKey('crit'))
                throw new RejectedException();
            required(header.get('kid'));

            // Only select a configured endpoint before verifying the original compact JWT.
            Map<String,Object> claims = parse(parts[1]);
            OidcProvider__mdt provider = trust.provider(required(claims.get('iss')), audience(claims.get('aud')));
            if (provider == null || !keys.verifies(incomingToken, trustedEndpoint(provider.JwksUrl__c)))
                throw new RejectedException();
            validateTimes(claims, DateTime.now().getTime() / 1000);
            WorkloadIdentity__mdt mapping = trust.identity(provider.Id, required(claims.get('sub')));
            if (mapping == null || !WifConditionEvaluator.allows(mapping.ExtraCondition__c, claims))
                throw new RejectedException();
            String username = required(mapping.TargetUsername__c);
            List<User> targets = [SELECT Id, Username FROM User WHERE Username = :username
                                  AND IsActive = true WITH SYSTEM_MODE LIMIT 2];
            if (targets.size() != 1 || !username.equals(targets[0].Username)) throw new RejectedException();
            return new Auth.TokenValidationResult(true, targets[0].Id, null, null, tokenType, null);
        } catch (Exception e) {
            return new Auth.TokenValidationResult(false);
        }
    }

    global override User getUserForTokenSubject(Id networkId, Auth.TokenValidationResult result,
        Boolean canCreateUser, String appDeveloperName, Auth.IntegratingAppType appType) {
        if (result == null || !result.isValid || networkId != null ||
            appType != Auth.IntegratingAppType.ECA || !(result.getData() instanceof Id)) return null;
        Id target = (Id)result.getData();
        List<User> users = [SELECT Id, Username FROM User WHERE Id = :target AND IsActive = true WITH SYSTEM_MODE];
        return users.isEmpty() ? null : users[0];
    }
}
