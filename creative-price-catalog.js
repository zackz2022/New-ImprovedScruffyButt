const catalog = document.querySelector('.creative-price-catalog');
if (catalog) {
  function revealPackage(hash) {
    if (!hash.startsWith('#package-')) return;
    const details = document.getElementById(hash.slice(1));
    if (details instanceof HTMLDetailsElement && catalog.contains(details)) details.open = true;
  }

  catalog.addEventListener('click', (event) => {
    if (event.target instanceof Element) {
      const link = event.target.closest('a[href^="#package-"]');
      if (link) revealPackage(link.hash);
    }
  });

  window.addEventListener('hashchange', () => revealPackage(window.location.hash));
  revealPackage(window.location.hash);
}
