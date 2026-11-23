// Apply the same redaction to headers, body, errors and evidence projections.
// Only data crossing logging/model/UI boundaries is changed, never HTTP requests.
export function redactCampaignData(value,secrets=[]){
 const values=[...new Set(secrets.filter(s=>typeof s==='string'&&s))].sort((a,b)=>b.length-a.length);
 const clean=s=>values.reduce((text,secret)=>text.split(secret).join('[REDACTED]'),s);
 const visit=v=>typeof v==='string'?clean(v):Array.isArray(v)?v.map(visit):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[clean(k),visit(x)])):v;
 return visit(value);
}
