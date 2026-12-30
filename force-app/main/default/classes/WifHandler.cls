global without sharing class WifHandler extends Auth.Oauth2TokenExchangeHandler {
    private class RejectedException extends Exception {}
    private static final Set<String> ALGORITHMS = new Set<String>{'RS256'};
    private static final Integer CLOCK_SKEW_SECONDS = 60;
    @TestVisible private WifTrust trust = new WifTrust();
    @TestVisible private WifJwks keys = new WifJwks();

    private static Map<String,Object> parse(String part) {
        String b64 = part.replace('-', '+').replace('_', '/');
        while (Math.mod(b64.length(), 4) != 0) b64 += '=';
        String raw = EncodingUtil.base64Decode(b64).toString();
        JSONParser parser = JSON.createParser(raw);
        if (parser.nextToken() != JSONToken.START_OBJECT) throw new RejectedException();
        List<Set<String>> names = new List<Set<String>>{new Set<String>()};
        while (!names.isEmpty()) {
            JSONToken t = parser.nextToken();
            if (t == null) throw new RejectedException();
            if (t == JSONToken.START_OBJECT) names.add(new Set<String>());
            if (t == JSONToken.END_OBJECT) names.remove(names.size()-1);
            if (t == JSONToken.FIELD_NAME && !names[names.size()-1].add(parser.getText()))
                throw new RejectedException();
        }
        if (parser.nextToken() != null) throw new RejectedException();
        return (Map<String,Object>)JSON.deserializeUntyped(raw);
    }

    private static String required(Object value) {
        if (!(value instanceof String) || String.isBlank((String)value) || ((String)value).length() > 255)
            throw new RejectedException();
        return (String)value;
    }

    private static Long epoch(Object value) {
        if (!(value instanceof Integer || value instanceof Long)) throw new RejectedException();
        return Long.valueOf(String.valueOf(value));
    }

    @TestVisible
    private static void validateClaims(Map<String,Object> claims, OidcProvider__mdt provider, Long nowSec) {
        Long latestStart = nowSec + CLOCK_SKEW_SECONDS;
        if (!required(claims.get('iss')).equals(provider.Issuer__c) ||
            !required(claims.get('aud')).equals(provider.Audience__c) ||
            epoch(claims.get('iat')) > latestStart || epoch(claims.get('exp')) <= nowSec ||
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
            if (appType != Auth.IntegratingAppType.ECA || String.isBlank(appDeveloperName) ||
                tokenType != Auth.OAuth2TokenExchangeType.ID_TOKEN || String.isBlank(incomingToken) ||
                incomingToken.length() > 16384 || incomingToken.endsWith('.')) throw new RejectedException();
            List<String> parts = incomingToken.split('\\.');
            if (parts.size() != 3) throw new RejectedException();
            for (String part : parts) {
                if (!Pattern.matches('[A-Za-z0-9_-]+', part) || Math.mod(part.length(), 4) == 1)
                    throw new RejectedException();
            }
            Map<String,Object> header = parse(parts[0]);
            if (!ALGORITHMS.contains(required(header.get('alg'))) || header.containsKey('crit') ||
                header.containsKey('jku') || header.containsKey('jwk') || header.containsKey('x5u') ||
                header.containsKey('x5c') || header.containsKey('b64')) throw new RejectedException();
            required(header.get('kid'));
            if (!trust.acceptsApp(appDeveloperName)) throw new RejectedException();

            // Only select a configured endpoint before verifying the original compact JWT.
            Map<String,Object> claims = parse(parts[1]);
            OidcProvider__mdt provider = trust.provider(required(claims.get('iss')), required(claims.get('aud')));
            if (provider == null || !keys.verifies(incomingToken, trustedEndpoint(provider.JwksUrl__c)))
                throw new RejectedException();
            validateClaims(claims, provider, DateTime.now().getTime() / 1000);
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
