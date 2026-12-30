@IsTest
private class WifHandlerTest {
    private static final Auth.IntegratingAppType ECA = Auth.IntegratingAppType.ECA;
    private static final Auth.OAuth2TokenExchangeType ID_TOKEN = Auth.OAuth2TokenExchangeType.ID_TOKEN;
    private static final String HEADER = '{"alg":"RS256","kid":"k"}';
    private static final String ENDPOINT = 'https://issuer.invalid/jwks';
    private static final Id A = OidcProvider__mdt.SObjectType.getDescribe().getKeyPrefix()+'000000000001';
    private static final Id B = OidcProvider__mdt.SObjectType.getDescribe().getKeyPrefix()+'000000000002';

    private class TrustFixture extends WifTrust {
        List<OidcProvider__mdt> ps = new List<OidcProvider__mdt>();
        List<WorkloadIdentity__mdt> ws = new List<WorkloadIdentity__mdt>();
        Integer lookups = 0;
        public override Boolean acceptsApp(String label) { return 'Dev'.equals(label); }
        public override List<OidcProvider__mdt> providers(String iss, String aud) { return ps; }
        public override List<WorkloadIdentity__mdt> identities(Id provider, String subject) {
            lookups++;
            return ws;
        }
    }
    private class AppFixture extends WifTrust {
        List<ExternalClientApplication> apps = new List<ExternalClientApplication>();
        List<OauthTokenExchHandlerApp> links = new List<OauthTokenExchHandlerApp>();
        List<ExtlClntAppOauthPlcyCnfg> policies = new List<ExtlClntAppOauthPlcyCnfg>();
        protected override List<ExternalClientApplication> applications(String label) { return apps; }
        protected override List<OauthTokenExchHandlerApp> bindings(Id appId) { return links; }
        protected override List<ExtlClntAppOauthPlcyCnfg> appPolicies(Id appId) { return policies; }
    }
    @IsTest static void dedicatedApp() {
        AppFixture f = new AppFixture();
        String id = ExternalClientApplication.SObjectType.getDescribe().getKeyPrefix()+'000000000001';
        f.apps.add((ExternalClientApplication)JSON.deserialize(
            '{"Id":"'+id+'","MasterLabel":"Dev","DistributionState":"Local"}',ExternalClientApplication.class));
        f.links.add((OauthTokenExchHandlerApp)JSON.deserialize(
            '{"ExternalClientApplicationId":"'+id+'","OauthTokenExchangeHandler":'+
            '{"IsEnabled":true,"DeveloperName":"LocalWif","TokenHandlerApex":{"Name":"WifHandler"}}}',
            OauthTokenExchHandlerApp.class));
        Assert.isFalse(f.acceptsApp('Dev'));
        f.policies.add((ExtlClntAppOauthPlcyCnfg)JSON.deserialize(
            '{"IsTokenExchangeFlowEnabled":true,"PermittedUsersPolicyType":"AdminApprovedPreAuthorized"}',
            ExtlClntAppOauthPlcyCnfg.class));
        Assert.isTrue(f.acceptsApp('Dev'));
        OauthTokenExchHandlerApp originalLink = f.links[0];
        f.links.clear();
        f.links.add((OauthTokenExchHandlerApp)JSON.deserialize(
            '{"ExternalClientApplicationId":"'+id+'","OauthTokenExchangeHandler":'+
            '{"IsEnabled":true,"DeveloperName":"LocalWif","TokenHandlerApex":{"Name":"OtherHandler"}}}',
            OauthTokenExchHandlerApp.class));
        Assert.isFalse(f.acceptsApp('Dev'));
        f.links.clear();
        f.links.add((OauthTokenExchHandlerApp)JSON.deserialize(
            '{"ExternalClientApplicationId":"'+id+'","OauthTokenExchangeHandler":'+
            '{"IsEnabled":false,"DeveloperName":"LocalWif","TokenHandlerApex":{"Name":"WifHandler"}}}',
            OauthTokenExchHandlerApp.class));
        Assert.isFalse(f.acceptsApp('Dev'));
        f.links.clear();
        f.links.add((OauthTokenExchHandlerApp)JSON.deserialize(
            '{"ExternalClientApplicationId":"'+id+'","OauthTokenExchangeHandler":'+
            '{"IsEnabled":true,"DeveloperName":"LocalWif","TokenHandlerApex":{"Name":"WifHandler","NamespacePrefix":"other"}}}',
            OauthTokenExchHandlerApp.class));
        Assert.isFalse(f.acceptsApp('Dev'));
        f.links.clear();
        f.links.add(originalLink);
        Assert.isTrue(f.acceptsApp('Dev'));
        Assert.isFalse(f.acceptsApp('dev'));
        f.apps.add(f.apps[0]);
        Assert.isFalse(f.acceptsApp('Dev'));
        f.apps.remove(1);
        f.links.add(f.links[0]);
        Assert.isFalse(f.acceptsApp('Dev'));
        f.links.clear();
        Assert.isFalse(f.acceptsApp('Dev'));
    }
    private class KeyFixture extends WifJwks {
        Boolean valid = true;
        Integer calls = 0;
        public override Boolean verifies(String token, String endpoint) {
            calls++;
            Assert.areEqual(ENDPOINT, endpoint);
            return valid;
        }
    }
    private class Fixture {
        WifHandler handler = new WifHandler();
        TrustFixture store = new TrustFixture();
        KeyFixture verifier = new KeyFixture();
        Fixture() {
            handler.trust = store;
            handler.keys = verifier;
            store.ps.add(new OidcProvider__mdt(Id=A, Issuer__c='https://issuer.invalid',
                Audience__c='test', JwksUrl__c=ENDPOINT, Enabled__c=true));
            store.ws.add(new WorkloadIdentity__mdt(Provider__c=A, Subject__c='Workload',
                TargetUsername__c=UserInfo.getUserName(), Enabled__c=true));
        }
        Auth.TokenValidationResult validate(Map<String,Object> payload) {
            return handler.validateIncomingToken('Dev', ECA, compact(HEADER, JSON.serialize(payload)), ID_TOKEN);
        }
    }
    private static Map<String,Object> claims() {
        Long sec = System.now().getTime()/1000;
        return new Map<String,Object>{'iss'=>'https://issuer.invalid','sub'=>'Workload','aud'=>'test',
            'iat'=>sec-1,'nbf'=>sec-1,'exp'=>sec+300,'env'=>'ci','username'=>'ignored','user_id'=>'ignored'};
    }
    private static String encode(String raw) {
        return EncodingUtil.base64Encode(Blob.valueOf(raw)).replace('+','-').replace('/','_').replace('=','');
    }
    private static String compact(String header, String payload) {
        return encode(header)+'.'+encode(payload)+'.AA';
    }
    @IsTest static void mappingAndApp() {
        Fixture f = new Fixture();
        Map<String,Object> c = claims();
        c.remove('nbf');
        Auth.TokenValidationResult r = f.validate(c);
        Assert.isTrue(r.isValid);
        Assert.areEqual(UserInfo.getUserId(),r.getData());
        Assert.areEqual(UserInfo.getUserId(), f.handler.getUserForTokenSubject(null,r,false,'Dev',ECA).Id);
        Assert.isNull(f.handler.getUserForTokenSubject(UserInfo.getUserId(),r,false,'Dev',ECA));
        Assert.isNull(f.handler.getUserForTokenSubject(null,r,false,'Dev',null));
        r.isValid=false;
        Assert.isNull(f.handler.getUserForTokenSubject(null,r,true,'Dev',ECA));
        Assert.isNull(f.handler.getUserForTokenSubject(null,null,true,'Dev',ECA));
        String token=compact(HEADER, JSON.serialize(c));
        Assert.isFalse(f.handler.validateIncomingToken('Other',ECA,token,ID_TOKEN).isValid);
        Assert.isFalse(f.handler.validateIncomingToken('Dev',null,token,ID_TOKEN).isValid);
        Assert.isFalse(f.handler.validateIncomingToken('Dev',ECA,token,null).isValid);
        Assert.isFalse(new WifTrust().acceptsApp('no-app-'+UserInfo.getUserId()));
        Assert.isNull(new WifTrust().provider('absent-'+UserInfo.getUserId(),'absent'));
        Assert.isNull(new WifTrust().identity(A,'absent-'+UserInfo.getUserId()));
    }
    @IsTest static void clockBoundaries() {
        Fixture f = new Fixture();
        Long nowSec = 1800000000L;
        for (String field : new List<String>{'iat','nbf','exp'}) {
            for (Integer offset : new List<Integer>{-1,0,1,30,59,60,61}) {
                Map<String,Object> c = claims();
                c.put('iat',nowSec);
                c.remove('nbf');
                c.put('exp',nowSec+300);
                c.put(field,nowSec+offset);
                Boolean accepted = true;
                try { WifHandler.validateClaims(c,f.store.ps[0],nowSec); }
                catch (Exception e) { accepted = false; }
                Assert.areEqual(field == 'exp' ? offset > 0 : offset <= 60, accepted, field+' '+offset);
            }
        }
    }
    @IsTest static void claimsAndTime() {
        Fixture f = new Fixture();
        for (String k : new List<String>{'iss','sub','aud','iat','exp'}) {
            Map<String,Object> c=claims();
            c.remove(k);
            Assert.isFalse(f.validate(c).isValid,k);
        }
        for (String k : new List<String>{'iss','sub','aud','iat','exp','nbf'}) {
            for (Object value : new List<Object>{null,true,'',new List<String>{'test'}}) {
                Map<String,Object> c=claims();
                c.put(k,value);
                Assert.isFalse(f.validate(c).isValid,k);
            }
        }
        Map<String,Object> wrong=new Map<String,Object>{'iss'=>'https://Issuer.invalid','sub'=>'workload',
            'aud'=>'Test','iat'=>claims().get('exp'),'nbf'=>claims().get('exp'),'exp'=>System.now().getTime()/1000};
        for (String k: wrong.keySet()) {
            Map<String,Object> c=claims();
            c.put(k,wrong.get(k));
            Assert.isFalse(f.validate(c).isValid,k);
        }
        for (String k : new List<String>{'iat','exp','nbf'}) {
            Map<String,Object> c=claims();
            c.put(k,String.valueOf(c.get(k)));
            Assert.isFalse(f.validate(c).isValid);
        }
    }
    @IsTest static void malformedAndUntrusted() {
        Fixture f = new Fixture();
        String payload=JSON.serialize(claims());
        for(String token : new List<String>{null,'x','a.b.c','e30.e30.','AA.AA.AA.AA','aa.++.aa',
            'a'.repeat(16385),compact(HEADER,'[]'),compact(HEADER,'{}{}'),compact(HEADER,payload+'.'),
            compact(HEADER,'{"outer":[{"a":1,"a":2}]}'),
            compact(HEADER,payload.substring(0,payload.length()-1)+',"sub":"Workload"}')}) {
            Assert.isFalse(f.handler.validateIncomingToken('Dev',ECA,token,ID_TOKEN).isValid);
        }
        for(String h : new List<String>{'{}','{"alg":"RS256"}','{"kid":"k"}',
            '{"alg":"RS256","alg":"RS256","kid":"k"}','{"alg":"rs256","kid":"k"}',
            '{"alg":"none","kid":"k"}','{"alg":"HS256","kid":"k"}','{"alg":"ES256","kid":"k"}'}) {
            Assert.isFalse(f.handler.validateIncomingToken('Dev',ECA,compact(h,payload),ID_TOKEN).isValid);
        }
        for(String k:new List<String>{'jwk','jku','x5u','x5c','crit','b64'}) {
            String h='{"kid":"k","alg":"RS256","'+k+'":false}';
            Assert.isFalse(f.handler.validateIncomingToken('Dev',ECA,compact(h,payload),ID_TOKEN).isValid);
        }
        for(String endpoint : new List<String>{null,'http://bad.invalid','https://a@bad.invalid','https://bad.invalid/#x'}) {
            f.store.ps[0].JwksUrl__c=endpoint;
            Assert.isFalse(f.validate(claims()).isValid);
        }
        Assert.areEqual(0,f.verifier.calls);
        f.store.ps[0].JwksUrl__c=ENDPOINT;
        f.verifier.valid=false;
        Assert.isFalse(f.validate(claims()).isValid);
        Assert.areEqual(1,f.verifier.calls);
        Assert.areEqual(0,f.store.lookups);
        f.handler.keys=new WifJwks();
        Assert.isFalse(f.validate(claims()).isValid);
        Assert.areEqual(0,f.store.lookups);
    }
    @IsTest static void uniquenessAndIsolation() {
        Fixture f = new Fixture();
        OidcProvider__mdt p = f.store.ps[0].clone(false);
        p.Id=B;
        f.store.ps.add(p);
        Assert.isFalse(f.validate(claims()).isValid);
        Assert.areEqual(0,f.verifier.calls);
        p.Enabled__c=false;
        Assert.isTrue(f.validate(claims()).isValid);
        p.Enabled__c=true;
        p.Issuer__c='https://Issuer.invalid';
        Assert.isTrue(f.validate(claims()).isValid);
        Map<String,Object> other=claims();
        other.put('iss',p.Issuer__c);
        Assert.isFalse(f.validate(other).isValid);
        WorkloadIdentity__mdt w=f.store.ws[0].clone(false);
        w.Provider__c=B;
        f.store.ws.add(w);
        Assert.isTrue(f.validate(other).isValid);
        w.Provider__c=A;
        w.ExtraCondition__c='false';
        Assert.isFalse(f.validate(claims()).isValid);
        w.Enabled__c=false;
        Assert.isTrue(f.validate(claims()).isValid);
        w.Enabled__c=true;
        w.Subject__c='workload';
        Assert.isTrue(f.validate(claims()).isValid);
        f.store.ws[0].Enabled__c=false;
        Assert.isFalse(f.validate(claims()).isValid);
        f.store.ws[0].Enabled__c=true;
        f.store.ps[0].Enabled__c=false;
        Assert.isFalse(f.validate(claims()).isValid);
    }
    @IsTest static void inactiveTarget() {
        Fixture f=new Fixture();
        f.store.ws[0].TargetUsername__c='absent-'+UserInfo.getUserId()+'@example.invalid';
        Assert.isFalse(f.validate(claims()).isValid);
        User u=new User(Username='wif-'+System.now().getTime()+'@example.invalid',Alias='wiftest',
            LastName='test', Email='test@example.invalid',ProfileId=UserInfo.getProfileId(),
            TimeZoneSidKey='Asia/Tokyo',LanguageLocaleKey='en_US',EmailEncodingKey='UTF-8',LocaleSidKey='en_US');
        insert as system u;
        f.store.ws[0].TargetUsername__c=u.Username;
        Auth.TokenValidationResult r=f.validate(claims());
        Assert.areEqual(u.Id,r.getData());
        u.IsActive=false;
        update as system u;
        Assert.isNull(f.handler.getUserForTokenSubject(null,r,false,'Dev',ECA));
        Assert.isFalse(f.validate(claims()).isValid);
    }
    @IsTest static void conditions() {
        Fixture f=new Fixture();
        for(String expr:new List<String>{'false','claims.env === "prod"','claims.missing.value',
            'claims.env','"true"','1','null','claims.','claims.missing','true'+' '.repeat(260)+'&& false'}) {
            f.store.ws[0].ExtraCondition__c=expr;
            Assert.isFalse(f.validate(claims()).isValid,expr);
        }
        f.store.ws[0].ExtraCondition__c='claims.env === "ci"';
        Assert.isTrue(f.validate(claims()).isValid);
    }
    @IsTest static void budgetBoundaries() {
        Assert.isTrue(WifConditionEvaluator.withinBudget(250,500000));
        Assert.isFalse(WifConditionEvaluator.withinBudget(251,500000));
        Assert.isFalse(WifConditionEvaluator.withinBudget(250,500001));
        Map<String,Object> c=claims();
        c.put('large','x'.repeat(10000));
        String expr='true'+' '.repeat(1012)+'&& true ';
        Assert.areEqual(1024,expr.length());
        Assert.isTrue(WifConditionEvaluator.allows(expr,c));
        Assert.isFalse(WifConditionEvaluator.allows(expr+' ',c));
        Assert.isFalse(WifConditionEvaluator.allows(' ',c));
        Assert.isTrue(WifConditionEvaluator.allows('claims.large.length === 10000',c));
        String loopExpr='(() => { let n=0; while (n < claims.n) { n++; } return true; })()';
        c.put('n',1);
        Assert.isTrue(WifConditionEvaluator.allows(loopExpr,c));
        c.put('n',2000);
        Assert.isFalse(WifConditionEvaluator.allows(loopExpr,c));
    }
    @IsTest static void tokenSizeBoundary() {
        Fixture f=new Fixture();
        Map<String,Object> c=claims();
        c.put('large','x'.repeat(10000));
        f.store.ws[0].ExtraCondition__c='claims.large.length === 10000';
        Assert.isTrue(f.validate(c).isValid);
        c.put('large','x'.repeat(13000));
        Assert.isFalse(f.validate(c).isValid);
        Assert.areEqual(1,f.verifier.calls);
    }
}
