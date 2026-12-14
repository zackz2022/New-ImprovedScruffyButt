import zip from "./vendor/zip-core.worker.mjs";
import {openSandboxDeliveryArchive} from "./sandbox-delivery-archive.mjs";

const toBytes=new TextEncoder();
const fromBytes=new TextDecoder();
export const ownerArchiveNames=[
  "Agreements/customer-agreement.pdf",
  "Agreements/liability-acknowledgment.pdf",
  "Agreements/signed-copyright-agreement.pdf",
  "Financial/paid-invoice.pdf",
  "Financial/receipt.pdf",
  "Delivery/Graphics/sandbox-project-graphic.svg",
  "Delivery/original-customer-package.zip",
  "Delivery/download-evidence.json"
];
const digestPattern=/^[a-f0-9]{64}$/;
export const ownerArchiveHash=async bytes=>Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")
).join("");
const fileLimit=5_100_000, archiveLimit=32_000_000;
const json=x=>toBytes.encode(JSON.stringify(x,null,2)+"\n");
function assertOrder(po,revision){
  if(!/^SBDD-20\d{2}-\d{7}$/.test(po)||!Number.isSafeInteger(revision)||revision<1||revision>999)
    throw Error("Invalid purchase order revision");
}

export async function restoreSandboxOwnerArchive(archive,po,revision){
  assertOrder(po,revision);
  if(archive.byteLength>archiveLimit||archive.byteLength<22)throw Error("Invalid archive size");
  const reader=new zip.ZipReader(new zip.Uint8ArrayReader(archive),{useWebWorkers:false});
  try{
    const files=await reader.getEntries(), byName=new Map(files.map(entry=>[entry.filename,entry]));
    const expected=[...ownerArchiveNames,"manifest.json"];
    if(files.length!==expected.length||byName.size!==expected.length||
       !expected.every(name=>byName.has(name))||files.some(x=>x.directory||x.encrypted||x.uncompressedSize>fileLimit))
      throw Error("Unexpected owner archive contents");
    const read=async name=>byName.get(name).getData(new zip.Uint8ArrayWriter(),{checkSignature:true});
    const manifest=JSON.parse(fromBytes.decode(await read("manifest.json")));
    if(manifest.purchaseOrder!==po||manifest.revision!==revision||manifest.type!=="private-owner-completed-sandbox"||
       manifest.version!==1||!Array.isArray(manifest.files)||manifest.files.length!==ownerArchiveNames.length)
      throw Error("Wrong archive manifest");
    const components=new Map();
    for(let i=0;i<ownerArchiveNames.length;i++){
      const name=ownerArchiveNames[i],record=manifest.files[i];
      if(record?.name!==name||!digestPattern.test(record.sha256))throw Error("Invalid archive manifest entry");
      const bytes=await read(name);
      if(bytes.length!==record.size||await ownerArchiveHash(bytes)!==record.sha256)
        throw Error("Restore digest mismatch");
      components.set(name,bytes);
    }
    const evidence=JSON.parse(fromBytes.decode(components.get("Delivery/download-evidence.json")));
    if(evidence.purchaseOrder!==po||evidence.revision!==revision||
       evidence.customerArchiveSHA256!==await ownerArchiveHash(components.get("Delivery/original-customer-package.zip"))||
       !evidence.downloadServedAt||!evidence.openedAt||!evidence.ownerNoticeDeliveredAt||!evidence.completedAt)
      throw Error("Incomplete delivery evidence");
    // A clean independent restore checks actual customer-delivered artwork against
    // its original protected package rather than regenerating an SVG.
    const customer=await openSandboxDeliveryArchive(zip,components.get("Delivery/original-customer-package.zip"),po,po);
    const customerGraphics=customer.files.find(x=>x.name==="Graphics/sandbox-project-graphic.svg");
    const contract=customer.files.find(x=>x.name==="signed-copyright-agreement.pdf");
    if(!customerGraphics||!contract||
       await ownerArchiveHash(customerGraphics.file)!==await ownerArchiveHash(components.get("Delivery/Graphics/sandbox-project-graphic.svg"))||
       await ownerArchiveHash(contract.file)!==await ownerArchiveHash(components.get("Agreements/signed-copyright-agreement.pdf"))||
       await ownerArchiveHash(toBytes.encode(customer.receipt))!==evidence.downloadReceiptSHA256)
      throw Error("Source delivery bytes do not match");
    return {manifest,components};
  }finally{await reader.close();}
}

export async function makeSandboxOwnerArchive({po,revision,customerAgreement,liability,copyright,invoice,receipt,customerArchive,evidence}){
  assertOrder(po,revision);
  const customer=await openSandboxDeliveryArchive(zip,customerArchive,po,po);
  const graphic=customer.files.find(file=>file.name==="Graphics/sandbox-project-graphic.svg")?.file;
  const entries=[customerAgreement,liability,copyright,invoice,receipt,graphic,customerArchive,json(evidence)];
  if(entries.some(bytes=>!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>fileLimit)||
     entries.reduce((n,x)=>n+x.length,0)>archiveLimit-50000)throw Error("Missing or oversized archive component");
  const records=await Promise.all(entries.map(async(bytes,index)=>({
    name:ownerArchiveNames[index],size:bytes.length,sha256:await ownerArchiveHash(bytes)
  })));
  const manifest={type:"private-owner-completed-sandbox",version:1,purchaseOrder:po,revision,files:records};
  const writer=new zip.ZipWriter(new zip.Uint8ArrayWriter(),{level:0,useWebWorkers:false});
  const fixedDate=new Date("2020-01-01T12:00:00Z");
  const opts={lastModDate:fixedDate,extendedTimestamp:false};
  for(let i=0;i<entries.length;i++)await writer.add(ownerArchiveNames[i],new zip.Uint8ArrayReader(entries[i]),opts);
  await writer.add("manifest.json",new zip.Uint8ArrayReader(json(manifest)),opts);
  const archive=await writer.close();
  await restoreSandboxOwnerArchive(archive,po,revision);
  return archive;
}
