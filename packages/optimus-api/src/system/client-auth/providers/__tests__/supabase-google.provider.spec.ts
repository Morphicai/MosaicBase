import "./federation-test-runtime";
import { createServer, Server } from "http";
import { createPublicKey, createSign, generateKeyPairSync } from "crypto";
import axios from "axios";
import { SupabaseGoogleProvider } from "../supabase-google.provider";
import { AuthProviderConnection, AuthProviderTransaction } from "@optimus/auth-provider-contract";

const key=generateKeyPairSync("rsa",{modulusLength:2048}).privateKey;
const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString("base64url");
function token(issuer:string){const now=Math.floor(Date.now()/1000),data=encode({alg:"RS256",kid:"sup-key"})+"."+encode({iss:issuer,aud:"authenticated",sub:"sup-user",iat:now,exp:now+300});const signer=createSign("RSA-SHA256");signer.update(data);return data+"."+signer.sign(key).toString("base64url");}
describe("Supabase Google PKCE",()=>{
    let server:Server,issuer:string,received:any,mismatch=false;
    beforeAll(async()=>{
        server=createServer(async(req,res)=>{
            res.setHeader("content-type","application/json");
            if(req.url==="/auth/v1/.well-known/jwks.json"){res.end(JSON.stringify({keys:[{...createPublicKey(key).export({format:"jwk"}),kid:"sup-key",alg:"RS256",use:"sig"}]}));return;}
            const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));received=JSON.parse(Buffer.concat(chunks).toString());
            res.end(JSON.stringify({access_token:token(issuer),provider_token:"google-provider-proof",user:{id:"sup-user",identities:[{provider:"google",identity_data:{sub:mismatch?"different":"google-user"}}]}}));
        });await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));issuer=`http://127.0.0.1:${(server.address()as any).port}/auth/v1`;
    });
    afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));});
    beforeEach(()=>{mismatch=false;received=null;});
    const connection=():AuthProviderConnection=>({connectionId:"c1",connectionKey:"sup-google",driverKey:"supabase-google",publicConfig:{issuer,redirectUri:"http://127.0.0.1:8084/api/auth/callback"},secrets:{publishableKey:"test-publishable-key"}});
    it("gets the token pair from a server-owned PKCE exchange and correlates the current Google identity",async()=>{
        const original=axios.get.bind(axios);const get=jest.spyOn(axios,"get").mockImplementation((url:any,options:any)=>url==="https://openidconnect.googleapis.com/v1/userinfo" ? Promise.resolve({data:{sub:"google-user",email:"owner@gmail.com",email_verified:true,name:"Owner"}}as any) : original(url,options));
        try{
            const provider=new SupabaseGoogleProvider(),c=connection(),started=await provider.begin(c),url=new URL(started.authorizationUrl);
            expect(url.searchParams.get("provider")).toBe("google");expect(url.searchParams.get("code_challenge")).toBeTruthy();
            const tx:AuthProviderTransaction={transactionId:"tx",realmKey:"shop",connectionId:"c1",driverKey:"supabase-google",createdAt:new Date(),expiresAt:new Date(Date.now()+60000),context:started.transactionContext};
            const result=await provider.complete(c,tx,{code:"code",state:tx.context.state,accessToken:"browser-token-must-not-be-used"});
            expect(received).toEqual({auth_code:"code",code_verifier:tx.context.codeVerifier});
            expect(result).toMatchObject({subject:"sup-user",canonicalIdentity:{issuer:"https://accounts.google.com",subject:"google-user",proof:"supabase-google-userinfo"},verifiedEmail:{value:"owner@gmail.com",source:"supabase-google-social"}});
            expect(JSON.stringify(result)).not.toContain("google-provider-proof");
            mismatch=true;await expect(provider.complete(c,tx,{code:"other-code",state:tx.context.state})).rejects.toThrow("not the authenticated");
            await expect(provider.complete(c,tx,{code:"code",state:"wrong"})).rejects.toThrow("transaction");
        }finally{get.mockRestore();}
    });
});
