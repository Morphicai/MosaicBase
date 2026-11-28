import "reflect-metadata";
import { Injectable, CanActivate, ExecutionContext, UnauthorizedException, INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { APP_GUARD } from "@nestjs/core";
import request from "supertest";
import { UserController } from "../user.controller";
import { UserService } from "../user.service";
import { AuthService } from "../../auth/auth.service";
import { OperationLogInterceptor } from "../../../shared/interceptors/operation-log.interceptor";
const subject = { id: "7", account: "fixture-editor", fullName: "Editor", email: "", phoneNum: "", avatar: "", type: 1, status: 1, perms: ["platform:content:read"], password: "never-return", salt: "never-return", accessToken: "never-return", createDate: "never-return" };
@Injectable()
class FixtureGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    if (req.headers.authorization !== "Bearer fixture-session") throw new UnauthorizedException();
    req.user = { ...subject }; return true;
  }
}
describe("current administrator HTTP projection",()=>{
  let app: INestApplication;
  beforeAll(async()=>{
    const module=await Test.createTestingModule({controllers:[UserController],providers:[{provide:UserService,useValue:{findOne:jest.fn(()=>{throw Error("profile must use the authenticated actor");})}},{provide:APP_GUARD,useClass:FixtureGuard}]})
      .overrideInterceptor(OperationLogInterceptor).useValue({intercept:(_context,next)=>next.handle()}).compile();
    app=module.createNestApplication();app.setGlobalPrefix("api");await app.init();
  });
  afterAll(async()=>{await app?.close();});
  it("requires authentication",async()=>{await request(app.getHttpServer()).get("/api/user/me").expect(401);});
  it("ignores another user's query ID and returns only approved identity fields",async()=>{
    const response=await request(app.getHttpServer()).get("/api/user/me?id=99").set("Authorization","Bearer fixture-session").expect(200);
    expect(response.body.data).toEqual({id:"7",account:"fixture-editor",fullName:"Editor",email:"",phoneNum:"",avatar:"",type:1,perms:["platform:content:read"]});
    expect(JSON.stringify(response.body)).not.toContain("never-return");
    expect(response.body.data).not.toHaveProperty("status");
  });
});
describe("current actor availability",()=>{
  const create=(actor:any)=>{
    const userService={findOneById:jest.fn().mockResolvedValue(actor)};
    const roles={findRoleIdsByUserId:jest.fn().mockResolvedValue(["3"]),findRoleByLeader:jest.fn().mockResolvedValue([])};
    const perms={findUserPermissionCodes:jest.fn().mockResolvedValue(["platform:content:read"])};
    return{service:new AuthService(userService as any,roles as any,perms as any),roles,perms};
  };
  it.each([undefined,{id:"7",type:1,status:0},{}])("rejects deleted, missing and disabled subjects",async(actor)=>{
    const fixture=create(actor);expect(await fixture.service.validateUser({id:"7"})).toBeNull();expect(fixture.perms.findUserPermissionCodes).not.toHaveBeenCalled();
  });
  it("loads current permissions for an active actor",async()=>{
    const fixture=create(subject);expect(await fixture.service.validateUser({id:"7"})).toMatchObject({id:"7",perms:["platform:content:read"]});expect(fixture.perms.findUserPermissionCodes).toHaveBeenCalledWith("7",1);
  });
});
