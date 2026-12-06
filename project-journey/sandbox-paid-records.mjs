import pdf from "./vendor/pdf-lib.worker.mjs";

const amount=cents=>"$"+(cents/100).toFixed(2)+" USD";
const printable=value=>String(value??"").normalize("NFKD").replace(/[^\x20-\x7e]/g," ").trim();

async function paymentPdf(title,fields,{stamp=false}={}){
  const document=await pdf.PDFDocument.create({updateMetadata:false});
  const font=await document.embedFont(pdf.StandardFonts.Helvetica);
  const bold=await document.embedFont(pdf.StandardFonts.HelveticaBold);
  let page,y;
  const addPage=()=>{
    page=document.addPage([612,792]);
    if(stamp)page.drawText("PAID IN FULL",{
      x:115,y:255,font:bold,size:65,color:pdf.rgb(.67,.12,.21),opacity:.14,rotate:pdf.degrees(30)
    });
    page.drawText(title,{x:48,y:735,font:bold,size:23});
    page.drawText("Scruffy Butt Digital Designs | PayPal Sandbox",{x:48,y:713,font,size:10});
    y=678;
  };
  document.setTitle(title);
  addPage();
  for(const field of fields){
    const text=printable(field);
    const lines=text.match(/.{1,80}(?:\s+|$)|.{1,80}/g)||[""];
    for(const line of lines){
      if(y<52)addPage();
      page.drawText(line.trim(),{x:48,y,font,size:11});
      y-=19;
    }
  }
  return document.save();
}

export async function buildSandboxPaidRecords({provider,proof,verifiedAt,lines}){
  const totals=[
    "Approved invoice total: "+amount(proof.amountCents),
    "Verified gratuity: "+amount(proof.tipCents),
    "Verified paid: "+amount(proof.grossCents),
    "Balance due: "+amount(0)
  ];
  const common=[
    "Purchase order: "+proof.purchaseOrder,
    "PayPal invoice ID: "+proof.invoiceId,
    ...(provider.detail?.invoice_number?["Invoice number: "+provider.detail.invoice_number]:[]),
    "Payment verification recorded: "+verifiedAt
  ];
  const itemRows=Array.isArray(provider.items)&&provider.items.length?provider.items.map(item=>
    [item.name,item.quantity!==undefined?"Quantity "+item.quantity:"",item.unit_amount?.value!==undefined?
      item.unit_amount.value+" "+(item.unit_amount.currency_code||""):""].filter(Boolean).join(" | ")):
    lines.map(line=>line.name+" | Quantity "+line.quantity);
  const invoice=await paymentPdf("Final Invoice - Verified Copy",[
    ...common,"Copy generated from authenticated PayPal invoice details.",
    ...itemRows,...totals
  ],{stamp:true});
  const receipt=await paymentPdf("Verified Payment Receipt",[
    ...common,...totals,...proof.entries.map(entry=>entry.receivedAt+" | PayPal | "+amount(entry.amountCents)+" | "+entry.transactionId)
  ]);
  return {invoice,receipt};
}
