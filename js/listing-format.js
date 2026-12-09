// Shared by the public page, the admin page and the server (no DOM access here).

export const STATUSES = ['', 'Featured', 'Just listed', 'Coming soon', 'Airbnb ready', 'Investor pick', 'Sold'];

const priceFormat = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0,
});

export function formatPrice(n) {
  return priceFormat.format(n);
}

export function metaLine({ beds, baths, area, extra }) {
  return [`${beds} bed`, `${baths} bath`, area, extra].filter(Boolean).join(' · ');
}
