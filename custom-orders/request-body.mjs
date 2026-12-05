// Shared bounded request-body reader. Independent of any retired form provider.
export async function readWebhookBody(request,maxPayloadBytes){
 const reader=request.body?.getReader();
 if(!reader)return new Uint8Array();
 const chunks=[];let size=0;
 while(true){
  const {done,value}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>maxPayloadBytes){await reader.cancel().catch(()=>{});return null;}
  chunks.push(value);
 }
 const body=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}
 return body;
}
