import zip from "./vendor/zip-core.worker.mjs";

// WinZip AES-256. The archive download is also restricted by Cloudflare Access.
export async function buildSandboxDeliveryArchive(entries,password) {
  if(!password)throw Error("Delivery archive password is required");
  const writer=new zip.ZipWriter(new zip.Uint8ArrayWriter(),{
    password,encryptionStrength:3,level:0,useWebWorkers:false
  });
  for(const [name,bytes] of entries)await writer.add(name,new zip.Uint8ArrayReader(bytes));
  return writer.close();
}

export function sandboxDeliveryGraphic(purchaseOrder){
  return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">'+
    '<rect width="960" height="540" fill="#241124"/><circle cx="807" cy="165" r="97" fill="#ed4398"/>'+
    '<path d="M0 441L960 235V540H0Z" fill="#ffc85c"/>'+
    '<text x="72" y="205" font-size="36" fill="#ffc85c" font-family="sans-serif">Scruffy Butt Digital Designs</text>'+
    '<text x="72" y="269" font-size="45" fill="white" font-family="sans-serif">Sandbox delivery sample</text>'+
    '<text x="72" y="326" font-size="24" fill="white" font-family="monospace">'+purchaseOrder+'</text></svg>\n');
}
