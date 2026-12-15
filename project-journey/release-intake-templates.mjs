import pdf from "./vendor/pdf-lib.worker.mjs";

export const templateSpecs=Object.freeze({
  agreement:{
    label:"Customer Agreement · Sections 1–3",slug:"customer-agreement-sections-1-3",
    sha:"2feac177757a2e23776eeed43cfd0d21ae939d25722d67d49099bb41150b0552",pages:6
  },
  liability:{
    label:"Liability Acknowledgment",slug:"liability-acknowledgment",
    sha:"ea4bb1e3f41b82255a9e65f5ff04c2a716d7d94db8415d4e5480672792c60a0e",pages:2
  }
});
export const releaseConsent="I reviewed both source documents and adopt my typed name for this fictional rehearsal only. This is not a live agreement.";
export const initialsLabels=["Section 1 — customer information and permissions","Section 2 — ownership and licensing","Section 3 — project terms","Separate liability acknowledgment"];
export function parseReleaseChoices(form,owner){
  if(form?.consent!==true)return null;
  if(owner)return !Object.hasOwn(form,"choices")?{}:null;
  const c=form.choices;
  if(!c||Object.keys(c).sort().join(",")!=="ai,gallery,galleryCredit,initials"||
     c.ai!=="yes"||!["none","anonymous","credit"].includes(c.gallery)||
     !Array.isArray(c.initials)||c.initials.length!==4||c.initials.some(i=>typeof i!=="string"||!/^\p{L}[\p{L}\p{M}.]{0,7}$/u.test(i.trim()))||
     typeof c.galleryCredit!=="string"||c.galleryCredit.trim().length>100||
     (c.gallery==="credit"?!c.galleryCredit.trim():!!c.galleryCredit.trim()))return null;
  return {ai:"yes",gallery:c.gallery,galleryCredit:c.galleryCredit.trim(),initials:c.initials.map(i=>i.trim())};
}
export async function releaseSignedCopy(source,spec,{po,revision,packetSha,project,requestedAt,fixtureEmail,owner,client}){
  const doc=await pdf.PDFDocument.load(source,{updateMetadata:false});
  if(doc.getPageCount()!==spec.pages)throw Error("Wrong source PDF");
  const form=doc.getForm();

  const date=new Date(client.signed_at);
  doc.setCreationDate(date); doc.setModificationDate(date);
  doc.setTitle(spec.label+" | Private sandbox rehearsal");
  const font=await doc.embedFont(pdf.StandardFonts.Helvetica);
  const bold=await doc.embedFont(pdf.StandardFonts.HelveticaBold);
  const color=pdf.rgb(.52,.06,.23);
  const ink=pdf.rgb(.17,.07,.17),italic=await doc.embedFont(pdf.StandardFonts.TimesRomanItalic);
  const a=JSON.parse(client.choices_json);
  const pages=doc.getPages();
  const print=str=>Array.from(String(str).replace(/[\r\n\t]/g," "),ch=>{
    try{font.encodeText(ch);return ch;}catch{return "[U+"+ch.codePointAt(0).toString(16).toUpperCase()+"]";}
  }).join("");
  const write=(p,str,x,y,size=11,maxWidth=430,f=font)=>{
    const text=print(str);
    const used=Math.min(size,maxWidth/Math.max(1,f.widthOfTextAtSize(text,1)));
    p.drawText(text,{x,y,font:f,size:used,color:ink});
  };
  const mark=(p,x,y)=>{p.drawLine({start:{x,y:y+3},end:{x:x+3,y},color:ink,thickness:1.1});
    p.drawLine({start:{x:x+3,y},end:{x:x+8,y:y+8},color:ink,thickness:1.1});};
  if(spec.slug==="customer-agreement-sections-1-3"){
    write(pages[0],client.signer_name,56,673);
    write(pages[0],fixtureEmail,56,638);
    write(pages[0],po+" / revision "+revision,56,603);
    mark(pages[0],61,329);
    const gy={anonymous:337,credit:314,none:291}[a.gallery];
    mark(pages[1],61,gy);
    if(a.gallery==="credit")write(pages[1],a.galleryCredit,56,256);
    [[2,443],[3,103],[5,489]].forEach(([i,y],j)=>write(pages[i],a.initials[j],198,y,9,54));
    // Sections 1–3 have initials but no general final signature field. Add the
    // electronic signature page below instead of using the early rights assignment line.
  }else{
    const prefix="05_Liability_Acknowledgment_";
    for(const [k,value] of Object.entries({customer:client.signer_name,email:fixtureEmail,
      request_date:requestedAt.slice(0,10),project,po,rev:String(revision),
      service_snapshot:project,signature_printed:client.signer_name,signature_signed_date:client.signed_at.slice(0,10)})){
      const field=form.getTextField(prefix+k);field.setFontSize(9);field.setText(print(value));
    }
    form.getCheckBox(prefix+"signature_esign").check();
    form.updateFieldAppearances(font);
    form.flatten({updateFieldAppearances:false});
    write(pages[1],client.signer_name,53,326,22,390,italic);
    write(pages[1],"Test client initials: "+a.initials[3],49,250,9);
  }
  for(const page of doc.getPages())
    page.drawText("SANDBOX REHEARSAL - NOT A LIVE AGREEMENT",{x:18,y:781,font:bold,size:8,color});
  let page=doc.addPage([612,792]), y=742;
  function put(str,f=font,size=11){
    const latin=Array.from(String(str).replace(/[\r\n\t]/g," "),ch=>{
      try{f.encodeText(ch);return ch;}catch{return "[U+"+ch.codePointAt(0).toString(16).toUpperCase()+"]";}
    }).join("");
    const draw=x=>{if(y<48){page=doc.addPage([612,792]);y=742;}page.drawText(x,{x:42,y,font:f,size});y-=size+7;};
    let line="";
    for(const ch of latin){if(line&&f.widthOfTextAtSize(line+ch,size)>520){draw(line);line="";}line+=ch;}
    if(line)draw(line);
  }
  put("Sandbox signing record - not a live agreement",bold,17);
  put(spec.label,bold,13);
  put("PO "+po+" - intake revision "+revision);
  put("Project: "+project);
  put("Source PDF SHA-256: "+spec.sha);
  put("Exact packet SHA-256: "+packetSha);
  put("Owner electronic signature:",bold);
  put(owner.signer_name,italic,19);
  put("Time (UTC): "+owner.signed_at);
  put("Test client electronic signature:",bold);
  put(client.signer_name,italic,19);
  put("Time (UTC): "+client.signed_at);
  a.initials.forEach((val,i)=>put(initialsLabels[i]+": "+val));
  put("AI use for test project: Authorized; no customer photographs or likeness permission granted in this fixture.");
  put("Gallery choice: "+({none:"No public display",anonymous:"Anonymous display",credit:"Display with approved credit"})[a.gallery]);
  if(a.gallery==="credit")put("Approved credit: "+a.galleryCredit);
  put(releaseConsent);
  const output=await pdf.PDFDocument.create();
  for(const copied of await output.copyPages(doc,doc.getPageIndices()))output.addPage(copied);
  output.setTitle(spec.label+" | Private sandbox rehearsal");
  output.setCreationDate(date);
  output.setModificationDate(date);
  return output.save({useObjectStreams:false});
}
