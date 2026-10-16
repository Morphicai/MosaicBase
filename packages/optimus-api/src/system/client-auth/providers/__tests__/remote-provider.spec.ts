import "./federation-test-runtime";
import { createServer, Server } from "http";
import { generateKeyPairSync, createPublicKey } from "crypto";
import { AuthProviderConnection, AuthProviderTransaction, AUTH_PROVIDER_PROTOCOL } from "@mosaic-base/auth-provider-contract";
import { RemoteProviderDriver } from "../remote-provider";
import { joseLibrary } from "../federation-libraries";

function transaction(): AuthProviderTransaction {
    return { transactionId: "remote-tx", realmKey: "shop", connectionId: "remote-1", driverKey: "remote-provider",
        createdAt: new Date(), expiresAt: new Date(Date.now()+60000), context: { identityDomainId: "d1" } };
}

describe("RemoteProviderDriver independently signed HTTP assertions",()=>{
    let server:Server,base:string,received:any,override:any,afterResponse:()=>void,cachedProof:string;
    let rotated = false;
    const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
    const wrongKey=generateKeyPairSync("rsa",{modulusLength:2048}).privateKey;
    beforeAll(async()=>{
        server=createServer(async(req,res)=>{
            res.setHeader("content-type","application/json");
            if(req.url==="/jwks"){res.end(JSON.stringify({keys:[{...createPublicKey(rotated?wrongKey:privateKey).export({format:"jwk"}),kid:rotated?"rotated-key":"remote-key",alg:"RS256",use:"sig"}]}));return;}
            const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));
            received={authorization:req.headers.authorization,body:JSON.parse(Buffer.concat(chunks).toString())};
            const body=received.body,now=Math.floor(Date.now()/1000);
            const payload={protocol:AUTH_PROVIDER_PROTOCOL,context:body.context,identity:{connectionId:"remote-1",issuer:base+"/issuer",subject:"user-1",authenticatedAt:new Date().toISOString(),evidence:{protocol:"private-credential"},profile:{nickname:"Remote User"}},...override.payload};
            const proof=cachedProof || await new (joseLibrary().SignJWT)(payload).setProtectedHeader({alg:"RS256",typ:"optimus-credential+jwt",kid:rotated?"rotated-key":"remote-key"})
                .setIssuer(base+"/issuer").setSubject("private-sso").setAudience(override.audience||"optimus-api").setIssuedAt(now).setExpirationTime(now+30).setJti(body.context.transactionId+"-proof").sign(rotated||override.wrongKey?wrongKey:privateKey);
            cachedProof=proof;afterResponse();res.end(JSON.stringify({proof}));
        });
        await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));base=`http://127.0.0.1:${(server.address()as any).port}`;
    });
    afterAll(async()=>{await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));});
    beforeEach(()=>{override={};afterResponse=()=>{};cachedProof="";received=null;rotated=false;});
    function driver(grants=["identity:assert"]){
        const service={key:"private-sso",enabled:true,grants,baseUrl:base};
        const services={findOne:jest.fn(async()=>service)} as any;
        const tokens={issue:jest.fn(()=>"caller-token")}as any;
        const consumed=new Set<string>();const state={reserveProviderProof:jest.fn(async(_service:string,id:string)=>{if(consumed.has(id))return false;consumed.add(id);return true;})}as any;
        return{subject:new RemoteProviderDriver(services,tokens,{get:(_k:string,v:string)=>v}as any,{createLog:async()=>{}}as any,state),service,state,tokens};
    }
    function connection():AuthProviderConnection{return{connectionId:"remote-1",connectionKey:"private-sso-main",driverKey:"remote-provider",publicConfig:{remoteService:"private-sso",endpoint:base+"/credentials/complete",issuer:base+"/issuer",jwksUrl:base+"/jwks",timeoutMs:1000},secrets:{mustStayLocal:"never"}};}
    async function begin(subject:RemoteProviderDriver,c:AuthProviderConnection){const tx=transaction();const started=await subject.begin(c,tx);tx.context={...tx.context,...started.transactionContext};return tx;}
    it("binds credentials to the exact context and only accepts the supplier's independent proof",async()=>{
        const{subject,tokens}=driver(),c=connection(),tx=await begin(subject,c);
        const identity=await subject.complete(c,tx,{password:"fixture-password"});
        expect(identity).toMatchObject({issuer:base+"/issuer",subject:"user-1",evidence:{protocol:"remote-credential-jws",algorithm:"RS256"}});
        expect(tokens.issue).toHaveBeenCalledWith("optimus-api","private-sso");expect(received.authorization).toBe("Bearer caller-token");
        expect(received.body.context).toMatchObject({transactionId:"remote-tx",identityDomainId:"d1",realmKey:"shop",nonce:expect.any(String)});
        expect(JSON.stringify(received.body)).not.toContain("mustStayLocal");
        await expect(subject.complete(c,tx,{})).rejects.toThrow(/already consumed/);
    });
    it.each(["audience","wrongKey","scope"])("rejects %s substitution before platform ownership",async(mode)=>{
        const{subject}=driver(),c=connection(),tx=await begin(subject,c);
        if(mode==="audience")override.audience="other";
        if(mode==="wrongKey")override.wrongKey=true;
        if(mode==="scope")override.payload={context:{...(tx.context.providerCredentialContext as any),identityDomainId:"other"}};
        await expect(subject.complete(c,tx,{})).rejects.toThrow("user assertion");
    });
    it("refreshes a registered JWKS for a new supplier signing key",async()=>{
        const {subject}=driver(),c=connection();const first=await begin(subject,c);
        await subject.complete(c,first,{});rotated=true;cachedProof="";
        const next=transaction();next.transactionId="rotated-tx";
        const started=await subject.begin(c,next);next.context={...next.context,...started.transactionContext};
        await expect(subject.complete(c,next,{})).resolves.toMatchObject({subject:"user-1"});
    });
    it("enforces current grants and registered origin before sending any credentials",async()=>{
        await expect(driver([]).subject.begin(connection(),transaction())).rejects.toThrow("identity:assert");
        const{subject,service}=driver(),c=connection(),tx=await begin(subject,c);afterResponse=()=>{service.grants=[];};
        await expect(subject.complete(c,tx,{})).rejects.toThrow("user assertion");
        const another=driver();await expect(another.subject.begin({...connection(),publicConfig:{...connection().publicConfig,jwksUrl:"https://unregistered.example/jwks"}},transaction())).rejects.toThrow("registered service");
    });
    it("rejects expiration or configuration change before invoking the endpoint",async()=>{
        const{subject}=driver(),c=connection(),tx=await begin(subject,c);
        await expect(subject.complete(c,{...tx,expiresAt:new Date(0)},{})).rejects.toThrow("expired");
        c.publicConfig.timeoutMs=2000;await expect(subject.complete(c,tx,{})).rejects.toThrow("configuration changed");expect(received).toBeNull();
    });
});
