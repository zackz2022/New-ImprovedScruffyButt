import fs from "node:fs";
const root=new URL("../",import.meta.url);
const read=name=>fs.readFileSync(new URL(name,root),"utf8");
const link="/__private/agreement-forms?flow=pricing-check";
const asset=name=>link+"&asset="+name;
let html=read("service-checkout.html")
  .replace('<link rel="stylesheet" href="styles.css">','<link rel="stylesheet" href="'+asset("style")+'">')
  .replace('<link rel="stylesheet" href="service-checkout.css">',"")
  .replace('<script defer src="creative-cart-link.js"></script>',"")
  .replace('src="service-checkout.js"','src="'+asset("checkout")+'"')
  .replace(/<nav[\s\S]*?<\/nav>/i,"")
  .replace("<h1>Service Checkout</h1>","<h1>Private checkout release check</h1>")
  .replace("Choose services and add-ons to see your total. Sandbox payments use PayPal test accounts.",
    "Compare browser and server pricing. This owner-only preview cannot create an order, collect payment, or send email.")
  .replace("Checking secure PayPal Sandbox connection…","Payments are off for this check.")
  .replace("</form>",'</form><section class="resource-card"><h2>Compare this quote</h2><button type="button" id="dry-run">Verify browser and server totals</button><p id="dry-result" role="status"></p></section>');
if(!html.includes('data-api=""')||!html.includes('id="dry-run"'))throw Error("Checkout test must stay payment-free");
let checkout=read("service-checkout.js")
  .replace('"./checkout-catalog-browser.mjs"',JSON.stringify(asset("catalog")))
  .replace('"./pricing.js"',JSON.stringify(asset("pricing")))
  .replace('"./custom-orders/pricing-review.mjs"',JSON.stringify(asset("review")))
  .replace('status.textContent = "You can review prices here. Sandbox checkout is awaiting connection.";','status.textContent = "Payments are off. Select a service, then verify the quote below.";');
checkout+=`
const dry=document.querySelector("#dry-run"),dryResult=document.querySelector("#dry-result");
dry.addEventListener("click",async()=>{
  if(!calculation||[...fields.querySelectorAll("select")].some(select=>!select.value)||!form.checkValidity()&&reviewPanel.hidden){
    dryResult.textContent="Choose a service and valid quantities first.";return;
  }
  dry.disabled=true;
  try{
    const local=calculation.summary;
    const response=await fetch(${JSON.stringify(link)},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({items:calculation.selections})});
    const result=await response.json();
    if(!response.ok) throw Error(result.message||"The server could not calculate the quote.");
    const fieldsToMatch=["subtotal","laborAdjustment","brandingFee","discount","total","dueNow","balance"];
    if(!fieldsToMatch.every(key=>local[key]===result.summary[key]))throw Error("Mismatch. Do not publish or charge this quote.");
    dryResult.textContent="Browser and server match. Total "+money(local.total)+"; due now "+money(local.dueNow)+
      "; balance "+money(local.balance)+". "+(result.reviewRequired?"This selection requires owner review. ":"")+"No payment collected.";
  }catch(e){dryResult.textContent=e.message;}finally{dry.disabled=false;}
});
`;
const css="body{margin:0;color:#fff6fb;background:#171018;font:1rem/1.55 system-ui}main{max-width:44rem;margin:auto;padding:1rem}h1,h2,a{color:#ffd777}.resource-card{border:1px solid #be8dac;border-radius:.6rem;padding:1rem;margin:1rem 0}select,input,button{font:inherit;min-height:44px;max-width:100%}button{margin:.35rem}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #ffcf66;outline-offset:2px}label{display:block}input[type=checkbox]{min-height:0}[hidden]{display:none!important}dt{font-weight:700}dd{margin:0 0 .5em 0}button:disabled{opacity:.7}";
const sources={checkout,pricing:read("pricing.js"),catalog:read("checkout-catalog-browser.mjs"),
  review:read("custom-orders/pricing-review.mjs"),style:css+read("service-checkout.css")};
const output="// Generated from the combined preview's actual checkout and approved price modules.\n"+
  "export const dryCheckoutHtml="+JSON.stringify(html)+";\nexport const dryCheckoutAssets="+JSON.stringify(sources)+";\n";
fs.writeFileSync(new URL("private-checkout-check-assets.mjs",import.meta.url),output);
