import { estimateServiceCart } from "./service-pricing.mjs";
export default {async fetch(request,env){
 const url=new URL(request.url),origin=request.headers.get("Origin"),allowed=env.STORE_ORIGIN==="https://scruffybuttdigitaldesigns.com"&&origin===env.STORE_ORIGIN;
 const headers={"Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin",...(allowed?{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"}:{})};
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
 if(url.pathname==="/health"&&request.method==="GET")return json({service:"creative-cart",paymentsEnabled:false,mode:"setup"});
 if(!allowed)return json({error:"Origin not allowed"},403);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(request.method==="POST"&&url.pathname==="/api/services/estimate"){
 try{const {items,projectType,pageCount}=await request.json();return json({estimate:estimateServiceCart(items,{projectType,pageCount}),paymentEnabled:false});}catch{return json({error:"Invalid service cart"},400);}
 }
 return json({error:"Payment endpoints disabled pending approval and sandbox verification"},503);
}};
