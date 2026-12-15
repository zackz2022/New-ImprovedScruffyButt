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

export async function openSandboxDeliveryArchive(library,bytes,password,purchaseOrder){
  const fileTypes=new Map([
    ["signed-copyright-agreement.pdf","application/pdf"],
    ["Graphics/sandbox-project-graphic.svg","image/svg+xml"]
  ]);
  const reader=new library.ZipReader(new library.Uint8ArrayReader(bytes),{useWebWorkers:false});
  try{
    const entries=await reader.getEntries();
    const files=new Map(entries.map(file=>[file.filename,file]));
    const expected=[...fileTypes.keys(),"manifest.json","download-receipt.txt"];
    if(entries.length!==expected.length||!expected.every(name=>files.get(name)?.encrypted)||
       entries.some(file=>file.uncompressedSize>5100000||file.directory))throw Error("Unexpected archive entries");
    const read=name=>files.get(name).getData(new library.Uint8ArrayWriter(),{password,checkSignature:true});
    const decoder=new TextDecoder();
    const manifest=JSON.parse(decoder.decode(await read("manifest.json")));
    if(manifest.purchaseOrder!==purchaseOrder||manifest.sandbox!==true||!Array.isArray(manifest.files)||
       manifest.files.length!==fileTypes.size)throw Error("Unexpected project manifest");
    const results=[];
    for(const [name,type] of fileTypes){
      const file=await read(name);
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",file)))
        .map(byte=>byte.toString(16).padStart(2,"0")).join("");
      if(manifest.files.find(entry=>entry.name===name)?.sha256!==digest)throw Error("Delivery file hash mismatch");
      results.push({name,type,file});
    }
    const receipt=decoder.decode(await read("download-receipt.txt")).trim();
    if(!/^[A-Za-z0-9_-]{43}$/.test(receipt))throw Error("Invalid receipt code");
    return {files:results,receipt};
  }finally{
    await reader.close();
  }
}

export function sandboxDeliveryGraphic(purchaseOrder){
  return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">'+
    '<rect width="960" height="540" fill="#241124"/><circle cx="807" cy="165" r="97" fill="#ed4398"/>'+
    '<path d="M0 441L960 235V540H0Z" fill="#ffc85c"/>'+
    '<text x="72" y="205" font-size="36" fill="#ffc85c" font-family="sans-serif">Scruffy Butt Digital Designs</text>'+
    '<text x="72" y="269" font-size="45" fill="white" font-family="sans-serif">Sandbox delivery sample</text>'+
    '<text x="72" y="326" font-size="24" fill="white" font-family="monospace">'+purchaseOrder+'</text></svg>\n');
}
