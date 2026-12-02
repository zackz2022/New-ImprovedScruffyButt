// Pure pricing engine. Amounts are integer USD cents.
// Input must be resolved from a trusted server-side catalog, never client prices.
export function calculateServiceCart(items) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error("Invalid cart");
  const hours = { single: 6, standard: 14, corporate: 48, complex: 48, design: 0, branding: 0 };
  const lines = [];
  let regular = 0, branding = 0, fees = 0;
  const percent = (n,p) => Math.floor((n*p+50)/100);
  for (const item of items) {
    const { id, name, type, quantity, baseCents, addonCents = 0 } = item;
    if (!Object.hasOwn(hours,type) || typeof id !== "string" || typeof name !== "string" ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 ||
        ![baseCents,addonCents].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100000000))
      throw new Error("Invalid catalog item");
    const base = baseCents * quantity, labor = hours[type] * 6500 * quantity;
    const addons = addonCents * quantity, subtotal = base + labor + addons;
    const fee = type === "branding" ? 7500 * quantity : 0;
    lines.push({id,name,type,quantity,base,labor,addons,fee,total:subtotal+fee});
    if (type === "branding") { branding += subtotal; fees += fee; } else regular += subtotal;
  }
  const payments = [];
  if (regular > 85000) {
    const deposit = percent(regular,15);
    payments.push({label:"15% nonrefundable deposit",cents:deposit},
      {label:"50% initial project payment",cents:percent(regular,65)-deposit});
  } else if (regular) payments.push({label:"Full payment for regular services",cents:regular});
  if (branding) payments.push({label:"35% branding upfront labor payment",cents:percent(branding,35)});
  if (fees) payments.push({label:"Nonrefundable branding booking fee",cents:fees});
  const total = regular + branding + fees;
  const dueNow = payments.reduce((sum,p)=>sum+p.cents,0);
  return {currency:"USD",lines,payments,total,dueNow,balance:total-dueNow};
}
