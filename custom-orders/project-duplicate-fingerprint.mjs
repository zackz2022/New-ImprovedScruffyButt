// PRIVATE FIRST-PARTY STAGING: name + email + exact project selection
// produce an HMAC digest. Never store or log the raw duplicate-match values.
// The secret must be supplied by the trusted Worker, not the browser.
const MAX_TEXT=4000;
function normalize(value,max,caseFold=true){
 if(typeof value!=="string")throw new TypeError("Invalid customer/project fingerprint field");
 const clean=value.normalize("NFKC").trim().replace(/\s+/g," ");
 if(clean.length<1||clean.length>max||clean.length>MAX_TEXT)
  throw new TypeError("Invalid customer/project fingerprint field");
 return caseFold?clean.toLocaleLowerCase("en-US"):clean;
}
export async function projectFingerprint({clientName,email,projectDescription,
 serviceSelection="",customizations="",requestedDeliveryDate=""},secret){
 if(typeof secret!=="string"||secret.length<32)
  throw new TypeError("Private fingerprint HMAC secret is required");
 const canonical={
  schema:"sbdd-project-dedup-v1",
  clientName:normalize(clientName,150),
  email:normalize(email,254),
  projectDescription:normalize(projectDescription,4000),
  serviceSelection:typeof serviceSelection==="string"?
    serviceSelection.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("en-US"):"",
  customizations:typeof customizations==="string"?
    customizations.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("en-US"):"",
  requestedDeliveryDate:typeof requestedDeliveryDate==="string"?
    requestedDeliveryDate.trim():""
 };
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(canonical.email)||
    Object.values(canonical).some(v=>typeof v!=="string"||v.length>MAX_TEXT))
  throw new TypeError("Invalid email or project details");
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),
  {name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const data=new TextEncoder().encode(JSON.stringify(canonical));
 const result=new Uint8Array(await crypto.subtle.sign("HMAC",key,data));
 return Array.from(result,b=>b.toString(16).padStart(2,"0")).join("");
}
