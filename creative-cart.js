(() => {
  const storageKey = 'scruffy-creative-cart-v1';
  const depositPercent = 35;
  const payInFullLimitCents = 100_000;
  const hourlyRateCents = 3500;
  const tiers = new Map([
    ['individual', { name: 'Individual / small job', hours: 10 }],
    ['corporate', { name: 'Larger / corporate job', hours: 72 }]
  ]);
  const priceRows = Array.from(document.querySelectorAll('.creative-price-row'));
  const items = document.querySelector('#creative-cart-items');
  const empty = document.querySelector('#creative-cart-empty');
  const subtotal = document.querySelector('#creative-cart-subtotal');
  const status = document.querySelector('#creative-cart-status');
  const depositPanel = document.querySelector('#creative-cart-deposit');
  const depositHeading = document.querySelector('#creative-deposit-heading');
  const depositTotal = document.querySelector('#creative-deposit-total');
  const fullPaymentRow = document.querySelector('#creative-pay-in-full-row');
  const fullPaymentAmount = document.querySelector('#creative-pay-in-full-amount');
  const depositRow = document.querySelector('#creative-deposit-row');
  const depositAmount = document.querySelector('#creative-deposit-amount');
  const hoursLabel = document.querySelector('#creative-deposit-hours-label');
  const hoursAmount = document.querySelector('#creative-deposit-hours-amount');
  const actions = document.querySelector('#creative-cart-actions');
  const copyButton = document.querySelector('#creative-cart-copy');
  const manualCopy = document.querySelector('#creative-cart-manual-copy');
  const summary = document.querySelector('#creative-cart-summary');
  const heading = document.querySelector('#creative-cart-heading');
  const money = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', trailingZeroDisplay: 'stripIfInteger'
  });
  const formatCents = cents => money.format(cents / 100);

  const services = new Map(priceRows.map(form => [form.dataset.service, {
    name: form.querySelector('h4').textContent,
    options: new Map(Array.from(form.querySelectorAll('input[name="addon"]'), input =>
      [input.value, Math.round(Number(input.dataset.addonPrice) * 100)])),
    basePriceCents: Math.round(Number(form.dataset.basePrice) * 100),
    defaultTier: form.dataset.defaultTier
  }]));

  function readCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(saved) ? saved.filter(line => {
        const service = services.get(line?.service);
        return service && (line.tier === undefined || tiers.has(line.tier)) && Array.isArray(line.addons) &&
          new Set(line.addons).size === line.addons.length &&
          line.addons.every(addon => service.options.has(addon)) &&
          Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 99;
      }).map(line => ({ ...line, tier: line.tier ?? services.get(line.service).defaultTier })) : [];
    } catch {
      return [];
    }
  }

  let cart = readCart();

  function saveCart() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(cart));
    } catch {
      // Keep selections available on this page if browser storage is disabled.
    }
  }

  function describe(line) {
    const name = services.get(line.service).name;
    return `${line.quantity} × ${name}${line.addons.length ? ` — ${line.addons.join(' + ')}` : ''}`;
  }

  function unitPriceCents(line) {
    const service = services.get(line.service);
    return line.addons.reduce((amount, addon) => amount + service.options.get(addon), service.basePriceCents);
  }

  function priceLine(line) {
    const unitSubtotal = unitPriceCents(line);
    const serviceSubtotal = unitSubtotal * line.quantity;
    const payInFull = unitSubtotal <= payInFullLimitCents;
    const fullPayment = payInFull ? serviceSubtotal : 0;
    const deposit = payInFull ? 0 : Math.round(unitSubtotal * depositPercent / 100) * line.quantity;
    const hours = tiers.get(line.tier).hours * line.quantity;
    return { line, payInFull, serviceSubtotal, fullPayment, deposit, hours };
  }

  function upfrontDescription() {
    return `${depositHeading.textContent}: ${depositTotal.textContent}`;
  }

  function renderCart() {
    const pricedCart = cart.map(priceLine);
    const rows = pricedCart.map(({ line, payInFull, serviceSubtotal, fullPayment, deposit, hours }, index) => {
      const row = document.createElement('li');
      const details = document.createElement('div');
      const title = document.createElement('strong');
      const tierDetails = document.createElement('small');
      const price = document.createElement('span');
      const tier = tiers.get(line.tier);
      const remove = document.createElement('button');
      title.textContent = describe(line);
      price.textContent = formatCents(serviceSubtotal);
      const paymentType = payInFull ? 'Service paid in full' : `${depositPercent}% service deposit`;
      const due = fullPayment + deposit + hours * hourlyRateCents;
      tierDetails.textContent = `${tier.name} · ${paymentType} · ${hours} required project hours · ${formatCents(due)} due upfront`;
      details.append(title, tierDetails);
      remove.type = 'button';
      remove.className = 'btn btn-secondary';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${describe(line)} (${tier.name})`);
      remove.addEventListener('click', () => {
        cart.splice(index, 1);
        saveCart();
        renderCart();
        status.textContent = cart.length
          ? `Removed ${describe(line)}. ${upfrontDescription()}.`
          : 'Your Creative Cart is empty.';
        const remaining = items.querySelectorAll('button');
        (remaining[Math.min(index, remaining.length - 1)] || heading).focus();
      });
      row.append(details, price, remove);
      return row;
    });

    items.replaceChildren(...rows);
    items.hidden = cart.length === 0;
    actions.hidden = cart.length === 0;
    empty.hidden = cart.length > 0;
    manualCopy.hidden = true;

    const totals = { serviceSubtotal: 0, fullPayment: 0, deposit: 0, hours: 0 };
    for (const entry of pricedCart) {
      totals.serviceSubtotal += entry.serviceSubtotal;
      totals.fullPayment += entry.fullPayment;
      totals.deposit += entry.deposit;
      totals.hours += entry.hours;
    }
    const hoursCents = totals.hours * hourlyRateCents;
    const hoursDescription = `${totals.hours} required project hours × ${formatCents(hourlyRateCents)}`;
    depositPanel.hidden = cart.length === 0;
    depositHeading.textContent = totals.deposit && !totals.fullPayment ? 'Deposit due upfront' : 'Total due upfront';
    depositTotal.textContent = formatCents(totals.fullPayment + totals.deposit + hoursCents);
    fullPaymentRow.hidden = totals.fullPayment === 0;
    fullPaymentAmount.textContent = formatCents(totals.fullPayment);
    depositRow.hidden = totals.deposit === 0;
    depositAmount.textContent = formatCents(totals.deposit);
    hoursLabel.textContent = hoursDescription;
    hoursAmount.textContent = formatCents(hoursCents);
    subtotal.hidden = cart.length === 0;
    subtotal.textContent = `Selected service subtotal: ${formatCents(totals.serviceSubtotal)}`;
    const paymentLines = [];
    if (totals.fullPayment) paymentLines.push(`Services paid in full: ${fullPaymentAmount.textContent}`);
    if (totals.deposit) paymentLines.push(`${depositPercent}% project deposit: ${depositAmount.textContent}`);
    summary.value = [
      ...pricedCart.map(({ line, serviceSubtotal }) =>
        `${describe(line)} (${tiers.get(line.tier).name}; ${formatCents(serviceSubtotal)})`),
      subtotal.textContent,
      ...paymentLines,
      `${hoursDescription}: ${hoursAmount.textContent}`,
      upfrontDescription()
    ].join('\n');
  }

  function addToCart(service, tier, addons) {
    const existing = cart.find(line => line.service === service && line.tier === tier &&
      line.addons.length === addons.length && line.addons.every((addon, index) => addon === addons[index]));
    if (existing?.quantity === 99) {
      status.textContent = 'You can add up to 99 of the same selection.';
      return false;
    }
    if (existing) {
      existing.quantity += 1;
    } else {
      cart.push({ service, tier, addons, quantity: 1 });
    }
    saveCart();
    renderCart();
    status.textContent = `Added ${describe({ service, addons, quantity: 1 })} (${tiers.get(tier).name}). ${upfrontDescription()}.`;
    return true;
  }

  for (const form of priceRows) {
    const service = form.dataset.service;
    const button = form.querySelector('button[type="submit"]');
    const baseButton = form.querySelector('[data-add-base]');
    const baseLabel = baseButton.textContent;
    const baseAccessibleLabel = baseButton.getAttribute('aria-label');
    const inputs = Array.from(form.querySelectorAll('input[name="addon"]'));
    const addonSummary = form.querySelector('.creative-addon-summary');
    const toggleAddons = form.querySelector('[data-toggle-addons]');
    const tierSelect = form.elements.jobTier;
    for (const [key, tier] of tiers) {
      const label = `${tier.name} (${tier.hours} hours)`;
      tierSelect.add(new Option(label, key));
    }
    tierSelect.value = services.get(service).defaultTier;
    tierSelect.addEventListener('change', refreshSelection);

    function refreshSelection() {
      const selected = inputs.filter(input => input.checked);
      const extra = selected.reduce((total, input) => total + services.get(service).options.get(input.value), 0);
      addonSummary.textContent = selected.length
        ? `${selected.length} selected (+${formatCents(extra)})`
        : 'Choose add-ons';
      toggleAddons.textContent = selected.length === inputs.length ? 'Clear all' : 'Select all';
      button.textContent = 'Add to Creative Cart';
      button.setAttribute('aria-label', `Add to Creative Cart for ${services.get(service).name}`);
      baseButton.textContent = baseLabel;
      baseButton.setAttribute('aria-label', baseAccessibleLabel);
    }

    for (const input of inputs) input.addEventListener('change', refreshSelection);
    toggleAddons.addEventListener('click', () => {
      const selectAll = inputs.some(input => !input.checked);
      for (const input of inputs) input.checked = selectAll;
      refreshSelection();
    });
    baseButton.addEventListener('click', () => {
      if (!addToCart(service, tierSelect.value, [])) return;
      baseButton.textContent = `${baseLabel} · Added`;
      baseButton.setAttribute('aria-label', `${baseLabel} · Added. Add another ${services.get(service).name} base service`);
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const addons = inputs.filter(input => input.checked).map(input => input.value);
      if (!addToCart(service, tierSelect.value, addons)) return;
      button.textContent = 'Added · Add another';
      button.setAttribute('aria-label', `Added · Add another for ${services.get(service).name}`);
    });
    refreshSelection();
  }

  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(summary.value);
      status.textContent = 'Selections copied. Paste them into Project Description on the quote request.';
    } catch {
      manualCopy.hidden = false;
      summary.focus();
      summary.select();
      status.textContent = 'Select and copy the cart text, then paste it into the quote request.';
    }
  });

  renderCart();
})();
