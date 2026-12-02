const data={"Individuals":[["Personalized graphic",35,65,100],["Monogram design",25,45,75],["T-shirt design",40,65,100],["Hoodie design",45,75,125],["Hat design",30,50,85],["Tote bag design",30,50,85],["Canvas artwork",60,100,175],["Photo collage",40,75,125],["Digital portrait",60,100,175],["Memorial tribute",65,125,200],["Birthday invitation",30,50,85],["Wedding invitation",50,85,150],["Wedding stationery",150,275,450],["Event branding",125,250,450],["Journal design",75,125,200],["Planner design",100,175,275],["Book cover design",100,175,300],["Children's illustration (each)",65,100,175]],"Businesses":[["Professional logo",150,300,500],["Logo redesign",125,250,400],["Brand identity kit",450,850,1500],["Corporate branding kit",750,1500,2500],["Business card design",50,85,125],["Letterhead design",50,75,125],["Social media kit",175,350,650],["Advertising graphics",100,250,500],["Digital billboard",125,225,350],["Promotional flyer",65,125,200],["Business brochure",125,250,450],["Product packaging",150,300,600],["Product label",85,150,250],["Corporate presentation",250,500,850],["Business capability statement",125,225,350],["Creator branding kit",250,500,850],["Sports team branding",350,650,1200],["Music artist branding",250,500,950],["Gaming brand identity",250,500,950],["Corporate event branding",500,1000,2000]],"Websites":[["Website development",850,1500,3000]]},extras=[["Additional website page",125],["Professional logo",150],["Brand identity starter kit",450],["Custom inquiry form beyond included scope",150],["Interactive calculator",250],["Advanced search functionality",200],["Shopping cart integration if not included",350],["Supported payment integration if not included",250],["Additional SEO work",200],["Custom animation",150],["Blog setup",175],["Newsletter integration",125],["Additional revision round",75]],tiers=["Essential","Signature","Luxe"];const packs=[["Individuals","Personalized Style",125,"T-shirt, hat and tote graphics"],["Individuals","Celebration Essentials",150,"Invitation, event flyer, thank-you card and name design"],["Individuals","Forever Remembered",225,"Memorial graphic, photo collage and memorial program"],["Individuals","Author Essentials",250,"E-book cover, journal and promotional graphic"],["Businesses","Business Brand Launch",450,"Logo, colors, typography, business card and email signature"],["Businesses","Social Media Glow-Up",350,"Profile graphic, banner and ten social graphics"],["Businesses","Professional Business Launch",1250,"Five-page website, logo, brand colors, business card and banner"],["Businesses","E-Commerce Launch",1950,"Storefront, logo, product label and three mockups"],["Businesses","Corporate Excellence",3500,"Corporate website, brand identity, capability statement and presentation"],["Businesses","Executive Enterprise",5500,"Corporate website, brand identity, campaign graphics, conference branding, presentation and capability statement"]],bundleExtras=[["Additional concept",50],["Additional revision round",35],["Promotional graphic",50],["Editable files where available",75],["Priority scheduling subject to availability",100]];const catalog=new Map();for(const [group,rows] of Object.entries(data))rows.forEach((row,i)=>tiers.forEach((tier,j)=>catalog.set("p:"+group+":"+i+":"+j,{name:row[0]+" — "+tier,price:row[j+1],corporate:row[0].startsWith("Corporate")||(group==="Websites"&&j===2),hours:group==="Websites"?15:/brand identity/i.test(row[0])?15:10,small:group!=="Websites"&&!/branding|brand identity/i.test(row[0])})));extras.forEach((x,i)=>catalog.set("e:"+i,{name:x[0],price:x[1],hours:10,small:true}));packs.forEach((x,i)=>catalog.set("b:"+i,{name:x[1],price:x[2],corporate:i>=8,hours:i===7?25:i===6?15:10,small:i<6}));bundleExtras.forEach((x,i)=>catalog.set("a:"+i,{name:x[0],price:x[1],hours:10,small:true}));
export { catalog as serviceCatalog };

export function estimateServiceCart(items) {
  if (!Array.isArray(items) || !items.length || items.length > catalog.size) {
    throw new Error("Invalid service cart");
  }

  let subtotal = 0;
  let smallSubtotal = 0;
  let smallQuantity = 0;
  let corporate = false;
  let serviceHours = 10;
  const seen = new Set();
  for (const item of items) {
    const service = catalog.get(item?.id);
    const quantity = item?.quantity;
    if (!service || seen.has(item.id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new Error("Invalid service or quantity");
    }
    seen.add(item.id);
    const lineSubtotal = service.price * 100 * quantity;
    subtotal += lineSubtotal;
    if (service.small) {
      smallQuantity += quantity;
      smallSubtotal += lineSubtotal;
    }
    corporate ||= Boolean(service.corporate);
    serviceHours = Math.max(serviceHours, service.hours);
  }

  const exceedsProjectThreshold = subtotal > 100_000;
  const exceedsSmallRequestThreshold = smallQuantity > 1 && smallSubtotal > 50_000;
  const structured = corporate || exceedsProjectThreshold || exceedsSmallRequestThreshold;
  let hours = 0;
  if (corporate) {
    hours = 72;
  } else if (exceedsProjectThreshold) {
    hours = serviceHours;
  } else if (exceedsSmallRequestThreshold) {
    hours = 10;
  }
  const deposit = structured ? Math.round(subtotal * 35 / 100) : subtotal;
  const labor = hours * 3500;
  return {
    currency: "USD",
    subtotal,
    structured,
    corporate,
    hours,
    labor,
    deposit,
    initial: deposit + labor,
    remaining: subtotal - deposit,
    minimumTotal: subtotal + labor
  };
}
