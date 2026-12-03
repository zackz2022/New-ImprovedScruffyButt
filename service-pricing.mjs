export * from "./pricing.js";

const data={"Individuals":[["Personalized graphic",35,65,100],["Monogram design",25,45,75],["T-shirt design",40,65,100],["Hoodie design",45,75,125],["Hat design",30,50,85],["Tote bag design",30,50,85],["Canvas artwork",60,100,175],["Photo collage",40,75,125],["Digital portrait",60,100,175],["Memorial tribute",65,125,200],["Birthday invitation",30,50,85],["Wedding invitation",50,85,150],["Wedding stationery",150,275,450],["Event branding",125,250,450],["Journal design",75,125,200],["Planner design",100,175,275],["Book cover design",100,175,300],["Children's illustration (each)",65,100,175]],"Businesses":[["Professional logo",150,300,500],["Logo redesign",125,250,400],["Brand identity kit",450,850,1500],["Corporate branding kit",750,1500,2500],["Business card design",50,85,125],["Letterhead design",50,75,125],["Social media kit",175,350,650],["Advertising graphics",100,250,500],["Digital billboard",125,225,350],["Promotional flyer",65,125,200],["Business brochure",125,250,450],["Product packaging",150,300,600],["Product label",85,150,250],["Corporate presentation",250,500,850],["Business capability statement",125,225,350],["Creator branding kit",250,500,850],["Sports team branding",350,650,1200],["Music artist branding",250,500,950],["Gaming brand identity",250,500,950],["Corporate event branding",500,1000,2000]],"Websites":[["Website development",850,1500,3000]]},extras=[["Additional website page",125],["Professional logo",150],["Brand identity starter kit",450],["Custom inquiry form beyond included scope",150],["Interactive calculator",250],["Advanced search functionality",200],["Shopping cart integration if not included",350],["Supported payment integration if not included",250],["Additional SEO work",200],["Custom animation",150],["Blog setup",175],["Newsletter integration",125],["Additional revision round",75]],tiers=["Essential","Signature","Luxe"];const packs=[["Individuals","Personalized Style",125,"T-shirt, hat and tote graphics"],["Individuals","Celebration Essentials",150,"Invitation, event flyer, thank-you card and name design"],["Individuals","Forever Remembered",225,"Memorial graphic, photo collage and memorial program"],["Individuals","Author Essentials",250,"E-book cover, journal and promotional graphic"],["Businesses","Business Brand Launch",450,"Logo, colors, typography, business card and email signature"],["Businesses","Social Media Glow-Up",350,"Profile graphic, banner and ten social graphics"],["Businesses","Professional Business Launch",1250,"Five-page website, logo, brand colors, business card and banner"],["Businesses","E-Commerce Launch",1950,"Storefront, logo, product label and three mockups"],["Businesses","Corporate Excellence",3500,"Corporate website, brand identity, capability statement and presentation"],["Businesses","Executive Enterprise",5500,"Corporate website, brand identity, campaign graphics, conference branding, presentation and capability statement"]],bundleExtras=[["Additional concept",50],["Additional revision round",35],["Promotional graphic",50],["Editable files where available",75],["Priority scheduling subject to availability",100]];
const catalog = new Map();
const kits = new Set(["Brand identity kit", "Corporate branding kit", "Social media kit", "Creator branding kit"]);
for (const [group, rows] of Object.entries(data)) {
  rows.forEach(([name, ...prices], index) => {
    tiers.forEach((tier, tierIndex) => {
      const website = group === "Websites";
      catalog.set("p:" + group + ":" + index + ":" + tierIndex, {
        name: name + " — " + tier,
        price: prices[tierIndex],
        corporate: name.startsWith("Corporate"),
        kit: kits.has(name),
        websitePages: website ? 1 : 0,
        extendedWebsite: website && tierIndex > 0
      });
    });
  });
}
extras.forEach(([name, price], index) => {
  catalog.set("e:" + index, {
    name,
    price,
    kit: name === "Brand identity starter kit",
    websitePages: name === "Additional website page" ? 1 : 0
  });
});
packs.forEach(([, name, price], index) => {
  catalog.set("b:" + index, {
    name,
    price,
    kit: name === "Business Brand Launch",
    corporate: index >= 8,
    websitePages: index === 6 ? 5 : index > 6 ? 1 : 0,
    extendedWebsite: index >= 6
  });
});
bundleExtras.forEach(([name, price], index) => catalog.set("a:" + index, { name, price }));

export { catalog as serviceCatalog };

export function estimateServiceCart(items, { projectType = "individual", pageCount } = {}) {
  if (!Array.isArray(items) || !items.length || items.length > catalog.size) {
    throw new Error("Invalid service cart");
  }
  if (projectType !== "individual" && projectType !== "corporate") {
    throw new Error("Invalid project type");
  }
  if (pageCount !== undefined && (!Number.isSafeInteger(pageCount) || pageCount < 1)) {
    throw new Error("Invalid website page count");
  }

  let subtotal = 0;
  let corporate = projectType === "corporate";
  let kit = false;
  let extendedWebsite = false;
  let minimumWebsitePages = 0;
  const seen = new Set();
  for (const item of items) {
    const service = catalog.get(item?.id);
    const quantity = item?.quantity;
    if (!service || seen.has(item.id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new Error("Invalid service or quantity");
    }
    seen.add(item.id);
    subtotal += service.price * 100 * quantity;
    corporate ||= Boolean(service.corporate);
    kit ||= Boolean(service.kit);
    extendedWebsite ||= Boolean(service.extendedWebsite);
    minimumWebsitePages += (service.websitePages ?? 0) * quantity;
  }

  const websitePages = minimumWebsitePages ? Math.max(pageCount ?? 0, minimumWebsitePages) : 0;
  let hours = 24;
  let laborTier = "individual";
  if (extendedWebsite || websitePages > 3) {
    hours = 100;
    laborTier = "extended-website";
  } else if (corporate || websitePages > 0) {
    hours = 72;
    laborTier = corporate ? "corporate" : "landing-pages";
  } else if (kit) {
    hours = 48;
    laborTier = "simple-kit";
  }

  const deposit = Math.round(subtotal * 35 / 100);
  const hourlyRate = 10_000;
  const labor = hours * hourlyRate;
  return {
    currency: "USD",
    subtotal,
    structured: true,
    corporate,
    minimumWebsitePages,
    websitePages,
    laborTier,
    hours,
    hourlyRate,
    labor,
    deposit,
    initial: deposit + labor,
    remaining: subtotal - deposit,
    minimumTotal: subtotal + labor
  };
}
