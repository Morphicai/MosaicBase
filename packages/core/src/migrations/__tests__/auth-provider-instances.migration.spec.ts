import "reflect-metadata";
import { createConnection, Connection, Table, TableForeignKey } from "typeorm";
import { AuthProviderInstances1733440000000 } from "../1733440000000-AuthProviderInstances";

describe("Auth provider instances portable migration",()=>{
    let database:Connection;
    beforeEach(async()=>{
        database=await createConnection({name:"auth-instances-"+Math.random(),type:"better-sqlite3",database:":memory:",entities:[],synchronize:false});
        const runner=database.createQueryRunner();
        for(const[name,columns]of[
            ["op_auth_provider_integration",[{name:"integration_id",type:"integer",isPrimary:true},{name:"status",type:"varchar"}]],
            ["op_auth_connection",[{name:"connection_id",type:"integer",isPrimary:true},{name:"integration_id",type:"integer",isNullable:true},{name:"enabled",type:"boolean"}]],
            ["op_auth_realm_connection",[{name:"realm_connection_id",type:"integer",isPrimary:true},{name:"connection_id",type:"integer"},{name:"enabled",type:"boolean"}]],
            ["op_auth_external_identity",[{name:"external_identity_id",type:"integer",isPrimary:true},{name:"connection_id",type:"integer"}]],
        ] as Array<[string,any[]]>)await runner.createTable(new Table({name,columns}));
        for(const child of["op_auth_external_identity","op_auth_realm_connection"])await runner.createForeignKey(child,new TableForeignKey({columnNames:["connection_id"],referencedTableName:"op_auth_connection",referencedColumnNames:["connection_id"],onDelete:"RESTRICT"}));
        await runner.query("INSERT INTO op_auth_provider_integration VALUES(1,'active'),(2,'disabled')");
        await runner.query("INSERT INTO op_auth_connection VALUES(1,1,1),(2,2,0)");
        await runner.query("INSERT INTO op_auth_realm_connection VALUES(1,1,1)");
        await runner.query("INSERT INTO op_auth_external_identity VALUES(1,1)");
        await runner.release();
    });
    afterEach(async()=>{await database.close();});
    it("preserves incoming identity/binding references inside a transaction and enforces the new instance FK",async()=>{
        const runner=database.createQueryRunner();await runner.startTransaction();
        await new AuthProviderInstances1733440000000().up(runner);await runner.commitTransaction();
        await new AuthProviderInstances1733440000000().up(runner);
        expect(await runner.query("SELECT COUNT(*) AS n FROM op_auth_external_identity")).toEqual([{n:1}]);
        expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]);
        expect(await runner.query("SELECT session_version FROM op_auth_provider_integration WHERE integration_id=2")).toEqual([{session_version:1}]);
        await expect(runner.query("INSERT INTO op_auth_connection(connection_id,integration_id,enabled)VALUES(3,99,1)")).rejects.toThrow();
        await runner.release();
    });
});
