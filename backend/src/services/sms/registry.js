import { africastalkingAdapter } from './adapters/africastalking.js';
import { twilioAdapter } from './adapters/twilio.js';
import { mockAdapter } from './adapters/mock.js';

const ADAPTERS = {
  africastalking: africastalkingAdapter,
  twilio: twilioAdapter,
  mock: mockAdapter,
};

export function getSmsAdapter(key) {
  const adapter = ADAPTERS[String(key || '').toLowerCase()];
  if (!adapter) throw new Error(`Unknown SMS provider adapter: ${key}`);
  return adapter;
}

export function listSmsAdapters() {
  return Object.values(ADAPTERS).map((adapter) => ({
    key: adapter.key,
    name: adapter.name,
    countries: adapter.supportedCountries || [],
    capabilities: adapter.capabilities ? adapter.capabilities() : {},
  }));
}
