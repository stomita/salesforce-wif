public virtual with sharing class WifJwks {
    public virtual Boolean verifies(String token, String endpoint) {
        // Fetch JWKS on each verification to reject removed keys as soon as the issuer stops serving them.
        return Auth.JWTUtil.validateJWTWithKeysEndpoint(token, endpoint, false) != null;
    }
}
