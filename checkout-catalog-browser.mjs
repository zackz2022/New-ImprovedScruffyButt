// Browser-safe static catalog module. Kept in sync with catalog.json by preview tests.
export default {
  "currency": "USD",
  "services": [
    {
      "id": "svc-single",
      "name": "Single Page Website",
      "type": "single",
      "baseCents": 85000,
      "effortHours": 6,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 1
    },
    {
      "id": "svc-standard",
      "name": "Standard Website",
      "type": "standard",
      "baseCents": 255000,
      "effortHours": 14,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 2
    },
    {
      "id": "svc-corporate",
      "name": "Corporate Website",
      "type": "corporate",
      "baseCents": 175000,
      "effortHours": 72,
      "isPackage": false,
      "isCorporate": true,
      "sortOrder": 3
    },
    {
      "id": "svc-complex",
      "name": "Complex Website",
      "type": "complex",
      "baseCents": 350000,
      "effortHours": 72,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 4
    },
    {
      "id": "svc-design",
      "name": "Simple Design / Monogram / Logo",
      "type": "design",
      "baseCents": 5000,
      "effortHours": 1.5,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 5
    },
    {
      "id": "svc-branding",
      "name": "Branding Kit",
      "type": "branding",
      "baseCents": 7500,
      "effortHours": 4,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 6
    },
    {
      "id": "svc-maintenance-once",
      "name": "Maintenance - One Time",
      "type": "maintenance",
      "baseCents": 25000,
      "effortHours": 0,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 7
    },
    {
      "id": "svc-maintenance-plan",
      "name": "Maintenance - Twice Every 6 Months",
      "type": "maintenance",
      "baseCents": 100000,
      "effortHours": 0,
      "isPackage": false,
      "isCorporate": false,
      "sortOrder": 8
    }
  ],
  "addons": [
    {
      "id": "addon-extra-logo",
      "name": "Extra logo concept",
      "category": "graphic",
      "priceCents": 15000,
      "hours": 1.5,
      "isGraphic": true,
      "percentOfBase": 0,
      "sortOrder": 1
    },
    {
      "id": "addon-graphic-variant",
      "name": "Additional graphic variant",
      "category": "graphic",
      "priceCents": 10000,
      "hours": 1,
      "isGraphic": true,
      "percentOfBase": 0,
      "sortOrder": 2
    },
    {
      "id": "addon-merch-mockup",
      "name": "Merchandise mockup",
      "category": "graphic",
      "priceCents": 5000,
      "hours": 0.5,
      "isGraphic": true,
      "percentOfBase": 0,
      "sortOrder": 3
    },
    {
      "id": "addon-social-sizes",
      "name": "Social media size variations",
      "category": "graphic",
      "priceCents": 5000,
      "hours": 0.5,
      "isGraphic": true,
      "percentOfBase": 0,
      "sortOrder": 4
    },
    {
      "id": "addon-print-ready",
      "name": "Print-ready export",
      "category": "graphic",
      "priceCents": 2500,
      "hours": 0.25,
      "isGraphic": true,
      "percentOfBase": 0,
      "sortOrder": 5
    },
    {
      "id": "addon-revision",
      "name": "Extra revision round",
      "category": "effort",
      "priceCents": 5000,
      "hours": 0.5,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 6
    },
    {
      "id": "addon-rush",
      "name": "Rush delivery",
      "category": "effort",
      "priceCents": 0,
      "hours": 0,
      "isGraphic": false,
      "percentOfBase": 25,
      "sortOrder": 7
    },
    {
      "id": "addon-extra-page",
      "name": "Additional page",
      "category": "effort",
      "priceCents": 20000,
      "hours": 2,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 8
    },
    {
      "id": "addon-copywriting",
      "name": "Copywriting",
      "category": "effort",
      "priceCents": 10000,
      "hours": 1,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 9
    },
    {
      "id": "addon-animation",
      "name": "Animation / motion graphic",
      "category": "effort",
      "priceCents": 20000,
      "hours": 2,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 10
    },
    {
      "id": "addon-copyright",
      "name": "Copyright transfer agreement",
      "category": "rights",
      "priceCents": 10000,
      "hours": 0,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 11
    },
    {
      "id": "addon-source-files",
      "name": "Source / vector files",
      "category": "rights",
      "priceCents": 7500,
      "hours": 0,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 12
    },
    {
      "id": "addon-hosting",
      "name": "Hosting setup",
      "category": "technical",
      "priceCents": 10000,
      "hours": 1,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 13
    },
    {
      "id": "addon-domain",
      "name": "Domain setup",
      "category": "technical",
      "priceCents": 10000,
      "hours": 1,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 14
    },
    {
      "id": "addon-seo",
      "name": "SEO setup",
      "category": "technical",
      "priceCents": 40000,
      "hours": 4,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 15
    },
    {
      "id": "addon-analytics",
      "name": "Analytics setup",
      "category": "technical",
      "priceCents": 10000,
      "hours": 1,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 16
    },
    {
      "id": "addon-content-upload",
      "name": "Content upload (per 5 pages)",
      "category": "technical",
      "priceCents": 20000,
      "hours": 2,
      "isGraphic": false,
      "percentOfBase": 0,
      "sortOrder": 17
    }
  ]
};
