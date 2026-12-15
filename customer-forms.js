'use strict';
const form=document.querySelector('#agreement');
const list=document.querySelector('#form-list');
const summary=document.querySelector('#summary');
const summaryText=document.querySelector('#summary-text');
const definitions=[
{id:'core',title:'Main customer agreement',always:true,text:'Project description, customer permissions, acceptance, payment authorization, and project-specific written terms are reviewed together before final signing.'},
{id:'nda',title:'Confidentiality / Non-Disclosure Agreement',when:s=>s.extra.includes('nda'),text:'Confidential information and permitted disclosures must be described in the final approved NDA. No confidentiality duties are created by this preview.'},
{id:'copyright',title:'Copyright Transfer Agreement',when:s=>s.extra.includes('copyright'),text:'A separate approved transfer will identify the final work, rights being transferred, exclusions, and when transfer takes effect.'},
{id:'commercial',title:'Commercial Use License',when:s=>s.extra.includes('commercial'),text:'The final license will identify the approved commercial uses, third-party asset restrictions, and any limits.'},
{id:'photo',title:'Personal Photo Permission',when:s=>s.service.some(v=>/photo|portrait|image/i.test(v)),text:'Personal photos are restricted to the specific permissions chosen for this job. Do not upload personal images into this preview.'},
{id:'corporate',title:'Corporate / Business Project Terms',when:s=>s.service.includes('corporate'),text:'Project contacts, approved deliverables, confidentiality, and any company-specific requirements will be finalized for this job.'},
{id:'delivery',title:'Individual Delivery Arrangement',when:s=>s.extra.includes('delivery'),text:'Delivery method, items, and completion dates are negotiated and approved independently per item and per job.'}
];
const selected=(name)=>[...form.querySelectorAll('input[name="'+name+'"]:checked')].map(e=>e.value);
const requestedServices=()=>form.elements.requested_services.value.split(/[;\n]/).map(v=>v.trim()).filter(Boolean);
const requestedAddons=()=>form.elements.requested_addons.value.split(/[;\n]/).map(v=>v.trim()).filter(Boolean);
const state=()=>({service:requestedServices(),extra:selected('extra'),ai:form.elements.ai.value,gallery:form.elements.gallery.value,photos:form.elements.photos.value});
const textElement=(tag,content)=>{const el=document.createElement(tag);el.textContent=content;return el;};
function render(){
 const s=state();const active=definitions.filter(d=>d.always||d.when(s));
 list.replaceChildren(textElement('h2','Documents required for this selection'));
 for(const d of active){const section=document.createElement('section');section.append(textElement('h3',d.title),textElement('p',d.text));list.append(section);}
 const photos=document.querySelector('#photo-permission');photos.hidden=!s.service.includes('photos');
 for(const radio of form.querySelectorAll('input[name=photos]')){radio.required=!photos.hidden;if(photos.hidden)radio.checked=false;}
 form.elements.office_customer.value=form.elements.customer.value;
 form.elements.office_email.value=form.elements.email.value;
 form.elements.office_phone.value=form.elements.phone.value;
 form.elements.office_services.value=s.service.join('\n')||'No services requested';
 form.elements.office_addons.value=requestedAddons().join('\n')||'No add-ons requested';
 summary.hidden=true;
 const aiNo=s.ai==='no';const aiNote=document.querySelector('#ai-warning');
 if(aiNote)aiNote.remove();
 if(aiNo){const note=textElement('p','AI authorization was declined. This request cannot proceed under the current service requirements.');note.id='ai-warning';note.className='notice';list.prepend(note);}
}
form.addEventListener('change',render);form.addEventListener('input',e=>{if(e.target.matches('#requested-service-names,#requested-addons,input[name=customer],input[name=email],input[name=phone]'))render();});form.addEventListener('reset',()=>setTimeout(render,0));
document.querySelector('#preview').addEventListener('click',()=>{
 if(!form.reportValidity())return;
 const s=state();summaryText.replaceChildren();
 const lines=[
 'Customer: '+(form.elements.customer.value||'Not provided'),
 'Requested services: '+(s.service.join('; ')||'None entered'),
 'Requested customizations and add-ons: '+(requestedAddons().join('; ')||'None entered'),
 'Required forms: '+definitions.filter(d=>d.always||d.when(s)).map(d=>d.title).join('; '),
 'AI permission: '+(s.ai==='yes'?'Authorized':'Not authorized — cannot proceed'),
 'Gallery permission: '+(s.gallery==='yes'?'Approve display and credit':'Private use only'),
 ...(s.service.includes('photos')?['Personal photo AI permission: '+(s.photos==='yes'?'Authorized':'Not authorized')]:[]),
 'Initials: '+(form.elements.initials.value||'Not provided'),
 'Office payment status: '+(form.elements.payment.value||'Not yet verified'),
 'No signature captured; no form submitted; no data stored.'
 ];
 for(const line of lines)summaryText.append(textElement('p',line));
 summary.hidden=false;summary.scrollIntoView({behavior:'smooth',block:'start'});
});
render();
