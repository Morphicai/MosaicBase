import { SetupService } from "../setup.service";
describe("installation status distinguishes faults from an uninstalled instance",()=>{
  const make=()=>{
    const service=new SetupService({query:jest.fn().mockResolvedValue([])} as any,{} as any,{getInstallationState:jest.fn().mockResolvedValue(null)} as any,{} as any,{} as any,{} as any,{} as any);
    jest.spyOn(service as any,"getAppVersion").mockReturnValue("test");
    jest.spyOn(service as any,"getCurrentEnvironment").mockReturnValue("e2e");
    return service;
  };
  afterEach(()=>{jest.useRealTimers();});
  it("returns an uninstalled state only after a successful check and clears timers",async()=>{
    jest.useFakeTimers();const service=make();
    const result=await service.getStatus();expect(result.isInitialized).toBe(false);expect(result.apiStatus.status).toBe("ok");expect(jest.getTimerCount()).toBe(0);
  });
  it("marks a failed installation query unavailable",async()=>{
    const service=make();(service as any).databaseInitializer.getInstallationState.mockRejectedValue(Error("fixture"));
    const result=await service.getStatus();expect(result.databaseStatus.connected).toBe(true);expect(result.apiStatus.status).toBe("unavailable");
  });
  it("marks a timed-out installation query unavailable",async()=>{
    const service=make();(service as any).databaseInitializer.getInstallationState.mockImplementation(()=>new Promise(()=>{}));
    const result=await service.getStatus();expect(result.apiStatus.status).toBe("unavailable");
  });
});
