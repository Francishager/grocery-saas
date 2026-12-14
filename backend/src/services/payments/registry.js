import { relworxAdapter } from './adapters/relworx.js';
import { pesapalAdapter } from './adapters/pesapal.js';
import { paystackAdapter } from './adapters/paystack.js';
import { hubtelAdapter } from './adapters/hubtel.js';
import { softposAdapter } from './adapters/softpos.js';
import { mockAdapter } from './adapters/mock.js';

const ADAPTERS = {
  relworx: relworxAdapter,
  pesapal: pesapalAdapter,
  paystack: paystackAdapter,
  hubtel: hubtelAdapter,
  softpos: softposAdapter,
  mock: mockAdapter,
};

export function getAdapter(key) {
  const adapter = ADAPTERS[String(key || '').toLowerCase()];
  if (!adapter) throw new Error(`Unknown payment provider adapter: ${key}`);
  return adapter;
}

export function listAdapters() {
  return Object.values(ADAPTERS).map((adapter) => ({
    key: adapter.key,
    name: adapter.name,
    methods: adapter.supportedMethods || [],
    channels: adapter.supportedChannels || [],
    countries: adapter.supportedCountries || [],
    currencies: adapter.supportedCurrencies || [],
  }));
}

export function adapterSupports(adapter, { method, channel, country, currency }) {
  const methods = adapter.supportedMethods || [];
  const channels = adapter.supportedChannels || [];
  const countries = adapter.supportedCountries || [];
  const currencies = adapter.supportedCurrencies || [];
  const norm = (v) => String(v || '').toUpperCase();
  const wildcard = (list) => list.includes('*');
  return (
    (!method || methods.includes(method) || wildcard(methods)) &&
    (!channel || channels.includes(channel) || wildcard(channels)) &&
    (!country || countries.includes(norm(country)) || wildcard(countries)) &&
    (!currency || currencies.includes(norm(currency)) || wildcard(currencies))
  );
}
