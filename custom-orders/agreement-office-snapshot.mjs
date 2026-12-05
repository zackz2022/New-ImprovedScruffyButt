// Server-side, owner-only agreement snapshot. Never trust office fields from a public page.
const labels = {
  name: /^(your name|full name|customer name|business name)$/i,
  email: /^(your email address|email address|email)$/i,
  phone: /^(your phone number|phone number|phone)$/i,
  service: /^(requested services?|services? requested|selected services?|service type|what services? (?:are|do) you (?:request|need)|package selected on the website)$/i,
  addon: /^(customizations?(?: and| &)? add[- ]?ons?|add[- ]?on services?|requested add[- ]?ons?|additional services?|selected add[- ]?ons?)$/i
};
function safeAnswerRows(answers) {
  if (!Array.isArray(answers)) return [];
  return answers.filter(row=>Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&typeof row[1]==='string');
}
function matches(rows, pattern) {
  return rows.filter(([label])=>pattern.test(label.trim())).map(([,value])=>value.trim()).filter(Boolean);
}
function pieces(values) {
  return values.flatMap(value=>value.split(/\r?\n|;/)).map(value=>value.trim()).filter(Boolean).slice(0,100);
}
export function agreementOfficeSnapshot(lead) {
  const rows=safeAnswerRows(typeof lead.answers==='string'?JSON.parse(lead.answers):lead.answers);
  const first=(pattern)=>matches(rows,pattern)[0]||'';
  return {
    purchaseOrder:typeof lead.purchase_order==='string'?lead.purchase_order:'',
    customer:{name:first(labels.name),email:first(labels.email),phone:first(labels.phone)},
    services:pieces(matches(rows,labels.service)),
    addOns:pieces(matches(rows,labels.addon)),
    paymentStatus:'Awaiting verified payment record',
    balanceDue:null
  };
}
export function renderOfficeSnapshot(lead,escape) {
  const s=agreementOfficeSnapshot(lead);
  const cell=value=>escape(value||'Not supplied');
  const list=items=>items.length?'<ul>'+items.map(item=>'<li>'+cell(item)+'</li>').join('')+'</ul>':'<p>None supplied in the request</p>';
  return '<section aria-label="Agreement office-use prefill"><h2>Agreement — For Office Use (private preview)</h2>'+
    '<p>Purchase order: <strong>'+cell(s.purchaseOrder)+'</strong></p>'+
    '<h3>Customer information</h3><p>Name: '+cell(s.customer.name)+'</p><p>Email: '+cell(s.customer.email)+'</p><p>Phone: '+cell(s.customer.phone)+'</p>'+
    '<h3>Requested services</h3>'+list(s.services)+
    '<h3>Customizations and add-ons</h3>'+list(s.addOns)+
    '<h3>Payment</h3><p>'+cell(s.paymentStatus)+'. Balance due must come from verified invoice and payment records.</p>'+
    '<p>This is a read-only owner preview, not an executed agreement. Confirm unmatched service or add-on labels against the original inquiry.</p></section>';
}
