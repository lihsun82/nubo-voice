export async function register(){
  if(process.env.NEXT_RUNTIME==="nodejs" && process.env.NEXT_PHASE!=="phase-production-build"){
    try{
      const {registerObserver}=await import("./lib/nubo-service-observer");
      registerObserver();
    }catch{console.warn("[nubo-report] observer unavailable");}
  }
}
