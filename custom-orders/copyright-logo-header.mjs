// PRIVATE STAGING: the owner-controlled logo asset is supplied by the Worker,
// never uploaded from the public signing form. This only decorates copyright
// agreement PDFs and does not change signed source documents.
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {sha256Hex} from "./signature-records.mjs";

const validLogo=b=>b instanceof Uint8Array&&b.length>100&&b.length<=2_000_000;
export async function addCopyrightBrandHeaders(pdfBytes,{logoBytes}={}){
 if(!(pdfBytes instanceof Uint8Array)||!validLogo(logoBytes))
   throw new TypeError("Approved copyright logo is required");
 const pdf=await PDFDocument.load(pdfBytes,{updateMetadata:false});
 let logo;
 try{logo=await pdf.embedPng(logoBytes);}catch{
   try{logo=await pdf.embedJpg(logoBytes);}catch{
     throw new TypeError("Copyright logo must be valid PNG or JPEG");
   }
 }
 const titleFont=await pdf.embedFont(StandardFonts.HelveticaBold);
 const smallFont=await pdf.embedFont(StandardFonts.Helvetica);
 const pink=rgb(0.72,0.13,0.43),gold=rgb(0.68,0.49,0.23),black=rgb(0.16,0.13,0.17);
 const total=pdf.getPageCount();
 for(const [index,page] of pdf.getPages().entries()){
   const {width,height}=page.getSize();
   if(width<400||height<500)throw new Error("Unsupported legal page size");
   // Reserve top 75 points in originating PDF. This helper does not move
   // document content or certify that source pages reserved header space.
   const widthLimit=54,heightLimit=54;
   const scale=Math.min(widthLimit/logo.width,heightLimit/logo.height);
   const drawWidth=logo.width*scale,drawHeight=logo.height*scale;
   page.drawRectangle({x:28,y:height-70,width:width-56,height:64,
     color:rgb(1,1,1),opacity:0.94});
   page.drawImage(logo,{x:35,y:height-65+(54-drawHeight)/2,
     width:drawWidth,height:drawHeight});
   page.drawText("SCRUFFY BUTT DIGITAL DESIGNS",{x:103,y:height-30,
     font:titleFont,size:12,color:pink,maxWidth:width-135});
   page.drawText("FEDERAL COPYRIGHT AGREEMENT | PRIVATE PROJECT RECORD",{
     x:103,y:height-45,font:smallFont,size:7.5,color:black,
     maxWidth:width-135});
   page.drawLine({start:{x:30,y:height-72},end:{x:width-30,y:height-72},
     thickness:1.1,color:gold});
   page.drawText("Page "+(index+1)+" of "+total,{x:width-96,y:26,
     font:smallFont,size:8,color:black});
 }
 const output=new Uint8Array(await pdf.save({useObjectStreams:false}));
 return {pdf:output,sha256:await sha256Hex(output),pages:total};
}
